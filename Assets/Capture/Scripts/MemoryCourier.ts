// MemoryCourier.ts
// Area C, M7 ("palette" flow): after the dove steals a photo, CaptureFlow hands it here and is free
// for the next photo. For each photo:
//   1. the memory is made on the memory server (MemoryClient), while the photo is "away";
//   2. when its memory is ready, ONE 3D photo bird comes back and circles the user;
//   3. poke the bird: the photo flies to the left-hand palette (open palm shows it, fist hides);
//   4. pinch a palette photo: the memory comes out as particles, carry it, let go: the splat grows
//      there (up to maxSplats in the room; the photo stays in the palette, a second drop moves it).
// Without a memory (server off or failed) the bird still comes back after maxMemoryWait, but its
// photo gives no particles.

import { IK } from "InteractionKit.lspkg/IK"
import { GameBus } from "../../Core/Scripts/GameBus"
import { MemoryParticles } from "./MemoryParticles"
import { MemorySplatDrop } from "./MemorySplatDrop"
import { PhotoBirds3D } from "./PhotoBirds3D"
import { PhotoPalette } from "./PhotoPalette"
import { MemoryClient, MemoryUpdate } from "../../Memories/Scripts/MemoryClient"
import { Head } from "../../Core/Scripts/Head"
import { Floor } from "../../Core/Scripts/Floor"

interface CourierPhoto {
  id: string
  photo: Texture | null
  fov: number | null
  state: string // working | ready | failed
  memory: GaussianSplattingAsset | null
  stage: string // away | bird | palette
  elapsed: number
  note: string
}

@component
export class MemoryCourier extends BaseScriptComponent {
  @input
  birds: PhotoBirds3D

  @input
  palette: PhotoPalette

  @input
  @allowUndefined
  particles: MemoryParticles

  @input
  @allowUndefined
  splatDrop: MemorySplatDrop

  @input
  @hint("Most photos away at once (waiting for their memory); capture waits when full")
  maxAway: number = 5

  @input
  @hint("A bird never comes back sooner than this (s), even if the memory is quick")
  minAwaySeconds: number = 6

  @input
  @hint("Longest wait for a memory (s); then the bird comes back with just the photo")
  maxMemoryWait: number = 120

  @input
  @allowUndefined
  @hint("TEST ONLY: stand-in memory used when the server gives none (Preview). Leave empty for builds.")
  testMemory: GaussianSplattingAsset

  @input
  @widget(new ComboBoxWidget([new ComboBoxItem("Falls to the floor", "floor"), new ComboBoxItem("Stays where you let go", "hand")]))
  @hint("Where a memory goes when you let go of the particles")
  landing: string = "floor"

  @input
  @hint("On: the bird that ate the photo circles the wearer (touch: photo, again: bird); its splat is made in the background and shown only in the memory museum.")
  photoBirdsOnly: boolean = true

  @input
  @hint("Distance of the birds' circle in front of the user, cm")
  circleDistance: number = 70

  /** CaptureFlow sets this so the courier can show hints in the shared hint text. */
  hint: (text: string, seconds: number) => void = () => {}

