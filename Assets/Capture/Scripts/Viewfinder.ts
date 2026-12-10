// Viewfinder.ts
// Area C: four glowing corner brackets that show what the photo will contain while the countdown
// runs, so the user can lower their hands and still know what is in the shot. One mesh, one draw
// call; CaptureFlow calls show(center, rotation, side) and hide(); flash() on the shutter.

const BARS = 8 // two per corner

@component
export class Viewfinder extends BaseScriptComponent {
  @input
  @hint("Unlit material to copy (MagritteBird.mat)")
  baseMaterial: Material

  @input
  @hint("Plain white texture (WhiteMask)")
  maskTexture: Texture

  @input
  @hint("Bracket colour (added as light: keep it bright)")
  color: vec4 = new vec4(1, 0.9, 0.55, 1)

  @input
  @hint("Bracket thickness, cm")
  thickness: number = 0.5

  private obj: SceneObject | null = null
  private builder: MeshBuilder | null = null
  private material: Material | null = null
  private side = 20
  private flashLeft = 0
  private time = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  /** Brackets around a square of `side` cm at `center`, facing along `rotation`'s forward. */
  show(center: vec3, rotation: quat, side: number): void {
    if (!this.obj) return
    this.side = Math.max(4, side)
    this.writeBars()
    const t = this.obj.getTransform()
    t.setWorldPosition(center)
    t.setWorldRotation(rotation)
    this.flashLeft = 0
    this.obj.enabled = true
  }

  /** A short bright flash (the shutter), then hide. */
  flash(): void {
    if (!this.obj || !this.obj.enabled) return
    this.flashLeft = 0.35
  }

  /** The brackets' object (UI: kept out of photos). */
  meshObject(): SceneObject | null {
    if (!this.obj) this.build()
    return this.obj
  }

  hide(): void {
    this.flashLeft = 0
    if (this.obj) this.obj.enabled = false
  }

  private build(): void {
    if (this.obj) return
    if (this.baseMaterial) {
      this.material = this.baseMaterial.clone()
      try {
        const pass = this.material.mainPass
        if (this.maskTexture) {
          pass.baseTex = this.maskTexture
          pass.opacityTex = this.maskTexture
        }
        pass.baseColor = this.color
        pass.blendMode = BlendMode.Add
        pass.depthWrite = false
        pass.twoSided = true
      } catch (e) {
        print("[Viewfinder] material setup: " + e)
      }
    }
    this.obj = global.scene.createSceneObject("ViewfinderMesh")
    this.obj.setParent(this.getSceneObject())
    const rmv = this.obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const b = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "texture0", components: 2 }
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const verts: number[] = []
    const idx: number[] = []
    for (let i = 0; i < BARS; i++) {
      verts.push(0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1)
      const a = i * 4
      idx.push(a, a + 1, a + 2, a, a + 2, a + 3)
    }
    b.appendVerticesInterleaved(verts)
    b.appendIndices(idx)
    rmv.mesh = b.getMesh()
    if (this.material) rmv.mainMaterial = this.material
    b.updateMesh()
    this.builder = b
    this.obj.enabled = false
  }

  /** Eight bars in the object's local XY plane: an L at each corner, a quarter of the side long. */
  private writeBars(): void {
    const b = this.builder
    if (!b) return
    const h = this.side / 2
    const len = this.side * 0.25
    const th = Math.max(0.1, this.thickness)
    // [x0, y0, x1, y1] rectangles
    const rects: number[][] = []
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ]
    for (let i = 0; i < 4; i++) {
      const sx = corners[i][0]
      const sy = corners[i][1]
      const cx = sx * h
      const cy = sy * h
      // horizontal arm, then vertical arm, both pointing inward from the corner
      rects.push([cx, cy - (sy * th) / 2, cx - sx * len, cy + (sy * th) / 2])
      rects.push([cx - (sx * th) / 2, cy, cx + (sx * th) / 2, cy - sy * len])
    }
    for (let i = 0; i < BARS; i++) {
      const r = rects[i]
      const x0 = Math.min(r[0], r[2])
      const x1 = Math.max(r[0], r[2])
      const y0 = Math.min(r[1], r[3])
      const y1 = Math.max(r[1], r[3])
      const q = [
        [x0, y0, 0, 0],
        [x1, y0, 1, 0],
        [x1, y1, 1, 1],
        [x0, y1, 0, 1]
      ]
      for (let k = 0; k < 4; k++) b.setVertexInterleaved(i * 4 + k, [q[k][0], q[k][1], 0, q[k][2], q[k][3]])
    }
    b.updateMesh()
  }

  private update(): void {
    if (!this.obj || !this.obj.enabled || !this.material) return
    const dt = getDeltaTime()
    this.time += dt
    let k = 0.75 + 0.25 * Math.sin(this.time * 6) // gentle pulse while counting
    if (this.flashLeft > 0) {
      this.flashLeft -= dt
      k = 2.5
      if (this.flashLeft <= 0) {
        this.hide()
        return
      }
    }
    try {
      this.material.mainPass.baseColor = new vec4(this.color.x * k, this.color.y * k, this.color.z * k, 1)
    } catch (e) {}
  }
}
