// DovePetSceneContracts.ts
// Owns: stable SceneObject names, asset paths under Assets/DovePet/, element display
// names, default tint table, and the small shared value types every DovePet module uses.
// @inputs: none (plain TS module, no component).
// Must NOT: touch the scene, create objects, or import any component class.

/** The three egg elements. */
export type EggElement = "grass" | "fire" | "water"

/** Iteration order of the egg row (left -> right). */
export const EGG_ELEMENTS: EggElement[] = ["grass", "fire", "water"]

/** Human-readable names used in prompt text ("Your water dove has hatched!"). */
export const ELEMENT_DISPLAY_NAMES: { [key in EggElement]: string } = {
  grass: "grass",
  fire: "fire",
  water: "water"
}

/** Default dove tints (r, g, b, a in 0..1) - mirrored by DovePetHatchController's ColorWidget defaults. */
export const DEFAULT_TINTS: { [key in EggElement]: number[] } = {
  grass: [0.62, 0.9, 0.55, 1],
  fire: [1.0, 0.62, 0.42, 1],
  water: [0.55, 0.82, 1.0, 1]
}

/** Result of a successful surface placement (world space, cm). */
export interface PlacementResult {
  position: vec3
  rotation: quat
}

/** Stable SceneObject names under the HatchAndChick object. */
export const SCENE_NAMES = {
  root: "A_Dove", // prefab root (HatchAndChick in the integrated scene)
  eggPickerRoot: "EggPickerRoot",
  grassEggSlot: "GrassEggSlot",
  fireEggSlot: "FireEggSlot",
  waterEggSlot: "WaterEggSlot",
  babyDove: "BabyDove"
}

/** Asset paths (documentation only - scripts reference assets via @input, never by path). */
export const ASSET_PATHS = {
  grassEggMesh: "Assets/GeneratedMeshes/GrassEgg.glb",
  fireEggMesh: "Assets/GeneratedMeshes/FireEgg.glb",
  waterEggMesh: "Assets/GeneratedMeshes/WaterEgg.glb",
  babyDoveMesh: "Assets/GeneratedMeshes/BabyDove.glb",
  materialsDir: "Assets/DovePet/Materials/"
}
