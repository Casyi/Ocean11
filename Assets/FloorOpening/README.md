# Floor opening

A hole broken through the floor, after Magritte: a jagged opening in the concrete with the sky underneath. It was
built in a separate project (PigeonFloor), with a pane of glass over the hole, pigeons under it and a bread stand.
In the integrated scene it is the `FloorOpening` object at the hatch spot (see "In the integrated scene" below).

For Ocean11 that object is an **open hole** (Justin, 10 Dec). The floor breaks and falls into the sky, and the hole
has no glass, no stand, no pigeons and no rubble, so the egg and the cloud of the storyboard can come out of it.
`FloorOpening.prefab` still has PigeonFloor's set-up: **Glass** and **Food Stand** on, **Pigeon Count** 7 and the
rubble, with no `FloorBreakReveal`. The pictures below show that set-up.

![The opening, empty](../../Docs/FloorOpening/idle.jpg)
![Pigeons feeding under the glass](../../Docs/FloorOpening/feeding.jpg)

## The open hole on the glasses

The display only adds light, so whatever is drawn flat on the real floor reads as a glowing sticker. With **Glass**
off:

- The chipped lip round the rim and the light bands along the cracks are not built. The real floor runs right up to
  the broken edge.
- The broken edge is a warm concrete face with a lighter top line.
- The cracks are thin blue lines of sky light.
- The sky is a deeper blue with less white haze, and its clouds drift three times faster than before.

## What it does

- The hole, its broken rim, the cracks and the glass are generated at runtime from a seeded outline. Change
  **Shape Seed** for a different outline and **Opening Size** for its width (cm).
- With **Auto Place** on, the opening places itself on the floor 2.5 m in front of the wearer at start. It looks for
  the real floor and falls back to **Eye Height** when it cannot find one.