  private photos: CourierPhoto[] = []
  private client: MemoryClient | null = null
  private camera: SceneObject | null = null
  private ready = false
  private pullId = ""
  private pullHand: any = null
  private pullReleased = false
  private notPinchingFor = 0
  private pullTime = 0
  private anchors: { [id: string]: SceneObject } = {}
  private center = vec3.zero()

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.update())
    this.createEvent("OnDestroyEvent").bind(() => {
      this.ready = false
      if (this.palette && !isNull(this.palette)) this.palette.removeListeners()
    })
  }

  /** True while another photo may be sent away. */
  canTakePhoto(): boolean {
    let away = 0
    for (const p of this.photos) if (p.stage === "away") away++
    return away < Math.max(1, this.maxAway)
  }

  awayCount(): number {
    let n = 0
    for (const p of this.photos) if (p.stage === "away") n++
    return n
  }

  /** The dove has taken this photo: start its memory. */
  addPhoto(id: string, photo: Texture | null, fov: number | null, eatenAt: vec3 | null = null): void {
    const p: CourierPhoto = { id, photo, fov, state: "working", memory: null, stage: "away", elapsed: 0, note: "" }
    this.photos.push(p)
    if (this.photoBirdsOnly) {
      // The bird that ate the photo is now made of it, and joins the circle from where it ate.
      // Its splat memory is made in the background, for the museum.
      p.stage = "bird"
      const from = eatenAt ? eatenAt : this.headFrame().pos.add(this.headFrame().fwd.uniformScale(60))
      this.birds.addBird(id, photo, from)
      GameBus.onCourierReturned.invoke({ photoId: id, birdCount: this.birds.count() })
      this.hint("Your photo became a bird.\nTouch it to see your photo", 5)
      print("[MemoryCourier] photo " + id + " is a bird now; its memory is being made for the museum")
      this.startMemory(p)
      return
    }
    this.startMemory(p)
    print("[MemoryCourier] photo " + id + " away (" + this.awayCount() + " away)")
  }

  /** The pet dove ate this picture: keep it for the museum, as a picture only (no bird, no splat). */
  keepPhoto(id: string, photo: Texture | null, fov: number | null): void {
    this.photos.push({ id, photo, fov, state: "photo", memory: null, stage: "kept", elapsed: 0, note: "" })
    print("[MemoryCourier] photo " + id + " kept for the museum (" + this.photos.length + " so far)")
  }

  /** Every photo so far, oldest first, for the memory museum. memory: the splat (or the test one), null while not ready. */
  museumPhotos(): { id: string; photo: Texture | null; state: string; note: string; memory: GaussianSplattingAsset | null }[] {
    const out: { id: string; photo: Texture | null; state: string; note: string; memory: GaussianSplattingAsset | null }[] = []
    for (const p of this.photos) {
      const mem = p.memory ? p.memory : this.testMemory && p.state !== "working" ? this.testMemory : null
      out.push({ id: p.id, photo: p.photo, state: p.state, note: p.note, memory: mem })
    }
    return out
  }

  /** Every photo still away comes back now (demo / forceReturn). */
  returnAllNow(): void {
    for (const p of this.photos) if (p.stage === "away") p.elapsed = 1e6
  }

  private onStart(): void {
    this.camera = Head.object()
    if (!this.birds || !this.palette || !this.camera) {
      print("[MemoryCourier] ERROR: birds, palette or camera missing")
      return
    }
    this.birds.addTouchListener((id: string) => this.onBirdTouched(id))
    this.palette.addPickListener((id: string) => this.onPicked(id))
    this.palette.addReleaseListener((id: string) => {
      if (this.pullId === id) this.pullReleased = true
    })
    this.ready = true
  }

  private find(id: string): CourierPhoto | null {
    for (const p of this.photos) if (p.id === id) return p
    return null
  }

  private sfx(name: string, at: vec3): void {
    GameBus.onSfx.invoke({ name, position: at })
  }

  private headFrame(): { pos: vec3; fwd: vec3; right: vec3 } {
    const t = this.camera.getTransform()
    const pos = t.getWorldPosition()
    const look = t.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    let fwd = new vec3(look.x, 0, look.z)
    if (fwd.length < 0.01) fwd = new vec3(0, 0, -1)
    fwd = fwd.normalize()
    return { pos, fwd, right: fwd.cross(vec3.up()).normalize() }
  }

  // ---------------------------------------------------------------- memory

  // How many times each photo's memory was retried after the server said it was busy.
  private busyRetries: { [id: string]: number } = {}

  private startMemory(p: CourierPhoto): void {
    GameBus.memoryStarted.invoke({ photoId: p.id })
    const fail = (reason: string) => {
      // The server is busy (503): try again shortly instead of giving the memory up.
      const tries = this.busyRetries[p.id] || 0
      if ((reason.indexOf("503") >= 0 || reason.toLowerCase().indexOf("busy") >= 0) && tries < 10) {
        this.busyRetries[p.id] = tries + 1
        p.note = "server busy, retrying"
        print("[MemoryCourier] memory " + p.id + ": server busy, retry " + (tries + 1) + " in 20 s")
        const ev = this.createEvent("DelayedCallbackEvent")
        ev.bind(() => {
          if (this.ready && p.state !== "ready") this.startMemory(p)
        })
        ev.reset(20)
        return
      }
      print("[MemoryCourier] memory " + p.id + " failed: " + reason)
      p.state = "failed"
      GameBus.memoryFailed.invoke({ photoId: p.id, reason })
    }
    try {
      if (!this.client) this.client = new MemoryClient(this)
      if (!this.client.isConfigured) {
        fail("memory server not configured (Assets/Local/memory-server.json)")
        return
      }
      if (!p.photo) {
        fail("no photo")
        return
      }
      this.client
        .makeMemory(p.photo, p.fov, (u: MemoryUpdate) => {
          // One log line per step, so a freeze on the glasses shows which step it was in.
          if (!p.note || p.note.split(" ")[0] !== u.status) print("[MemoryCourier] memory " + p.id + ": " + u.status)
          p.note = u.status + (u.etaSeconds ? " ~" + Math.round(u.etaSeconds) + " s" : "")
        })
        .then((result) => {
          if (!this.ready) return
          p.state = "ready"
          p.memory = result.asset
          print("[MemoryCourier] memory " + p.id + " ready: " + result.splats + " splats in " + result.seconds.toFixed(1) + " s")
          GameBus.memoryReady.invoke({ photoId: p.id, memory: result })
          if (this.photoBirdsOnly) this.hint("A memory is ready.\nPoke Museum on your left hand", 4)
        })
        .catch((e) => {
          if (this.ready) fail("" + e)
        })
    } catch (e) {
      fail("" + e)
    }
  }

  private memoryOf(p: CourierPhoto): GaussianSplattingAsset | null {
    if (p.memory) return p.memory
    if (this.testMemory) return this.testMemory
    return null
  }

  // ---------------------------------------------------------------- birds

  private sendBird(p: CourierPhoto): void {
    p.stage = "bird"
    const h = this.headFrame()
    const from = h.pos.add(h.fwd.uniformScale(350)).add(vec3.up().uniformScale(120)).add(h.right.uniformScale(80))
    this.birds.addBird(p.id, p.photo, from)
    this.sfx("flock_return", from)
    GameBus.onCourierReturned.invoke({ photoId: p.id, birdCount: this.birds.count() })
    this.hint(this.memoryOf(p) ? "A bird brought a memory back!\nPoke it" : "A bird brought your photo back\nPoke it", 4)
  }

  private onBirdTouched(id: string): void {
    const p = this.find(id)
    if (!p || p.stage !== "bird") return
    if (this.photoBirdsOnly) {
      const showing = this.birds.togglePreview(id)
      this.sfx(showing ? "memory_open" : "card_catch", this.birds.birdPosition(id) || this.headFrame().pos)
      this.hint(showing ? "Touch it again to make it a bird" : "", showing ? 3 : 0.1)
      return
    }
    const at = this.birds.birdPosition(id) || this.headFrame().pos
    const h = this.headFrame()
    this.birds.removeBird(id, at.add(vec3.up().uniformScale(150)).add(h.fwd.uniformScale(250)))
    this.palette.add(id, p.photo, at)
    p.stage = "palette"
    this.sfx("card_drop", at)
    this.sfx("card_catch", at)
    GameBus.onPhotoCaught.invoke({ photoId: id, handPosition: at })
    this.hint(
      this.memoryOf(p)
        ? "It's in your left hand.\nOpen your palm, pinch the photo,\npull the memory out"
        : "It's in your left hand.\nOpen your palm to see your photos",
      5
    )
  }

  // ---------------------------------------------------------------- pull and drop

  private pinchPoint(hand: any): vec3 | null {
    try {
      if (!hand || !hand.isTracked()) return null
      return hand.thumbTip.position.add(hand.indexTip.position).uniformScale(0.5)
    } catch (e) {
      return null
    }
  }

  private findPullHand(near: vec3): any {
    let best: any = null
    let bestD = 1e9
    const names = ["right", "left"]
    for (let i = 0; i < names.length; i++) {
      try {
        const hnd = IK.HandInputData.getHand(names[i] as any)
        if (!hnd || !hnd.isTracked() || !hnd.isPinching()) continue
        const p = this.pinchPoint(hnd)
        if (!p) continue
        const d = p.distance(near)
        if (d < bestD) {
          bestD = d
          best = hnd
        }
      } catch (e) {}
    }
    return best
  }

  private onPicked(id: string): void {
    const p = this.find(id)
    if (!p || this.pullId !== "") return
    const mem = this.memoryOf(p)
    if (!mem || !this.particles) {
      this.hint(p.state === "failed" ? "This photo has no memory\n(the server could not make it)" : "Its memory isn't ready yet", 3)
      return
    }
    const card = this.palette.cardOf(id)
    const face = this.palette.faceOf(id)
    if (!card || !face) return
    this.pullId = id
    this.pullReleased = false
    this.notPinchingFor = 0
    this.pullTime = 0
    this.pullHand = this.findPullHand(card.getTransform().getWorldPosition())
    this.particles.pullFrom(card, face, p.photo, this.camera)
    this.palette.setHidden(id, true)
    this.sfx("memory_pull", card.getTransform().getWorldPosition())
    this.hint(this.landing === "hand" ? "Carry your memory\nand let go" : "Carry your memory\nand let go where it should live", 3)
  }

  private currentPullPoint(): vec3 | null {
    const p = this.pinchPoint(this.pullHand)
    if (p) return p
    try {
      const it = this.palette.interactorOf(this.pullId)
      if (it && it.endPoint) return it.endPoint as vec3
    } catch (e) {}
    return null
  }

  private updatePull(dt: number): void {
    if (!this.pullHand) {
      const card = this.palette.cardOf(this.pullId)
      if (card) this.pullHand = this.findPullHand(card.getTransform().getWorldPosition())
    }
    const at = this.currentPullPoint()
    if (at) this.particles.setTarget(at)
    let pinching = true
    try {
      if (this.pullHand) pinching = this.pullHand.isPinching()
    } catch (e) {}
    this.notPinchingFor = pinching ? 0 : this.notPinchingFor + dt
    this.pullTime += dt
    if (!this.pullReleased && this.notPinchingFor < 0.15 && this.pullTime < 20) return

    const id = this.pullId
    this.pullId = ""
    this.palette.setHidden(id, false) // the photo returns to the palette
    const h = this.headFrame()
    const drop = at ? at : h.pos.add(h.fwd.uniformScale(50))
    const floorY = Floor.y()
    const mode = this.landing === "hand" ? "hand" : "floor"
    this.particles.release(mode, drop, floorY, (spot: vec3) => this.onLanded(id, spot, mode))
  }

  private onLanded(id: string, spot: vec3, mode: string): void {
    const p = this.find(id)
    let anchor = this.anchors[id]
    if (!anchor || isNull(anchor)) {
      anchor = global.scene.createSceneObject("MemoryAnchor_" + id)
      anchor.setParent(this.getSceneObject())
      this.anchors[id] = anchor
    }
    const t = anchor.getTransform()
    t.setWorldPosition(spot)
    const toUser = this.headFrame().pos.sub(spot)
    let flat = new vec3(toUser.x, 0, toUser.z)
    if (flat.length < 0.01) flat = new vec3(0, 0, 1)
    t.setWorldRotation(quat.lookAt(flat.normalize(), vec3.up()))
    this.sfx("memory_land", spot)
    const mem = p ? this.memoryOf(p) : null
    if (mem && this.splatDrop) {
      // "hand" mode: the memory stays where it was let go (anchor does not follow anything).
      this.splatDrop.show(mem, anchor, mode === "hand" ? "air" : "floor", id)
      if (this.particles) this.particles.fadeOut(0.4, 1.4)
    }
    print("[MemoryCourier] memory " + id + " landed (" + mode + ") at " + spot.x.toFixed(0) + " " + spot.y.toFixed(0) + " " + spot.z.toFixed(0))
    GameBus.onMemoryOpened.invoke({ photoId: id, worldPosition: spot, worldRotation: t.getWorldRotation(), anchor, landing: mode })
  }

  // ---------------------------------------------------------------- per frame

  private update(): void {
    if (!this.ready) return
    const dt = getDeltaTime()
    for (const p of this.photos) {
      if (p.stage !== "away") continue
      p.elapsed += dt
      const settled = p.state === "ready" || (p.state === "failed" && !!this.testMemory)
      if ((settled && p.elapsed >= this.minAwaySeconds) || p.elapsed >= Math.max(10, this.maxMemoryWait) || (p.state === "failed" && p.elapsed >= this.minAwaySeconds)) {
        this.sendBird(p)
      }
    }
    // Birds circle in front of the user, following the head slowly.
    if (this.birds.count() > 0) {
      const h = this.headFrame()
      const want = h.pos.add(h.fwd.uniformScale(this.circleDistance)).add(vec3.up().uniformScale(2))
      this.center = this.center.length < 0.01 ? want : vec3.lerp(this.center, want, Math.min(1, dt * 0.8))
      this.birds.setCenter(this.center)
    }
    if (this.pullId !== "" && this.particles) this.updatePull(dt)
  }
}
