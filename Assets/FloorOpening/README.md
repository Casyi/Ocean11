# Floor opening

A hole broken through the floor, after Magritte: a jagged opening in the concrete, covered by a pane of glass, with
the sky underneath. It was built in a separate project (PigeonFloor) and is parked here for anyone who wants to use it.
Nothing in the Ocean11 scene uses it yet.

![The opening, empty](../../Docs/FloorOpening/idle.jpg)
![Pigeons feeding under the glass](../../Docs/FloorOpening/feeding.jpg)

## What it does

- The hole, its broken rim, the cracks and the glass are generated at runtime from a seeded outline. Change
  **Shape Seed** for a different outline and **Opening Size** for its width (cm).
- With **Auto Place** on, the opening places itself on the floor 2.5 m in front of the wearer at start. It looks for
  the real floor and falls back to **Eye Height** when it cannot find one.
- The hole starts empty. When the wearer walks up and looks down into it, a pigeon rises from the sky below and lands
  under the glass.
- A stand beside the hole holds bread. Pinch at the dish to take a piece, then drop or toss it. Each piece that lands
  on the glass brings more pigeons to eat. In the Preview: click the stand, then click the glass.

## How to use it

Drag `FloorOpening.prefab` into the scene, or add it as an area prefab in the test menu. All inputs are already wired.
To build it by hand instead, make an object with two empty children (for the pigeons and the crumbs), add
`FloorWindowController`, and fill its inputs from the folders below.

To use only the opening, without birds or food, set **Pigeon Count** to 0 and clear **Stand Prefab**; a plain box
stand is still built, so remove `buildStand()` from `onStart` if you want none at all.

## Not yet checked in Ocean11

This was copied over without opening Ocean11 in Lens Studio, so these three points still need a look:

- **The prefab was written by hand** from the PigeonFloor scene. It has no `.meta`; Lens Studio writes one on first
  open. If the prefab does not import, build the object by hand as described above.
- **The pigeon** now points at Ocean11's own `Assets/DovePet/Bird Export.lspkg/Pigeon_v2.prefab`, to avoid a second
  copy of that package. It has the same four animation clips and the same growth script, but it is a different
  version of the bird, so **Pigeon Scale** (0.14) may need a new value.
- **The camera** is found at runtime when the Camera input is empty (a prefab cannot point at the scene camera). This
  is the only change to the script, and it has not been compiled here.

## Contents

| Path | What it is |
| --- | --- |
| `FloorOpening.prefab` | The opening, ready to drop in. |
| `FloorWindowController.ts` | The whole feature: outline, meshes, cracks, glass, sky, pigeons, food, sound. |
| `Materials/` | Concrete, broken faces, cracks, glass, sky, crumb, and the depth-only floor occluder. |
| `Shaders/` | `unlit` and `occluder` graphs used by those materials. |
| `Meshes/` | Plane, box and sphere primitives, the food stand and the concrete rubble. |
| `Textures/floor-concrete.jpg` | Floor photo used for the concrete. |
| `Audio/` | Sky ambience, coos, wing flaps, pecks, crumb and pickup sounds. |
| `Fonts/` | Script font for the card on the food stand. |

Needs Interaction Kit, which Ocean11 already has.
