// HandMenu.ts
// Area C: our own menu on the LEFT hand. Turn the left palm toward your eyes and a Photo button
// appears beside the hand. Poke it with a finger of the other hand: the 3-2-1 countdown starts and
// the photo is taken (GameBus.requestCapture -> CaptureFlow). Poke only: no pinch, no far ray and
// no hand pose takes a photo, so it can't happen by accident. Works at any time (CaptureFlow says
// when the doves are busy).
//
// The Specs system menu on the palm belongs to the OS and can't be removed by a Lens: our buttons
// are a small row ABOVE the fingertips (Photo, Museum, Restart, left to right) so the two never
// overlap, and the row stays small and close to the hand.
// In the Lens Studio Preview (no tracked hand) the menu floats low on the left, so it can be tested.
//
// @inputs: buttonTemplate (the capture button's look), labelTemplate (a Text to copy for the label).

import { IK } from "InteractionKit.lspkg/IK"
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Head } from "../../Core/Scripts/Head"
import { Sounds } from "../../Core/Scripts/Sounds"
import { Restarter } from "../../Core/Scripts/Restarter"

const POKE_ONLY = 4 // InteractionKit TargetingMode.Poke
const SHOW_SPEED = 10
const PRESS_COOLDOWN_SEC = 4
const RESTART_CONFIRM_SEC = 3 // Restart needs a second poke within this time

@component
export class HandMenu extends BaseScriptComponent {
  @input
  @hint("Object whose look the Photo button copies (the capture button)")
  buttonTemplate: SceneObject

  @input
  @allowUndefined
  @hint("Text to copy for the button label")
  labelTemplate: Text

  @input
  @hint("Button label")
  label: string = "Photo"

  @input
  @hint("Button diameter, cm")
  buttonSizeCm: number = 3.5

  @input
  @hint("From the left palm to the Photo button: toward your right, up, toward you (cm). The row goes to the right from there.")
  offset: vec3 = new vec3(-2, 14, 2)

  private root: SceneObject | null = null
  private button: SceneObject | null = null
  private restartButton: SceneObject | null = null
  private restartLabel: Text | null = null
  private restartArmedAt = -100
  private shown = 0
  private pressedAt = -100
  private isEditor = false
  private baseScale = vec3.one()

