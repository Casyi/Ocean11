// Pigeons.ts
// Shared: the one animated bird of the Lens (Casyi's Pigeon_v2: rig, Idle/Walk/Hop/Flap, PigeonGrowth
// 0 = chick .. 1 = adult). Every bird in the story is this pigeon: the chick, the adult dove that
// brings the egg out of the hole, the courier that takes the photo.
//
//   const p = Pigeons.dress(birdObject, { lengthCm: 30, growth: 1, clip: "Flap" })
//   p.play("Idle"); p.setGrowth(0.5)
//
// dress() puts a pigeon inside an existing bird object and hides that bird's own meshes, so the
// bird keeps its scripts, flight and transform; only its look changes. The pigeon faces the bird's
// +Z (PigeonService.yawDeg turns it if the model is authored another way).
// One PigeonService (on Core) holds the prefab.

export interface Pigeon {
  root: SceneObject
  /** Loops one clip: "Idle", "Walk", "Hop" or "Flap". */
  play(name: string): void
  /** 0 = chick, 1 = adult. */
  setGrowth(g: number): void
  /** Sky bird only: its body shows this picture instead of the sky (e.g. a photo it ate). */
  setPicture(tex: Texture): void
  /** The message scroll round its neck, on or off. */
  setScroll(on: boolean): void
}

import { Head } from "./Head"

let service: PigeonService | null = null

/** Beak-to-tail length (cm) of the adult pigeon under a holder of world scale 1. */
const ADULT_LENGTH_AT_UNIT = 155

/** Size of the sky picture behind a sky dove, relative to the prefab's. */
const SKY_PICTURE_SCALE = 0.5

function findBelow(obj: SceneObject, type: string): any {
  const own = obj.getComponent(type as any)
  if (own) return own
  const n = obj.getChildrenCount()
  for (let i = 0; i < n; i++) {
    const found = findBelow(obj.getChild(i), type)
    if (found) return found
  }
  return null
}

function hideMeshes(obj: SceneObject): void {
  const visuals = obj.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
  for (let i = 0; i < visuals.length; i++) visuals[i].enabled = false
  const n = obj.getChildrenCount()
  for (let i = 0; i < n; i++) hideMeshes(obj.getChild(i))
}

/** Finds the first object with this name below obj (inclusive). */
let scrollPrefab: ObjectPrefab | null = null
try {
  scrollPrefab = requireAsset("../../DovePet/NeckScroll/NeckScroll.fbx") as ObjectPrefab
} catch (e) {
  print("Pigeons: no neck scroll (" + e + ")")
}

/**
 * Hangs the message scroll (Casyi's Neck Scroll) round a pigeon's neck: it is modelled in the
 * pigeon's own space, so it goes under the pigeon at its origin, then onto the chest bone (it moves
 * with the animation). Call it right after the pigeon is made (still in its rest pose). Hidden.
 */
export function addNeckScroll(pigeonRoot: SceneObject): SceneObject | null {
  if (!scrollPrefab || !pigeonRoot) return null
  try {
    const s = scrollPrefab.instantiate(pigeonRoot)
    s.name = "NeckScroll"
    s.getTransform().setLocalPosition(vec3.zero())
    s.getTransform().setLocalRotation(quat.quatIdentity())
    s.getTransform().setLocalScale(vec3.one())
    const chest = findNamed(pigeonRoot, "chest")
    if (chest) s.setParentPreserveWorldTransform(chest)
    s.enabled = false
    return s
  } catch (e) {
    print("Pigeons: neck scroll failed (" + e + ")")
    return null
  }
}

function findNamed(obj: SceneObject, name: string): SceneObject | null {
  if (obj.name === name) return obj
  const n = obj.getChildrenCount()
  for (let i = 0; i < n; i++) {
    const found = findNamed(obj.getChild(i), name)
    if (found) return found
  }
  return null
}

/**
 * Magritte's sky bird (storyboard step 13: "its body is a cut-out of blue sky with clouds"):
 * the prefab's own sky picture ("Image", Casyi's MaskBehindModel + Image.mat with depth
 * GreaterEqual) sits just behind the bird facing the camera and only draws where the bird
 * covers it, after the bird. It shipped switched off and aimed at a camera of another scene.
 */
const SKY_BIRD_ORDER = -1000

function setOrder(obj: SceneObject, order: number): void {
  const vs = obj.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
  for (let i = 0; i < vs.length; i++) vs[i].setRenderOrder(order)
  for (let i = 0; i < obj.getChildrenCount(); i++) setOrder(obj.getChild(i), order)
}

