// Leaves a trail of footprints on the real floor as the wearer walks.
//
// How it works:
//  - The head (camera) position is read every frame. When it has moved one
//    stride away from the last print, a new print is dropped under the head,
//    offset left or right. The toes point the way the wearer faces, read from
//    the head: along the travel when walking forward, against it when walking
//    backward, and where the wearer looks when stepping sideways.
//  - The floor height comes from Snap's AutoFloorFinder package, which
//    estimates it from many World Query hits and keeps it honest over time.
//    Until it has an answer the floor is assumed to be eyeHeight below the
//    head's starting position.
//
// Units are centimetres, as everywhere in Lens Studio.

import { AutoFloorFinder, FloorCalibrationState } from "AutoFloorFinder.lspkg/Scripts/AutoFloorFinder"

const UP = new vec3(0, 1, 0)
const SETTLE_TOLERANCE = 4 // cm: before the floor locks, changes smaller than this do not move the prints
const MIN_FLOOR_BELOW_EYES = 125 // cm
const FADE_INTERVAL = 0.25 // seconds between fade updates

// 0 below 0, 1 above 1, and a soft S-curve between: slow start, slow end.
function smooth(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

type Print = {
  object: SceneObject
  transform: Transform
  bornAt: number
  material: Material // its own clone, so each print can fade on its own
  brightness: number // last value written to the material, 0 to 1
  expired: boolean // faded out by age: hidden for good, slot free for reuse
}

@component
export class FootstepTrail extends BaseScriptComponent {
  @input
  @hint("Material for the prints. It is cloned, and the clone's baseColor is set to printColor.")
  printMaterial: Material

  @input
  @hint("Distance in cm the head must travel before the next print is dropped")
  strideLength: number = 65

  @input
  @hint("Sideways distance in cm from the walking line to each foot")
  footSpacing: number = 9

  @input
  @hint("Oldest prints are reused once this many exist")
  maxPrints: number = 80

  @input
  @hint("Assumed head height in cm above the floor, used until the floor is detected")
  eyeHeight: number = 160

  @input
  @hint("Prints nearer than this many cm (along the floor) are at full brightness")
  fadeStart: number = 250

  @input
  @hint("Prints fade out between fadeStart and this distance in cm, and are hidden beyond it")
  fadeEnd: number = 400

  @input
  @hint("Seconds a print stays at full brightness")
  holdSeconds: number = 30

  @input
  @hint("Seconds a print then takes to fade to nothing")
  fadeSeconds: number = 20

  @input
  @widget(new ColorWidget())
  printColor: vec4 = new vec4(1.0, 0.72, 0.1, 1.0)

  @input
  debug: boolean = true

  /** Total prints dropped since the Lens started. Read this from other scripts. */
  stepCount: number = 0

  /** Set false to stop new prints, for example until the floor is found. */
  printsEnabled: boolean = true

  private cameraTransform: Transform | null = null
  private material: Material | null = null
  private footMesh: RenderMesh | null = null

  private prints: Print[] = []
  private nextReuse = 0
  private lastFadeTime = 0
  private leftFootNext = true

  private anchor: vec3 | null = null // head position (flattened) at the last print
  private floorY = 0
  private floorDetected = false
  private floorFallbackSet = false
  private floorFinder: AutoFloorFinder | null = null
  private stepListeners: ((position: vec3, stepCount: number) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** Called with the floor position of each new print and the running count. */
  onStep(listener: (position: vec3, stepCount: number) => void) {
    this.stepListeners.push(listener)
  }

  /** Floor positions of the prints that currently exist, oldest first. */
  getPrintPositions(): vec3[] {
    const ordered = this.prints.filter((p) => !p.expired).sort((a, b) => a.bornAt - b.bornAt)
    return ordered.map((p) => p.transform.getWorldPosition())
  }

  /** Floor height in world space: found by AutoFloorFinder if possible, otherwise the eyeHeight guess. Null before the first frame. */
  getFloorY(): number | null {
    return this.floorFallbackSet ? this.floorY : null
  }

  /** True once the real floor has been found. */
  isFloorDetected(): boolean {
    return this.floorDetected
  }

  /** True once the floor estimate has settled (AutoFloorFinder reports Locked). */
  isFloorLocked(): boolean {
    return this.floorFinder !== null && this.floorFinder.isLocked()
  }


  private onStart() {
    const cameraObject = this.findCameraObject()
    if (!cameraObject) {
      print("FootstepTrail: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = cameraObject.getTransform()

    if (!this.printMaterial) {
      print("FootstepTrail: ERROR printMaterial is not set, prints would be invisible")
      return
    }
    this.material = this.printMaterial.clone()
    this.material.mainPass.baseColor = this.printColor

    this.footMesh = this.buildFootMesh()
    this.floorFinder = this.createFloorFinder(cameraObject)
    this.log("ready, floor detection " + (this.floorFinder ? "on" : "off (using eyeHeight)"))
  }

  private onUpdate() {
    if (!this.cameraTransform || !this.material || !this.footMesh) return

    const head = this.cameraTransform.getWorldPosition()
    const now = getTime()

    if (!this.floorFallbackSet) {
      this.floorY = head.y - this.eyeHeight
      this.floorFallbackSet = true
    }

    this.animatePrints(now)
    if (now - this.lastFadeTime > FADE_INTERVAL) {
      this.lastFadeTime = now
      this.fadePrints(head, now)
    }

    if (!this.printsEnabled) {
      this.anchor = null // start the stride from wherever the wearer is when prints come back
      return
    }

    const flatHead = new vec3(head.x, 0, head.z)
    if (!this.anchor) {
      this.anchor = flatHead
      return
    }

    const delta = flatHead.sub(this.anchor)
    const distance = delta.length
    if (distance > 300) {
      // Tracking jumped (relocalised). Start again from here without a print.
      this.anchor = flatHead
      return
    }
    if (distance < this.strideLength) return

    const travel = delta.uniformScale(1 / distance)
    const heading = this.footDirection(travel)
    const right = heading.cross(UP)
    const side = this.leftFootNext ? -this.footSpacing : this.footSpacing
    const position = new vec3(
      flatHead.x + right.x * side,
      this.floorY + 0.5, // just above the floor
      flatHead.z + right.z * side
    )
    const yaw = Math.atan2(heading.x, heading.z) // the mesh's toes point along +Z
    this.dropPrint(position, quat.angleAxis(yaw, UP), now)

    this.leftFootNext = !this.leftFootNext
    this.anchor = flatHead
  }

  // Which way the toes point. Feet follow the body, and the head is the best
  // clue to where the body faces: walking forward the toes point along the
  // travel direction, walking backward they still point the way the wearer
  // faces (against the travel), and stepping sideways they point where the
  // wearer looks.
  private footDirection(travel: vec3): vec3 {
    const look = this.cameraTransform.forward.uniformScale(-1)
    const flatLook = new vec3(look.x, 0, look.z)
    if (flatLook.length < 0.2) return travel // looking straight up or down: no facing to read
    const facing = flatLook.normalize()

    const along = travel.dot(facing)
    if (along > 0.5) return travel // forward
    if (along < -0.5) return travel.uniformScale(-1) // backward
    return facing // sideways
  }

  private dropPrint(position: vec3, rotation: quat, now: number) {
    // Reuse a print that has faded out, else make a new one, else take the oldest.
    let entry: Print | null = null
    for (let i = 0; i < this.prints.length; i++) {
      if (this.prints[i].expired) {
        entry = this.prints[i]
        break
      }
    }
    if (!entry && this.prints.length < this.maxPrints) {
      const object = global.scene.createSceneObject("Footprint")
      object.setParent(this.getSceneObject()) // removed with this object, e.g. on a test-menu restart
      object.layer = this.getSceneObject().layer
      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = this.footMesh
      const material = this.material.clone()
      visual.mainMaterial = material
      entry = { object: object, transform: object.getTransform(), bornAt: now, material: material, brightness: -1, expired: false }
      this.prints.push(entry)
    } else if (!entry) {
      entry = this.prints[this.nextReuse]
      this.nextReuse = (this.nextReuse + 1) % this.prints.length
    }
    entry.bornAt = now
    entry.expired = false
    entry.object.enabled = true
    this.setBrightness(entry, 1)

    entry.transform.setWorldPosition(position)
    entry.transform.setWorldRotation(rotation)
    entry.transform.setWorldScale(new vec3(0.01, 0.01, 0.01))

    this.stepCount++
    this.log("step " + this.stepCount + " at " + position.toString())
    for (let i = 0; i < this.stepListeners.length; i++) {
      this.stepListeners[i](position, this.stepCount)
    }
  }

  // New prints grow from a dot to full size with a small overshoot.
  private animatePrints(now: number) {
    const duration = 0.3
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      const age = now - p.bornAt
      if (p.expired || age > duration + 0.1) continue
      const t = Math.min(age / duration, 1)
      const s = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2) // ease out, overshoot
      const scale = Math.max(s, 0.01)
      p.transform.setWorldScale(new vec3(scale, scale, scale))
    }
  }

  // Prints fade with distance (a print is too small to read from far away)
  // and with age. The material is opaque and SPECS shows black as nothing,
  // so fading means scaling the colour toward black. Runs a few times a
  // second, and only writes to a material when its value has changed.
  private fadePrints(head: vec3, now: number) {
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (p.expired) continue

      const age = now - p.bornAt
      if (age >= this.holdSeconds + this.fadeSeconds) {
        p.expired = true
        p.object.enabled = false
        continue
      }
      const byAge = 1 - smooth((age - this.holdSeconds) / Math.max(this.fadeSeconds, 0.01))

      const position = p.transform.getWorldPosition()
      const dx = position.x - head.x
      const dz = position.z - head.z
      const distance = Math.sqrt(dx * dx + dz * dz)
      const byDistance = 1 - smooth((distance - this.fadeStart) / Math.max(this.fadeEnd - this.fadeStart, 0.01))

      const brightness = Math.min(byAge, byDistance)
      const visible = brightness > 0.01
      if (p.object.enabled !== visible) p.object.enabled = visible
      if (visible && Math.abs(brightness - p.brightness) > 0.01) this.setBrightness(p, brightness)
    }
  }

  private setBrightness(p: Print, brightness: number) {
    p.brightness = brightness
    const c = this.printColor
    p.material.mainPass.baseColor = new vec4(c.x * brightness, c.y * brightness, c.z * brightness, c.w)
  }

  // ---- floor height ----

  // Snap's AutoFloorFinder package owns the floor height. It needs its camera
  // set before it wakes, and a prefab cannot hold a reference to the scene's
  // camera, so it is created here on a disabled object, given the camera, and
  // then enabled. It stops its own World Query session when destroyed.
  private createFloorFinder(cameraObject: SceneObject): AutoFloorFinder | null {
    try {
      const holder = global.scene.createSceneObject("FloorFinder")
      holder.setParent(this.getSceneObject()) // removed with this object on a test-menu restart
      holder.enabled = false
      const finder = holder.createComponent(AutoFloorFinder.getTypeName()) as AutoFloorFinder
      finder.worldCamera = cameraObject.getComponent("Component.Camera")
      // The package accepts surfaces from 90 cm below the eyes, which lets a
      // table or desk pass as the floor. The wearer walks here, so anything
      // nearer than this is furniture.
      finder.minUserToFloorDistanceCm = MIN_FLOOR_BELOW_EYES
      holder.enabled = true
      finder.addOnFloorUpdated(this.onFloorUpdated)
      finder.addOnCalibrationStateChanged(this.onCalibrationChanged)
      return finder
    } catch (e) {
      print("FootstepTrail: floor finder not available here (" + e + ")")
      return null
    }
  }

  private onFloorUpdated = (floorWorldY: number): void => {
    if (!this.floorDetected) {
      this.floorDetected = true
      if (this.cameraTransform) {
        this.log("floor found " + (this.cameraTransform.getWorldPosition().y - floorWorldY).toFixed(0) + " cm below the head")
      }
    } else if (Math.abs(floorWorldY - this.floorY) >= 2) {
      this.log("floor corrected by " + (floorWorldY - this.floorY).toFixed(1) + " cm")
    }
    this.floorFallbackSet = true

    // Until the finder locks it commits a fresh estimate every few seconds.
    // Prints already on the ground would visibly hop with each one, so small
    // changes wait for the lock; only a clear error moves them straight away.
    const locked = this.floorFinder !== null && this.floorFinder.isLocked()
    if (this.prints.length > 0 && !locked && Math.abs(floorWorldY - this.floorY) < SETTLE_TOLERANCE) return
    this.moveFloorTo(floorWorldY)
  }

  private onCalibrationChanged = (state: FloorCalibrationState): void => {
    if (state !== FloorCalibrationState.Locked || !this.floorFinder) return
    this.log("floor locked")
    this.moveFloorTo(this.floorFinder.getFloorWorldY())
  }


  // Moves the prints already on the ground to the new height as well.
  private moveFloorTo(y: number) {
    this.floorY = y
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i].transform.getWorldPosition()
      this.prints[i].transform.setWorldPosition(new vec3(p.x, this.floorY + 0.5, p.z))
    }
  }

  // ---- helpers ----

  private findCameraObject(): SceneObject | null {
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = this.findCameraIn(global.scene.getRootObject(i))
      if (found) return found
    }
    return null
  }

  private findCameraIn(object: SceneObject): SceneObject | null {
    if (!object.enabled) return null
    const camera = object.getComponent("Component.Camera")
    // The perspective camera is the world camera. Orthographic ones draw UI.
    if (camera && camera.enabled && camera.type === Camera.Type.Perspective) return object
    const count = object.getChildrenCount()
    for (let i = 0; i < count; i++) {
      const found = this.findCameraIn(object.getChild(i))
      if (found) return found
    }
    return null
  }

  // A flat footprint about 25 cm long lying in the XZ plane, toes toward +Z:
  // an oval sole and a round heel.
  private buildFootMesh(): RenderMesh {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    let vertexCount = 0
    const addOval = (centreZ: number, radiusX: number, radiusZ: number) => {
      const segments = 20
      const centreIndex = vertexCount
      builder.appendVerticesInterleaved([0, 0, centreZ, 0, 1, 0, 0.5, 0.5])
      vertexCount++
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2
        const c = Math.cos(a)
        const s = Math.sin(a)
        builder.appendVerticesInterleaved([c * radiusX, 0, centreZ + s * radiusZ, 0, 1, 0, 0.5 + c * 0.5, 0.5 + s * 0.5])
        vertexCount++
      }
      for (let i = 0; i < segments; i++) {
        const a = centreIndex + 1 + i
        const b = centreIndex + 1 + ((i + 1) % segments)
        // Both windings, so the print shows whichever way the material culls.
        builder.appendIndices([centreIndex, a, b, centreIndex, b, a])
      }
    }

    addOval(4.5, 4.6, 8.2) // sole
    addOval(-8.6, 3.4, 3.6) // heel

    builder.updateMesh()
    return builder.getMesh()
  }

  private log(message: string) {
    if (this.debug) print("FootstepTrail: " + message)
  }
}
