// CourierTrail.ts
// Owns: a light ribbon that follows a target (the courier dove). One mesh, one draw call.
// The ribbon faces the camera and tapers to nothing at its tail.
// @inputs: target, cameraObject, material, points, width, minStep.
// Must NOT: move the target or know about the capture flow.

@component
export class CourierTrail extends BaseScriptComponent {
  @input
  @hint("Object the trail follows (the dove)")
  @allowUndefined
  target: SceneObject

  @input
  @allowUndefined
  @hint("Camera object, so the ribbon faces the viewer. Found automatically when empty.")
  cameraObject: SceneObject

  @input
  @hint("Bright unlit material for the ribbon")
  material: Material

  @input
  @hint("Number of points along the ribbon")
  points: number = 28

  @input
  @hint("Ribbon width at the head (cm)")
  width: number = 3

  @input
  @hint("Distance (cm) the target moves before a new point is added")
  minStep: number = 2

  private builder: MeshBuilder
  private history: vec3[] = []
  private emitting = false
  private rmv: RenderMeshVisual
  private meshObject: SceneObject

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  /** Start emitting from the current target position. */
  startTrail(target?: SceneObject): void {
    if (target) this.target = target
    if (!this.target) return
    const p = this.target.getTransform().getWorldPosition()
    this.history = []
    for (let i = 0; i < this.pointCount(); i++) this.history.push(p)
    this.emitting = true
    if (this.meshObject) this.meshObject.enabled = true
  }

  /** Stop adding points; the ribbon collapses to the last point and hides. */
  stopTrail(): void {
    this.emitting = false
  }

  private pointCount(): number {
    return Math.max(4, Math.floor(this.points || 28))
  }

  private build(): void {
    if (!this.cameraObject || isNull(this.cameraObject)) {
      for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
        const obj = global.scene.getRootObject(i)
        if (obj.getComponent("Component.Camera")) {
          this.cameraObject = obj
          break
        }
      }
    }
    // Child of this object, so it is destroyed with the prefab. Vertices are written in its
    // local space (world points times the inverse world transform), so moving the area is fine.
    this.meshObject = global.scene.createSceneObject("CourierTrailMesh")
    this.meshObject.setParent(this.getSceneObject())
    this.rmv = this.meshObject.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "texture0", components: 2 }
    ])
    this.builder.topology = MeshTopology.Triangles
    this.builder.indexType = MeshIndexType.UInt16
    const n = this.pointCount()
    const verts: number[] = []
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1)
      verts.push(0, 0, 0, u, 0, 0, 0, 0, u, 1)
    }
    this.builder.appendVerticesInterleaved(verts)
    const idx: number[] = []
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
    this.builder.appendIndices(idx)
    this.rmv.mesh = this.builder.getMesh()
    if (this.material) this.rmv.mainMaterial = this.material
    this.builder.updateMesh()
    this.meshObject.enabled = false
  }

  private tick(): void {
    if (!this.builder || !this.meshObject || !this.meshObject.enabled) return
    const n = this.pointCount()
    if (this.history.length !== n) return

    if (this.emitting && this.target) {
      const head = this.target.getTransform().getWorldPosition()
      if (head.distance(this.history[0]) > (this.minStep || 2)) {
        this.history.unshift(head)
        this.history.pop()
      } else {
        this.history[0] = head
      }
    } else {
      // Collapse the tail toward the head, then hide.
      let collapsed = true
      for (let i = 1; i < n; i++) {
        this.history[i] = vec3.lerp(this.history[i], this.history[i - 1], 0.25)
        if (this.history[i].distance(this.history[0]) > 0.5) collapsed = false
      }
      if (collapsed) {
        this.meshObject.enabled = false
        return
      }
    }

    const cam = this.cameraObject ? this.cameraObject.getTransform().getWorldPosition() : vec3.zero()
    const toLocal = this.meshObject.getTransform().getInvertedWorldTransform()
    for (let i = 0; i < n; i++) {
      const p = this.history[i]
      const next = i < n - 1 ? this.history[i + 1] : p
      const prev = i > 0 ? this.history[i - 1] : p
      let dir = prev.sub(next)
      if (dir.length < 0.0001) dir = vec3.up()
      const toCam = cam.sub(p)
      let side = dir.cross(toCam)
      if (side.length < 0.0001) side = vec3.right()
      const taper = 1 - i / (n - 1)
      side = side.normalize().uniformScale((this.width || 3) * 0.5 * taper)
      const a = toLocal.multiplyPoint(p.add(side))
      const b = toLocal.multiplyPoint(p.sub(side))
      const u = i / (n - 1)
      this.builder.setVertexInterleaved(i * 2, [a.x, a.y, a.z, u, 0])
      this.builder.setVertexInterleaved(i * 2 + 1, [b.x, b.y, b.z, u, 1])
    }
    this.builder.updateMesh()
  }
}