function makeSky(inst: SceneObject): void {
  const img = findNamed(inst, "Image")
  const cam = Head.object()
  if (!img || !cam) {
    print("Pigeons: no sky picture in the pigeon prefab")
    return
  }
  const scripts = img.getComponents("Component.ScriptComponent") as any[]
  for (let i = 0; i < scripts.length; i++) {
    if (scripts[i] && scripts[i].depthOffset !== undefined) {
      scripts[i].camera = cam
      // The picture paints sky over anything in front of it: keep it just around the bird, so a
      // photo card hanging below stays a photo.
    }
  }
  const look = img.getComponent("Component.LookAtComponent") as LookAtComponent
  if (look) look.target = cam
  const image = img.getComponent("Component.Image") as Image
  // The bird draws first of everything, the sky picture right after it: when the picture's
  // GreaterEqual depth test runs, only the bird is in the depth buffer, so the sky lands on the
  // bird alone and never on a panel, card or trail drawn later.
  setOrder(inst, SKY_BIRD_ORDER)
  if (image) image.setRenderOrder(SKY_BIRD_ORDER + 1)
  // MaskBehindModel reads its size on first enable, so shrink before switching it on.
  const t = img.getTransform()
  t.setLocalScale(t.getLocalScale().uniformScale(SKY_PICTURE_SCALE))
  img.enabled = true
}

export const Pigeons = {
  available(): boolean {
    return service !== null && !isNull(service) && !isNull(service.pigeonPrefab)
  },

  /**
   * Gives `bird` the pigeon's look. lengthCm: beak-to-tail length of the adult in world cm.
   * Returns null (and leaves the bird as it was) when there is no pigeon prefab.
   */
  dress(bird: SceneObject, opts: { lengthCm?: number; growth?: number; clip?: string; name?: string; sky?: boolean } = {}): Pigeon | null {
    if (!Pigeons.available() || !bird) return null
    const svc = service!
    try {
      hideMeshes(bird)
      const holder = global.scene.createSceneObject(opts.name || "Pigeon")
      holder.setParent(bird)
      const ht = holder.getTransform()
      ht.setLocalPosition(vec3.zero())
      ht.setLocalRotation(quat.angleAxis(svc.yawDeg * MathUtils.DegToRad, vec3.up()))
      ht.setLocalScale(vec3.one())
      const inst = svc.pigeonPrefab.instantiate(holder)
      inst.getTransform().setLocalPosition(vec3.zero())
      inst.getTransform().setLocalRotation(quat.quatIdentity())

      const anim = findBelow(inst, "Component.AnimationPlayer") as AnimationPlayer
      let growth: any = null
      const scripts = inst.getComponents("Component.ScriptComponent") as any[]
      for (let i = 0; i < scripts.length; i++) {
        if (scripts[i] && typeof scripts[i].setGrowth === "function") growth = scripts[i]
      }

      // Size: the adult pigeon is ADULT_LENGTH_AT_UNIT cm long under a holder of world scale 1
      // (measured on the chick: holder 0.15 gives an 11.6 cm chick at half size). The skinned mesh's
      // own bounds are not usable for this.
      const length = opts.lengthCm !== undefined ? opts.lengthCm : svc.defaultLengthCm
      const birdScale = Math.max(1e-6, bird.getTransform().getWorldScale().x)
      ht.setLocalScale(vec3.one().uniformScale(length / (ADULT_LENGTH_AT_UNIT * birdScale)))

      if (opts.sky) makeSky(inst)
      const scroll = addNeckScroll(inst)

      let clipNow = ""
      const pigeon: Pigeon = {
        root: inst,
        play(name: string) {
          if (!anim || clipNow === name) return
          const clips = anim.clips
          let target = ""
          for (let i = 0; i < clips.length; i++) {
            const c = clips[i].name
            if (c === name || c.endsWith("|" + name) || c.endsWith("_" + name)) target = c
          }
          if (target === "") return
          for (let i = 0; i < clips.length; i++) {
            const c = clips[i].name
            if (c !== target) {
              anim.stopClip(c)
              anim.setClipEnabled(c, false)
            }
          }
          anim.setClipEnabled(target, true)
          anim.playClip(target)
          clipNow = name
        },
        setScroll(on: boolean) {
          if (scroll) scroll.enabled = on
        },
        setGrowth(g: number) {
          if (growth) growth.setGrowth(Math.max(0, Math.min(1, g)))
        },
        setPicture(tex: Texture) {
          const img = findNamed(inst, "Image")
          const image = img ? (img.getComponent("Component.Image") as Image) : null
          if (!image || !tex) return
          try {
            const m = image.mainMaterial.clone()
            m.mainPass.baseTex = tex
            image.mainMaterial = m
          } catch (e) {
            print("Pigeons: could not set the picture: " + e)
          }
        },
      }
      pigeon.setGrowth(opts.growth !== undefined ? opts.growth : 1)
      pigeon.play(opts.clip || "Idle")
      return pigeon
    } catch (e) {
      print("Pigeons: could not dress " + bird.name + ": " + e)
      return null
    }
  },
}

@component
export class PigeonService extends BaseScriptComponent {
  @input
  @hint("Casyi's animated pigeon (Bird Export.lspkg/Pigeon_v2)")
  pigeonPrefab: ObjectPrefab

  @input
  @hint("Turns every pigeon around the vertical axis (degrees) so its beak points along the bird's +Z")
  yawDeg: number = 0

  @input
  @hint("Adult length (cm) when a caller gives none")
  defaultLengthCm: number = 30

  onAwake(): void {
    service = this
  }

  onDestroy(): void {
    if (service === this) service = null
  }
}
