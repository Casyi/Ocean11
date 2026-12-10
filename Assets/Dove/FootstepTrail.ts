// Leaves a trail of footprints on the real floor as the wearer walks.
//
// How it works:
//  - The head (camera) position is read every frame. When it has moved one
//    stride away from the last print, a new print is dropped under the head,
//    offset left or right and turned to face the direction of travel.
//  - The floor height comes from a World Query hit test aimed at the floor a
//    little ahead of the wearer. Until a hit arrives (or in the Lens Studio
//    Preview, where there may be none) the floor is assumed to be eyeHeight
//    below the head's starting position.
//
// Units are centimetres, as everywhere in Lens Studio.

const UP = new vec3(0, 1, 0)

type Print = {
  object: SceneObject
  transform: Transform
  bornAt: number
  order: number // step number, so the oldest print can be found
  eaten: boolean // hidden and waiting to be reused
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
  @widget(new ColorWidget())
  printColor: vec4 = new vec4(1.0, 0.72, 0.1, 1.0)

  @input
  debug: boolean = true

  /** Total prints dropped since the Lens started. Read this from other scripts. */
  stepCount: number = 0

  private cameraTransform: Transform | null = null
  private material: Material | null = null
  private footMesh: RenderMesh | null = null

  private prints: Print[] = []
  private leftFootNext = true

  private anchor: vec3 | null = null // head position (flattened) at the last print
  private floorY = 0
  private floorDetected = false
  private floorFallbackSet = false

  private hitTestSession: HitTestSession | null = null
  private lastHitTestTime = 0
  private stepListeners: ((position: vec3, stepCount: number) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** Called with the floor position of each new print and the running count. */
  onStep(listener: (position: vec3, stepCount: number) => void) {
    this.stepListeners.push(listener)
  }

  /** Floor positions of the prints that currently exist (not eaten), oldest first. */
  getPrintPositions(): vec3[] {
    const ordered = this.prints.filter((p) => !p.eaten).sort((a, b) => a.order - b.order)
    return ordered.map((p) => p.transform.getWorldPosition())
  }

  /** Position of the oldest print that has not been eaten, or null if there is none. */
  peekOldestPrint(): vec3 | null {
    const oldest = this.oldestUneaten()
    return oldest ? oldest.transform.getWorldPosition() : null
  }

  /**
   * Eats the oldest print: it disappears and its position is returned. Each
   * print is handed out once. Its object is reused for a later step.
   */
  eatOldestPrint(): vec3 | null {
    const oldest = this.oldestUneaten()
    if (!oldest) return null
    oldest.eaten = true
    oldest.object.enabled = false
    return oldest.transform.getWorldPosition()
  }

  /** Floor height in world space: detected if possible, otherwise the eyeHeight guess. Null before the first frame. */
  getFloorY(): number | null {
    return this.floorFallbackSet ? this.floorY : null
  }

  /** True once World Query has found the real floor. */
  isFloorDetected(): boolean {
    return this.floorDetected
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
    this.hitTestSession = this.createHitTestSession()
    this.log("ready, floor detection " + (this.hitTestSession ? "on" : "off (using eyeHeight)"))
  }

  private onUpdate() {
    if (!this.cameraTransform || !this.material || !this.footMesh) return

    const head = this.cameraTransform.getWorldPosition()
    const now = getTime()

    if (!this.floorFallbackSet) {
      this.floorY = head.y - this.eyeHeight
      this.floorFallbackSet = true
    }

    if (this.hitTestSession && now - this.lastHitTestTime > 0.25) {
      this.lastHitTestTime = now
      this.probeFloor(head)
    }

    this.animatePrints(now)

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

    const heading = delta.uniformScale(1 / distance)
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

  private dropPrint(position: vec3, rotation: quat, now: number) {
    let entry: Print
    if (this.prints.length < this.maxPrints) {
      const object = global.scene.createSceneObject("Footprint")
      object.layer = this.getSceneObject().layer
      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = this.footMesh
      visual.mainMaterial = this.material
      entry = { object: object, transform: object.getTransform(), bornAt: now, order: 0, eaten: false }
      this.prints.push(entry)
    } else {
      // Reuse an eaten print if there is one, otherwise the oldest one.
      entry = this.prints[0]
      for (let i = 0; i < this.prints.length; i++) {
        const p = this.prints[i]
        if (p.eaten) {
          entry = p
          break
        }
        if (p.order < entry.order) entry = p
      }
      entry.object.enabled = true
    }
    entry.bornAt = now
    entry.order = this.stepCount + 1
    entry.eaten = false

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
      if (p.eaten) continue
      const age = now - p.bornAt
      if (age > duration + 0.1) continue
      const t = Math.min(age / duration, 1)
      const s = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2) // ease out, overshoot
      const scale = Math.max(s, 0.01)
      p.transform.setWorldScale(new vec3(scale, scale, scale))
    }
  }

  // ---- floor detection ----

  private createHitTestSession(): HitTestSession | null {
    try {
      const worldQuery = require("LensStudio:WorldQueryModule")
      const options = HitTestSessionOptions.create()
      options.filter = true
      return worldQuery.createHitTestSessionWithOptions(options)
    } catch (e) {
      print("FootstepTrail: World Query not available here (" + e + ")")
      return null
    }
  }

  private probeFloor(head: vec3) {
    // Aim at the floor about a metre ahead: the cameras see that spot, while
    // the floor straight under the head is hidden by the wearer's body.
    const look = this.cameraTransform.forward.uniformScale(-1)
    let flatLook = new vec3(look.x, 0, look.z)
    if (flatLook.length < 0.01) return // looking straight up or down
    flatLook = flatLook.normalize()

    const end = new vec3(head.x + flatLook.x * 180, head.y - 300, head.z + flatLook.z * 180)
    this.hitTestSession.hitTest(head, end, (hit) => {
      if (!hit) return
      if (hit.normal.dot(UP) < 0.9) return // a wall or a slope, not a floor

      // Reject tables and chairs: a floor is well below the head.
      const below = head.y - hit.position.y
      if (below < 110 || below > 230) return

      if (!this.floorDetected) {
        this.floorDetected = true
        this.floorY = hit.position.y
        this.log("floor found " + below.toFixed(0) + " cm below the head")
      } else {
        this.floorY = this.floorY + (hit.position.y - this.floorY) * 0.3
      }
    })
  }

  // ---- helpers ----

  private oldestUneaten(): Print | null {
    let oldest: Print | null = null
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (p.eaten) continue
      if (!oldest || p.order < oldest.order) oldest = p
    }
    return oldest
  }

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