  onAwake() {
    this.isEditor = global.deviceInfoSystem.isEditor()
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  private build() {
    if (!this.buttonTemplate) {
      print("HandMenu: no buttonTemplate, no menu")
      return
    }
    const root = global.scene.createSceneObject("HandMenu")
    root.setParent(this.getSceneObject())
    this.root = root
    const size = this.buttonSizeCm || 5
    this.button = this.makeButton(root, "HandMenuPhoto", this.label, vec3.zero(), () => this.press()).btn
    // Museum, below Photo: opens or closes the memory museum.
    this.makeButton(root, "HandMenuMuseum", "Museum", new vec3(size * 2.2, 0, 0), () => this.pressMuseum())
    // Restart, at the bottom; two pokes so it can't happen by accident.
    const r = this.makeButton(root, "HandMenuRestart", "Restart", new vec3(size * 4.4, 0, 0), () => this.pressRestart())
    this.restartButton = r.btn
    this.restartLabel = r.label
    // Sound settings, a row above: each poke steps the loudness 100 -> 75 -> 50 -> 25 -> 0 -> 100 %.
    const m = this.makeButton(root, "HandMenuMusic", "", new vec3(-size * 0.6, size * 2.8, 0), () => this.pressLevel(true))
    const f = this.makeButton(root, "HandMenuSfx", "", new vec3(size * 3.8, size * 2.8, 0), () => this.pressLevel(false))
    // End, between the two sound buttons: straight to the ending, every picture in a half circle.
    this.makeButton(root, "HandMenuEnd", "End", new vec3(size * 1.6, size * 2.8, 0), () => this.pressEnd())
    this.musicLabel = m.label
    this.sfxLabel = f.label
    this.showLevels()
    root.enabled = false
    print("HandMenu: ready, left palm toward you shows the Photo, Museum and Restart buttons (poke only)")
  }

  private makeButton(root: SceneObject, name: string, label: string, at: vec3, onPress: () => void): { btn: SceneObject; label: Text | null } {
    const holder = global.scene.createSceneObject(name + "Slot")
    holder.setParent(root)
    holder.getTransform().setLocalPosition(at)
    const btn = holder.copyWholeHierarchy(this.buttonTemplate)
    btn.name = name
    btn.enabled = true
    this.strip(btn)
    btn.getTransform().setLocalPosition(vec3.zero())
    btn.getTransform().setLocalRotation(quat.quatIdentity())
    // Scale the copy so its widest mesh is buttonSizeCm.
    btn.getTransform().setWorldScale(this.buttonTemplate.getTransform().getWorldScale())
    const w = this.worldWidth(btn)
    if (w > 0.001) btn.getTransform().setWorldScale(btn.getTransform().getWorldScale().uniformScale((this.buttonSizeCm || 5) / w))
    this.baseScale = btn.getTransform().getLocalScale()

    const collider = btn.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    const sc = btn.getTransform().getWorldScale()
    shape.radius = ((this.buttonSizeCm || 5) * 0.6) / Math.max(0.0001, Math.max(sc.x, sc.y, sc.z))
    collider.shape = shape
    const inter = btn.createComponent(Interactable.getTypeName()) as Interactable
    // The editor mouse is not a poke: let it click the buttons there.
    inter.targetingMode = this.isEditor ? 7 : POKE_ONLY
    inter.colliders = [collider]
    inter.onTriggerStart.add(() => onPress())

    let txt: Text | null = null
    if (this.labelTemplate) {
      const t = holder.copySceneObject(this.labelTemplate.getSceneObject())
      t.name = name + "Label"
      t.getTransform().setLocalPosition(new vec3(0, -(this.buttonSizeCm || 5) * 0.9, 0))
      t.getTransform().setLocalRotation(quat.quatIdentity())
      txt = t.getComponent("Component.Text") as Text
      if (txt) {
        txt.text = label
        // The handwritten font runs wider: a little smaller, so the labels don't touch.
        txt.size = Math.max(8, Math.round(txt.size * 0.75))
      }
      t.enabled = true
    }
    return { btn, label: txt }
  }

  private museumAt = -10
  private levelAt = -10
  private musicLabel: Text | null = null
  private sfxLabel: Text | null = null

  private pressLevel(music: boolean) {
    if (this.shown < 0.5) return
    const now = getTime()
    if (now - this.levelAt < 0.6) return // one poke can fire twice
    this.levelAt = now
    const step = (v: number) => (v <= 0.01 ? 1 : Math.max(0, Math.round((v - 0.25) * 4) / 4))
    const mu = music ? step(Sounds.musicLevel()) : Sounds.musicLevel()
    const fx = music ? Sounds.sfxLevel() : step(Sounds.sfxLevel())
    Sounds.setLevels(mu, fx)
    this.showLevels()
    if (!music && this.button) Sounds.play("egg_select", this.button.getTransform().getWorldPosition())
    print("HandMenu: music " + Math.round(mu * 100) + "%, sounds " + Math.round(fx * 100) + "%")
  }

  private showLevels() {
    if (this.musicLabel) this.musicLabel.text = "Music " + Math.round(Sounds.musicLevel() * 100) + "%"
    if (this.sfxLabel) this.sfxLabel.text = "Sounds " + Math.round(Sounds.sfxLevel() * 100) + "%"
  }

  private pressEnd() {
    print("HandMenu: End")
    GameBus.endNow.invoke()
  }

  private pressMuseum() {
    if (this.shown < 0.5) return
    const now = getTime()
    if (now - this.museumAt < 1) return // one poke can fire twice
    this.museumAt = now
    print("HandMenu: Museum")
    GameBus.museumToggle.invoke()
  }

  private pressRestart() {
    if (this.shown < 0.5) return
    const now = getTime()
    if (now - this.restartArmedAt > RESTART_CONFIRM_SEC) {
      this.restartArmedAt = now
      if (this.restartLabel) this.restartLabel.text = "Poke again"
      print("HandMenu: Restart armed, poke again to start over")
      return
    }
    // One poke can fire twice: the confirming poke must come a moment after the first.
    if (now - this.restartArmedAt < 0.8) return
    this.restartArmedAt = -100
    print("HandMenu: Restart")
    Restarter.restart()
  }

  private press() {
    const now = getTime()
    if (now - this.pressedAt < PRESS_COOLDOWN_SEC || this.shown < 0.5) return
    this.pressedAt = now
    print("HandMenu: Photo pressed")
    GameBus.requestCapture.invoke()
  }

  /** Where the menu goes: beside the left palm when it faces the eyes; null = hidden. */
  private anchor(): vec3 | null {
    const cam = Head.object()
    if (!cam) return null
    const ct = cam.getTransform()
    const right = ct.right
    const toward = ct.back // toward the wearer
    try {
      const h: any = IK.HandInputData.getHand("left" as any)
      if (h && h.isTracked()) {
        const facing = h.isFacingCamera ? h.isFacingCamera() : true
        const palm: vec3 | null = h.getPalmCenter()
        if (facing && palm) {
          return palm
            .add(right.uniformScale(this.offset.x))
            .add(vec3.up().uniformScale(this.offset.y))
            .add(toward.uniformScale(this.offset.z))
        }
        return null
      }
    } catch (e) {}
    if (!this.isEditor) return null
    // Preview: low on the left, beside where the palette floats.
    const rot = ct.getWorldRotation()
    return ct
      .getWorldPosition()
      .add(rot.multiplyVec3(new vec3(0, 0, -1)).uniformScale(40))
      .add(rot.multiplyVec3(new vec3(-1, 0, 0)).uniformScale(26))
      .add(vec3.up().uniformScale(-10))
  }

  private update() {
    if (!this.root || !this.button) return
    const dt = getDeltaTime()
    const busy = getTime() - this.pressedAt < PRESS_COOLDOWN_SEC
    const at = busy ? null : this.anchor()
    this.shown += ((at ? 1 : 0) - this.shown) * Math.min(1, dt * SHOW_SPEED)
    this.root.enabled = this.shown > 0.03
    if (!this.root.enabled) return
    const t = this.root.getTransform()
    if (at) t.setWorldPosition(this.shown < 0.1 ? at : vec3.lerp(t.getWorldPosition(), at, Math.min(1, dt * 20)))
    const look = Head.position().sub(t.getWorldPosition())
    if (look.length > 0.01) t.setWorldRotation(quat.lookAt(look.normalize(), vec3.up()))
    this.button.getTransform().setLocalScale(this.baseScale.uniformScale(Math.max(0.01, this.shown)))
    if (this.restartButton) this.restartButton.getTransform().setLocalScale(this.baseScale.uniformScale(Math.max(0.01, this.shown * 0.8)))
    if (this.restartLabel && getTime() - this.restartArmedAt > RESTART_CONFIRM_SEC && this.restartLabel.text !== "Restart") this.restartLabel.text = "Restart"
  }

  /** The copy must not keep the template's own colliders and interactions. */
  private strip(o: SceneObject) {
    const its = o.getComponents(Interactable.getTypeName()) as Interactable[]
    for (const it of its) it.destroy()
    const cols = o.getComponents("Physics.ColliderComponent") as ColliderComponent[]
    for (const c of cols) c.destroy()
    for (let i = 0; i < o.getChildrenCount(); i++) this.strip(o.getChild(i))
  }

  private worldWidth(o: SceneObject): number {
    let w = 0
    const rmv = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (rmv && rmv.mesh) {
      const size = rmv.mesh.aabbMax.sub(rmv.mesh.aabbMin)
      w = Math.max(size.x, size.y) * o.getTransform().getWorldScale().x
    }
    for (let i = 0; i < o.getChildrenCount(); i++) w = Math.max(w, this.worldWidth(o.getChild(i)))
    return w
  }
}
