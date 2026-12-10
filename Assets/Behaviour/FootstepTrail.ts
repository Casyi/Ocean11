// Leaves a trail of footprints on the real floor as the wearer walks.
//
// How it works:
//  - The head (camera) position is read every frame. When it has moved one
//    stride away from the last print, a new print is dropped under the head,
//    offset left or right. The toes point the way the wearer faces, read from
//    the head: along the travel when walking forward, against it when walking
//    backward, and where the wearer looks when stepping sideways.
//  - The floor height is the lowest height that several recent World Query
//    hits agree on, taken where the wearer looks down and at the floor a
//    little ahead. Once locked it only moves on strong evidence. Until a hit
//    arrives (or in the Lens Studio Preview, where there are none) the floor
//    is assumed to be eyeHeight below the head's starting position.
//
// Units are centimetres, as everywhere in Lens Studio.

const UP = new vec3(0, 1, 0)
const FLOOR_SAMPLES_NEEDED = 8
const FLOOR_CLUSTER_SPREAD = 4 // cm: hits this close together count as the same surface
const FLOOR_MAX_RANGE = 350 // cm from the head: beyond this, depth is too coarse to trust

type Print = {
  object: SceneObject
  transform: Transform
  bornAt: number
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

  /** Set false to stop new prints, for example until the floor is calibrated. Floor probing continues. */
  printsEnabled: boolean = true

  private cameraTransform: Transform | null = null
  private material: Material | null = null
  private footMesh: RenderMesh | null = null

  private prints: Print[] = []
  private nextReuse = 0
  private leftFootNext = true

  private anchor: vec3 | null = null // head position (flattened) at the last print
  private floorY = 0
  private floorDetected = false
  private floorFallbackSet = false
  private floorSamples: number[] = [] // recent accepted floor heights
  private floorLocked = false // after calibration the height only moves on strong evidence
  private wantHighAccuracy = false
  private sessionLabels = false // the running session was created with surface labels
  private sessionHighAccuracy = false
  private fixesSinceLock = 0 // "floor corrected by" events since lockFloor()
  private gazeFloorPoint: vec3 | null = null // last place the wearer's gaze met the floor
  private gazeFloorTime = -1

  private hitTestSession: HitTestSession | null = null
  private lastHitTestTime = 0
  private stepListeners: ((position: vec3, stepCount: number) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.stopHitTestSession())
  }

  /** Called with the floor position of each new print and the running count. */
  onStep(listener: (position: vec3, stepCount: number) => void) {
    this.stepListeners.push(listener)
  }

  /** Floor positions of the prints that currently exist, oldest first. */
  getPrintPositions(): vec3[] {
    const ordered = this.prints.slice().sort((a, b) => a.bornAt - b.bornAt)
    return ordered.map((p) => p.transform.getWorldPosition())
  }

  /** Floor height in world space: detected if possible, otherwise the eyeHeight guess. Null before the first frame. */
  getFloorY(): number | null {
    return this.floorFallbackSet ? this.floorY : null
  }

  /**
   * How settled the floor height is, 0 to 1. It reaches 1 when
   * FLOOR_SAMPLES_NEEDED recent hits agree on the same height.
   */
  getFloorConfidence(): number {
    const cluster = this.floorCluster()
    return cluster ? Math.min(cluster.count / FLOOR_SAMPLES_NEEDED, 1) : 0
  }

  /**
   * Call before asking the wearer to look at the floor. Switches World Query
   * to its high-accuracy mode, which costs more power, until lockFloor().
   */
  beginCalibration() {
    this.wantHighAccuracy = true
    this.floorLocked = false
    this.fixesSinceLock = 0
    if (this.cameraTransform) this.restartHitTestSession()
  }

  /**
   * Call when the floor height is good enough to build on. Returns to the
   * normal World Query mode; after this the height only changes when many
   * new hits agree on a clearly different value.
   */
  lockFloor() {
    this.floorLocked = true
    this.fixesSinceLock = 0
    if (this.wantHighAccuracy) {
      this.wantHighAccuracy = false
      this.restartHitTestSession()
    }
    this.log("floor locked at world y " + this.floorY.toFixed(1))
  }

  /** Where the wearer's gaze last met the floor, or null if that was longer than maxAge seconds ago. */
  getGazeFloorPoint(maxAge: number): vec3 | null {
    if (!this.gazeFloorPoint || getTime() - this.gazeFloorTime > maxAge) return null
    return this.gazeFloorPoint
  }

  /**
   * One short line of floor diagnostics for an on-glasses readout, for example
   * "floor 158cm  hits 9/24  LOCKED  labels on  HA off  fixes 0".
   */
  getDebugLine(): string {
    let floor = "guess " + this.eyeHeight.toFixed(0) + "cm"
    if (this.floorDetected && this.cameraTransform) {
      floor = "floor " + (this.cameraTransform.getWorldPosition().y - this.floorY).toFixed(0) + "cm"
    }
    const cluster = this.floorCluster()
    return (
      floor +
      "  hits " + (cluster ? cluster.count : 0) + "/" + this.floorSamples.length +
      "  " + (this.floorLocked ? "LOCKED" : "calibrating") +
      "  labels " + (this.sessionLabels ? "on" : "off") +
      "  HA " + (this.sessionHighAccuracy ? "on" : "off") +
      "  fixes " + this.fixesSinceLock
    )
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
    this.hitTestSession = this.createHitTestSession(this.wantHighAccuracy)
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
    let entry: Print
    if (this.prints.length < this.maxPrints) {
      const object = global.scene.createSceneObject("Footprint")
      object.setParent(this.getSceneObject()) // removed with this object, e.g. on a test-menu restart
      object.layer = this.getSceneObject().layer
      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = this.footMesh
      visual.mainMaterial = this.material
      entry = { object: object, transform: object.getTransform(), bornAt: now }
      this.prints.push(entry)
    } else {
      entry = this.prints[this.nextReuse]
      this.nextReuse = (this.nextReuse + 1) % this.prints.length
      entry.bornAt = now
    }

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
      if (age > duration + 0.1) continue
      const t = Math.min(age / duration, 1)
      const s = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2) // ease out, overshoot
      const scale = Math.max(s, 0.01)
      p.transform.setWorldScale(new vec3(scale, scale, scale))
    }
  }

  // ---- floor detection ----

  // Each hit is used on its own (the floor height comes from many of them),
  // so the session's built-in smoothing stays off: it assumes one steady ray,
  // and here two different rays share the session.
  private loggedLabels: string[] = []

  private createHitTestSession(highAccuracy: boolean): HitTestSession | null {
    const worldQuery = require("LensStudio:WorldQueryModule")
    // First choice: surface labels (so "ground" comes from SPECS itself) and,
    // while calibrating, high accuracy. Either can be unavailable, for example
    // when Experimental APIs are off, so fall back to a plain session.
    try {
      const options = HitTestSessionOptions.create()
      options.filter = false
      options.classification = true
      options.highAccuracy = highAccuracy
      const session = worldQuery.createHitTestSessionWithOptions(options) as HitTestSession
      session.start() // depth is only computed once the session is started
      this.sessionLabels = true
      this.sessionHighAccuracy = highAccuracy
      this.log("World Query on, surface labels on, high accuracy " + (highAccuracy ? "on" : "off"))
      return session
    } catch (e) {
      this.log("surface labels or high accuracy not available (" + e + "), using a plain session")
    }
    this.sessionLabels = false
    this.sessionHighAccuracy = false
    try {
      const options = HitTestSessionOptions.create()
      options.filter = false
      const session = worldQuery.createHitTestSessionWithOptions(options) as HitTestSession
      session.start()
      return session
    } catch (e) {
      print("FootstepTrail: World Query not available here (" + e + ")")
      return null
    }
  }

  private stopHitTestSession() {
    if (!this.hitTestSession) return
    try {
      this.hitTestSession.stop() // high accuracy keeps drawing power until stopped
    } catch (e) {
      // already stopped or destroyed
    }
    this.hitTestSession = null
  }

  private restartHitTestSession() {
    this.stopHitTestSession()
    this.hitTestSession = this.createHitTestSession(this.wantHighAccuracy)
  }

  private probeFloor(head: vec3) {
    const look = this.cameraTransform.forward.uniformScale(-1)

    // 1. Wherever the wearer is looking, when that is downward. This is the
    //    ray most likely to be inside the depth cameras' view.
    if (look.y < -0.25) {
      this.castFloorRay(head, head.add(look.uniformScale(500)), true)
    }

    // 2. A fixed ray at the floor about a metre ahead. The floor straight
    //    under the head is hidden by the wearer's body.
    const flatLook = new vec3(look.x, 0, look.z)
    if (flatLook.length < 0.01) return // looking straight up or down
    const ahead = flatLook.normalize()
    this.castFloorRay(head, new vec3(head.x + ahead.x * 180, head.y - 300, head.z + ahead.z * 180), false)
  }

  private castFloorRay(head: vec3, end: vec3, isGaze: boolean) {
    const session = this.hitTestSession
    session.hitTest(head, end, (hit) => {
      if (!hit || session !== this.hitTestSession) return
      if (hit.normal.dot(UP) < 0.9) return // a wall or a slope, not a floor

      // When SPECS can name the surface, believe it: only ground counts.
      const label = hit.classification
      const labelled = label !== undefined && label !== null && label !== SurfaceClassification.None
      if (this.loggedLabels.indexOf(String(label)) < 0) {
        // Once per distinct value, to show on the device whether labels arrive at all.
        this.loggedLabels.push(String(label))
        this.log("hit surface label " + String(label) + (labelled ? "" : " (no label)"))
      }
      if (labelled && label !== SurfaceClassification.Ground) return

      // Depth gets less exact with distance, so far hits are not trusted.
      if (hit.position.distance(head) > FLOOR_MAX_RANGE) return

      // Reject tables and chairs: a floor is well below the head.
      const below = head.y - hit.position.y
      if (below < 110 || below > 230) return

      if (isGaze) {
        this.gazeFloorPoint = hit.position
        this.gazeFloorTime = getTime()
      }
      this.addFloorSample(hit.position.y, below)
    })
  }

  // The floor is the LOWEST height that several recent hits agree on. Lowest,
  // because anything else flat and upward-facing (a sofa, a bench, a step)
  // sits above the floor. Several, so one noisy reading below the real floor
  // cannot drag it down.
  private floorCluster(): { y: number; count: number } | null {
    const sorted = this.floorSamples.slice().sort((a, b) => a - b)
    const n = sorted.length
    const need = Math.max(3, Math.ceil(n * 0.25))
    for (let i = 0; i + need <= n; i++) {
      let j = i
      while (j < n && sorted[j] - sorted[i] <= FLOOR_CLUSTER_SPREAD) j++
      const count = j - i
      if (count >= need) return { y: sorted[i + Math.floor(count / 2)], count: count }
    }
    return null
  }

  private addFloorSample(y: number, below: number) {
    this.floorSamples.push(y)
    if (this.floorSamples.length > 24) this.floorSamples.shift()

    const cluster = this.floorCluster()
    if (!cluster) return

    if (!this.floorDetected) {
      this.floorDetected = true
      this.log("floor found " + below.toFixed(0) + " cm below the head")
    }

    // Before the lock the height follows the readings closely. After it, the
    // prints and anchors are sitting on it, so it only moves when many hits
    // agree it is off by more than the eye would forgive.
    const change = Math.abs(cluster.y - this.floorY)
    if (this.floorLocked) {
      if (change < 2 || cluster.count < FLOOR_SAMPLES_NEEDED) return
      this.fixesSinceLock++
      this.log("floor corrected by " + (cluster.y - this.floorY).toFixed(1) + " cm")
    } else if (change < 0.5) {
      return
    }

    // Move the prints already on the ground to the corrected height.
    this.floorY = cluster.y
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
