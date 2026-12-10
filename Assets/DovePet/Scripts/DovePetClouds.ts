// DovePetClouds.ts
// Owns: one soft white cloud under each egg of the row, in the spirit of René Magritte's skies
// (round, bright cumulus with a calm flat base). The clouds are built at runtime from overlapping
// squashed spheres (MeshBuilder), so they need no model, only a material. They drift gently and
// show only while all three eggs stand in the row (the Pick phase).
// Lives on EggClouds, a child of EggPickerRoot, so the clouds move with the row when it is stood
// on the table. Everything it creates sits under its own SceneObject and goes when the area does.
// @inputs: picker, cloudMaterial, cloudScale, driftCm, driftSpeed.
// Must NOT: move the eggs, change the phase flow, or touch UI or audio.

import { DovePetEggPicker } from "./DovePetEggPicker"
import { sphere } from "./DovePetHatchEffects"

type Puff = { x: number; y: number; z: number; r: number }

/** One cloud's puffs in cm, base at y = 0. Each cloud turns and mirrors this a little. */
const PUFFS: Puff[] = [
  { x: 0, y: 3.4, z: 0, r: 5.0 },
  { x: 0.8, y: 5.4, z: 0.3, r: 3.4 },
  { x: 5.2, y: 2.6, z: 0.6, r: 3.6 },
  { x: -5.0, y: 2.5, z: -0.4, r: 3.7 },
  { x: 8.8, y: 1.8, z: 0.2, r: 2.4 },
  { x: -8.6, y: 1.7, z: 0.5, r: 2.3 },
  { x: 1.8, y: 4.2, z: -2.2, r: 3.2 },
  { x: -2.2, y: 3.6, z: 2.4, r: 3.2 },
  { x: 2.6, y: 2.4, z: 3.0, r: 2.8 },
  { x: -3.0, y: 2.2, z: -3.0, r: 2.7 }
]

@component
export class DovePetClouds extends BaseScriptComponent {
  @input
  @hint("The egg row; one cloud stands under each of its eggs")
  picker: DovePetEggPicker

  @input
  @hint("Soft white lit material for the clouds (DovePet/Materials/MagritteCloud)")
  cloudMaterial: Material

  @input
  @hint("Cloud size; 1 = about 22 cm wide and 8 cm tall")
  cloudScale: number = 1

  @input
  @hint("How far (cm) the clouds rise and sink as they drift")
  driftCm: number = 0.4

  @input
  @hint("Drift speed (radians per second)")
  driftSpeed: number = 0.8

  private clouds: SceneObject[] = []
  private eggs: SceneObject[] = []
  private time = 0

  onAwake(): void {
    if (isNull(this.picker) || isNull(this.cloudMaterial)) {
      print("[DovePetClouds] Wire picker and cloudMaterial; no clouds for now.")
      return
    }
    this.eggs = [this.picker.grassEgg, this.picker.fireEgg, this.picker.waterEgg]
    for (let i = 0; i < this.eggs.length; i++) {
      this.clouds.push(this.buildCloud(i))
    }
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.onUpdate()
  }

  private onUpdate(): void {
    // Show the clouds only while the whole row stands (the user is picking an egg).
    let row = this.eggs.length > 0
    for (let i = 0; i < this.eggs.length; i++) {
      if (isNull(this.eggs[i]) || !this.eggs[i].enabled) row = false
    }
    this.time += getDeltaTime()
    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i]
      if (cloud.enabled !== row) cloud.enabled = row
      if (!row) continue
      // Under the egg's place in the row (the picker spaces the row by eggSpacingCm).
      const phase = this.time * this.driftSpeed + i * 2.1
      const t = cloud.getTransform()
      t.setLocalPosition(new vec3((i - 1) * this.picker.eggSpacingCm, this.driftCm * Math.sin(phase), 0))
      t.setLocalRotation(quat.angleAxis(0.05 * Math.sin(phase * 0.6), vec3.up()))
    }
  }

  /** One cloud: the puffs turned and mirrored per index, merged into one mesh with a flat base. */
  private buildCloud(index: number): SceneObject {
    const obj = global.scene.createSceneObject("Cloud_" + index)
    obj.setParent(this.getSceneObject())
    obj.getTransform().setLocalScale(vec3.one().uniformScale(this.cloudScale))

    // Only a small turn per cloud, so each stays wide along the row.
    const turn = quat.angleAxis((index - 1) * 0.35, vec3.up())
    const mirror = index % 2 === 1 ? -1 : 1
    const [unitVerts, unitIdx] = sphere(10, 16)
    const unitCount = unitVerts.length / 8

    const verts: number[] = []
    const idx: number[] = []
    for (let p = 0; p < PUFFS.length; p++) {
      const puff = PUFFS[p]
      const c = turn.multiplyVec3(new vec3(puff.x * mirror, puff.y, puff.z))
      const base = verts.length / 8
      for (let v = 0; v < unitCount; v++) {
        const o = v * 8
        const nx = unitVerts[o + 3]
        const ny = unitVerts[o + 4]
        const nz = unitVerts[o + 5]
        const x = c.x + nx * puff.r
        let y = c.y + ny * puff.r
        const z = c.z + nz * puff.r
        let n = new vec3(nx, ny, nz)
        if (y < 0) {
          // A calm flat base, as in Magritte's clouds.
          y = 0
          n = new vec3(0, -1, 0)
        }
        verts.push(x, y, z, n.x, n.y, n.z, unitVerts[o + 6], unitVerts[o + 7])
      }
      for (let k = 0; k < unitIdx.length; k++) {
        idx.push(base + unitIdx[k])
      }
    }

    const mb = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 }
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    mb.appendVerticesInterleaved(verts)
    mb.appendIndices(idx)
    mb.updateMesh()

    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mb.getMesh()
    rmv.mainMaterial = this.cloudMaterial
    return obj
  }
}