- With **Start Closed** on (as on the integrated scene's object), the floor stays whole until `FloorBreakReveal`
  breaks it; see below.
- PigeonFloor's set-up only (glass, stand, pigeons): the hole starts empty. When the wearer walks up and looks down
  into it, a pigeon rises from the sky below and lands under the glass. A stand beside the hole holds bread. Pinch at
  the dish to take a piece, then drop or toss it. Each piece that lands on the glass brings more pigeons to eat. In
  the Preview: click the stand, then click the glass.

## How to use it

Drag `FloorOpening.prefab` into the scene, or add it as an area prefab in the test menu. All inputs are already wired.
To try the break on its own:

1. Add `FloorBreakReveal` to an instance, with **Controller** set to its `FloorWindowController`, **Break Material**
   `Behaviour/Materials/FloorBreak.mat` and **Glow Material** `Behaviour/Materials/FootprintGlow.mat`.
2. Turn the controller's **Start Closed** on.
3. Set **Test Open After** to 3.

In the integrated scene it is already wired. In the Preview, walk the camera to within 130 cm of area B's crack.
To build it by hand instead, make an object with two empty children (for the pigeons and the crumbs), add
`FloorWindowController`, and fill its inputs from the folders below.

**Food Stand** off builds no stand at all. **Glass** off builds no pane, no pane edges, no mirrored ceiling lights,
no lip and no crack bands, and switches off the authored glass sheens.

## Checked in Ocean11 (10 Dec)

- The prefab imports, and Lens Studio has written its `.meta`.
- The camera is found at runtime, and the script compiles and runs in the Preview.
- The sky's texture reference pointed at nothing. `FW_Sky` now uses the Magritte cloudscape from
  `DovePet/Bird Export.lspkg`.
- Not checked: **Pigeon Scale** (0.14) with Ocean11's `Pigeon_v2`, since the open hole has no pigeons.

## The floor breaking open (FloorBreakReveal)

`FloorBreakReveal.ts` sits next to the controller, whose **Start Closed** is on. The floor stays whole until it
breaks. With **Hint** on, which is the default, it goes like this (the integrated scene skips step 1 and lets area B's
crack be the hint):

1. **Hint.** Once the window has found the floor, one thin crack of light runs across the spot (1.2 s) and breathes.
2. **Break.** When the wearer's head comes within **Open Distance** (150 cm, along the floor) of the middle of the
   hole, the break waits up to 1 s for a steady look at the floor. Every fracture line then lights up in 0.3 s.
3. **Fall.** The floor jolts and its 17 pieces drop into the sky. The middle drops first, at 0.4 s; then the ring
   round it, at 0.5–0.7 s. The pieces at the edge tip over the rim (0.65–0.95 s), then tear off. They are gone by
   2.5 s, and the hole, sky and clouds are left.

![The pieces falling into the sky (Preview, at 0.55 s)](../../Docs/FloorOpening/break-falling.jpg)
![The open hole after the break (Preview)](../../Docs/FloorOpening/break-revealed.jpg)

In the Preview, the simulated room shows through as the real world would. The hole sits over the room's coffee table
there, so the pieces carry the table's picture.

How it works:

- **Pieces fitted to the hole.** The pieces are cut at load time from the hole's own outline: a core, a middle ring
  and an outer ring that follows the broken rim exactly. Shape Seed and Opening Size still work.
- **The real floor on the pieces.** At the break, one camera frame (`CameraModule`) is frozen. Each top corner of each
  piece is projected into it with the camera's own calibration (`DeviceCamera.project`). Each piece then carries the
  patch of real floor it was cut from as it tumbles away. A piece stays dark while it is still in place, because on
  the glasses a copy of the floor over the real floor would only glow. Its picture shows as it moves away.
- **Vertex animation texture.** The fall is worked out once, then played by area B's
  `Behaviour/Materials/FloorBreak.mat`. The pieces are a mesh of loose triangles, with a texture holding each
  vertex's position for every frame. Nothing is simulated while it plays.

From Max van Leeuwen's talk "Make Stuff Move" (UnitedXR Europe 2026, 19:40–21:00), and what is our own:

| Copied from him | Our own |
| --- | --- |
| The vertex animation texture technique | Falling into the sky below (his pieces are pushed up by a chest and settle round the hole) |
| The fast break: about 0.3 s from crack to pieces moving | The hint crack, the hinge over the rim, and the wait for a steady look |
| Thick rigid slabs with the floor's picture on top and plain sides | How the picture is put on (he does not say how he does it): a frozen frame and the camera's own calibration |
| | Cutting the pieces at load time to fit any outline |

### In the integrated scene

The scene has its own `FloorOpening` object, driven by bozxm's `Core/Scripts/FloorOpeningOption` (Use Floor Opening on).
Its `FloorBreakReveal` has **Hint** off, and its window has Start Closed on, a 12-piece break and an 80 cm opening.

1. **At start.** The option switches the opening on. It builds its hole and pieces, but nothing of it shows.
2. **Before the break.** Area B's crack lines at the hatch spot are the hint.
3. **When that crack opens** (`GameBus.floorOpened`), the option:
   - moves the opening there and turns it to the wearer;
   - hides the old crack's meshes in the same frame;
   - calls `breakNow()`.

The floor breaks there and its pieces fall into the sky. The egg and dove come up through the open hole. In the
Preview, the cracks lit up about 0.1–0.7 s after the old crack opened, and the pieces fell 0.3 s later.

Building the opening only when the floor opened left the spot empty for about 4 s in the Preview. That is why it is
built at start.

Inputs: **Hint** (on: a crack of light first, and the break comes when the wearer walks up; off: hidden until
`breakNow()`), **Open Distance**, **Test Open After** (Preview: break by itself after so many seconds), **Test Hold At**
(Preview: freeze the fall for screenshots), **Picture Gain** (brightness of the floor picture), **Piece Count**,
**Seed**, and optional **Crack Sound** and **Break Sound**. Other scripts can call `breakNow()`, `isOpen()` and
`onOpened(cb)`.

### Still to check on the glasses

- **Picture alignment and brightness.** Check whether the picture on the pieces lines up with the real floor and is
  bright enough (**Picture Gain**). In the Preview it can only be seen against the simulated room.
- **Camera.** The camera is Right_Color on the device and Default_Color in the editor. Check that the device asks
  for camera permission and that the LED shows.
- **Stutter.** The pieces are built in one frame when the hint appears, so expect a short stutter.
- **Height.** The break waits for the window to finish looking for the real floor. If no floor is found, the hole
  sits at the 150 cm **Eye Height** fallback.
- **Realism.**
  - The edge face is lit evenly, with no blue from the sky below.
  - In the Preview, small pale slivers show at the crack mouths, and a bright line crosses the near rim for a moment
    during the break. Check both on the glasses.
- **Two holes.** Area B's `FloorCrack` (with the dove area) also opens a hole at the hatch spot. With every area
  running, both holes open about 50 cm apart. The team should pick one.

## Contents

| Path | What it is |
| --- | --- |
| `FloorOpening.prefab` | The opening, ready to drop in. |
| `FloorWindowController.ts` | The whole feature: outline, meshes, cracks, glass, sky, pigeons, food, sound. |
| `FloorBreakReveal.ts` | The floor cracking and falling away into the sky before the hole shows. |
| `Materials/` | Concrete, broken faces, cracks, glass, sky, crumb, and the depth-only floor occluder. |
| `Shaders/` | `unlit` and `occluder` graphs used by those materials. |
| `Meshes/` | Plane, box and sphere primitives, the food stand and the concrete rubble. |
| `Textures/floor-concrete.jpg` | Floor photo used for the concrete. |
| `Audio/` | Sky ambience, coos, wing flaps, pecks, crumb and pickup sounds. |
| `Fonts/` | Script font for the card on the food stand. |

Needs Interaction Kit, which Ocean11 already has.
