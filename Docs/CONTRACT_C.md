# Area C contract: how the other areas connect to capture and courier

From area C (Marko), branch `bozxm-capture-and-courier`. Status: proposal. Please answer the open questions for your area at the bottom.

Area C covers the photo gesture, the photo card, the dove that steals the photo and flies off, the birds that come back wearing the photo, and the moment the user catches the photo (and later opens the memory).

## Where area C lives

| Path | What |
| --- | --- |
| `Assets/Capture/C_Capture.prefab` | Everything of area C. The test menu (`Assets/TestMenu/`) spawns it in slot 2. It is not placed in the scene itself. |
| `Assets/Capture/Scripts/CaptureBus.ts` | The shared events (below). Ask area C before changing a signature. On `integrated-scene` this became `Assets/Core/Scripts/GameBus.ts` (`GameBus`, same events). |
| `Assets/Capture/...` | Everything else of area C. Only area C edits it. |

## `CaptureBus`: the shared events

`CaptureBus` is a plain TypeScript module, not a component. Import it and add listeners. There are no scene lookups between areas, so hierarchy order and object names do not matter.

```ts
import { CaptureBus } from "../../Capture/Scripts/CaptureBus"

CaptureBus.onPhotoTaken.add((e) => { /* e.photoId, e.texture */ })
CaptureBus.memoryReady.invoke({ photoId: "..." })
```

### Events area C sends

| Event | Payload | Who listens |
| --- | --- | --- |
| `onPhotoTaken` | `photoId: string`, `texture: Texture`, `width`, `height` | D: start making the splat. E: prompts. |
| `onCourierDeparted` | `photoId` | E: prompt, wait music |
| `onCourierReturned` | `photoId`, `birdCount` (1-7 photo birds, set in the Inspector) | E: prompt "Catch the photo" |
| `onPhotoCaught` | `photoId`, `handPosition: vec3` | E |
| `onMemoryOpened` | `photoId`, `worldPosition: vec3`, `worldRotation: quat` | D: show the splat here |
| `onCourierCancelled` | `photoId` | D and E: the loop ended early (area C was destroyed or restarted while the photo was away). Stop waiting for this photo. |
| `onSfx` | `name: string`, `position: vec3` | E: may play its own sound. Until then area C plays placeholders (see below). |
| `placeRequested` | `place: string` (matched by `PlaceStories.openPlaceByName`, e.g. "Greenwich"), `position?: vec3` (where the picture card opened) | D: `PlaceStories` opens that place and tells its story 5 s later. Sent when the wearer takes the picture from the sky dove's beak (storyboard 14). The order is `PlaceCourier → Place Order` in the Inspector (Greenwich, La Fleur, Magritte Museum, Pigeon Soldier). On `integrated-scene` it is on `GameBus`; C's `PlaceSpot` moves the Places object's MemoryGrab to `position`. |

Sound names sent today: `shutter`, `card_appear`, `card_to_hand`, `dove_arrive`, `dove_steal`, `dove_depart`, `flock_return`, `card_drop`, `card_catch`, `memory_open`.

**Placeholder sounds:** the `CaptureSounds` component on `C_Capture` plays a sound for each name above (files in `Assets/Capture/Audio/`). When E plays these sounds itself, untick **Play Sounds** on `CaptureSounds` so nothing plays twice.

### Capture options (Inspector, on `C_Capture`)

| Option | Choices (default first) |
|---|---|
| CaptureFlow → Photo Check | **Keep / Retake** buttons after the shot, or No check |
| CaptureFlow → Countdown Seconds | **3** ("Hands down! Photo in 3..2..1", so hands leave the picture); 0 = off. During it, glowing corner brackets (Viewfinder) show the square the photo will contain |
| CaptureFlow → Card On Birds | **Birds carry the card**, or Card appears on poke (pops out of the touched bird) |
| CaptureFlow → Catch At | **In front**, Left hand, Right hand (rests on the palm and follows it) |
| MagritteFlock → Bird Look | **Photo on the wings**, or Plain white doves |
| CaptureFlow → Return Mode | **Fixed delay**, or When memory is ready (below) |
| CaptureFlow → Reveal Mode | **Magic particles** (pinch the caught photo, carry the glowing particles, let go), Pull it big, or Stay in hand |
| CaptureFlow → Landing (particles) | **Floor where you drop** (rain down onto the floor, `floorBelowHead` 150 cm), or In your hand (swirl follows the palm) |

### Magic particles: where the splat goes (for D)

When the particles land, C sends `onMemoryOpened` with `worldPosition` (the landing spot), `worldRotation` (upright, facing the user), `landing` ("floor" or "hand") and `anchor`: a SceneObject that C keeps at the spot. In hand mode C moves the anchor with the palm, so **parent the splat under `anchor`** and it follows the hand. Show the splat when you have both this and `memoryReady` (in "When memory is ready" mode, `memoryReady.memory` is the finished memory).

### Return mode: fixed delay or "when memory is ready"

`CaptureFlow` → **Return Mode** in the Inspector:
- **Fixed delay** (default): the birds come back `returnDelay` seconds after the dove is out of sight.
- **When memory is ready**: when the dove leaves, C sends the photo to D's memory server with `MemoryClient.makeMemory(photo, fovDeg)` (the photo's own field of view, narrowed to the crop). C sends `memoryStarted`, then `memoryReady` with `memory` = the `MemoryResult` (asset, bounds, splats, seconds), or `memoryFailed`. The birds come back once it is ready or failed (never before `returnDelay`), and at the latest after `maxMemoryWait` (90 s). While waiting the hint shows the server status. Without `Assets/Local/memory-server.json` it fails at once and the birds come back on the normal delay.

**D:** in this mode, show `memory.asset` where `onMemoryOpened` says. You don't need to make the memory yourself.

### Dove colour from A (optional, one line)

When A's dove hatches, A can call `CaptureBus.setDoveTint(colour)` (a `vec4`, the same pale tint A gives the dove). Area C remembers it and paints its courier dove the same colour, so the dove that steals the photo looks like the one you hatched. Example for `DovePetHatchController.applyTint`:

```ts
import { CaptureBus } from "../../Capture/Scripts/CaptureBus"
// after the tint is applied:
CaptureBus.setDoveTint(this.tintFor(element))
```

Without it, the courier dove keeps its own colours.

### Events area C listens to

| Event | Sent by | Payload | What area C does |
| --- | --- | --- | --- |
| `memoryStarted` | D | `photoId` | Nothing visible, the story wait goes on |
| `memoryReady` | D | `photoId` | The birds come back with the photo |
| `memoryFailed` | D | `photoId`, `reason` | The birds come back. D shows the fallback memory. |
| `demoStart` | E | none | Takes a photo with the demo photo, faster fly-off, return after at most 2 s |
| `forceReturn` | E | none | The birds come back now. During the fly-off it takes effect as soon as the courier is out of sight. |
| `requestCapture` | E | none | Takes a photo as if the user made the gesture |

### The photo handed to D

A square `Texture`, at most 512 px. D turns it into JPEG with `Base64.encodeTextureAsync` when uploading. The first version of area C does not wait for D: the birds come back after a fixed delay.

### Borrowing the pet dove (B)

Area C does not own the pet dove. When B is ready, B registers a provider:

```ts
CaptureBus.setDoveProvider({
  borrow: () => doveSceneObject,      // B stops following, area C flies it
  release: (dove) => { /* B takes it back */ }
})
```

Until then, area C uses its own stand-in dove. The birds that come back with the photo are area C's own birds.

The provider is shared state, so both sides clean up: B calls `CaptureBus.setDoveProvider(null)` when its area is destroyed, and area C calls `release()` on a borrowed dove when its area is destroyed.

## Message for every teammate's agent

> Paste this into your agent's context.
>
> We are 5 areas (A dove, B behaviour, C capture, D memories, E onboarding) on one Lens Studio 5.25.2 SPECS project. To keep merges safe:
>
> 1. **One folder per area:** `Assets/Dove*` (A/B), `Assets/Capture/` (C), `Assets/Memories/` (D), `Assets/Onboarding/` (E). Edit only your own folder. Never edit another area's files. Ask the owner.
> 2. **One prefab per area, spawned by the test menu.** Follow `Assets/TestMenu/README.md`: everything under one root object saved as a prefab in your own folder, no inputs pointing outside the prefab (find the camera at runtime), no state in static variables or globals, and clean up in `OnDestroyEvent` (remove event listeners, destroy anything you created). Edit `Scene.scene` only to put your prefab in your slot of the menu. If `Scene.scene` conflicts in a rebase, take main's version and set your slot again in Lens Studio.
> 3. **Areas talk through events, not scene lookups.** Use `CaptureBus.ts` for anything about the photo, the courier and the memory. Do not find another area's objects by name.
> 4. **Use the installed kits before building your own:** Interaction Kit for hands, pinch, poke and grab. UI Kit for buttons and panels. The Lens Studio Asset Library for models, effects and packages. Install a new package only after you agree with the team, because packages change the project file.
> 5. **Do not hand-edit** `Ocean11.esproj`, `Cache/`, `Support/` or `Workspaces/`.
> 6. **Small commits** with the area in the message (`C: dove steals card`). Rebase on `origin/main` often. Push only your own branch.
> 7. **Every feature works in Preview without real hands** (a UI Kit button, or Interaction Kit's mouse in Preview), because raw hand gestures do not fire in the editor. Demo mode must play the whole loop on the spot.
> 8. **SPECS limits:** black is invisible, so everything is bright. 51° view, content 0.6 to 2.5 m in front. Under 50 draw calls in total, textures 512 px or smaller, no PBR or shadows.
> 9. **Verify before you say done:** run Preview, pick your area in the test menu, check "Restart current" and "All together", capture a screenshot, read the logs and list what changed. Write down anything that can only be tested on the device.
> 10. **Save the project before committing.** Lens Studio keeps material and scene changes in memory until you save; an unsaved material is committed empty. Don't commit the local test helpers (`Packages/AiPreviewAgent*`, an "AiPreviewAgent Handler" object in the scene).

## Open questions

- **B:** which dove object and which script will be the dove provider? Is `borrow`/`release` enough?
- **D:** is a `Texture` handover fine? Will you send `memoryStarted`, `memoryReady` and `memoryFailed` through `CaptureBus`?
- **E:** is `onSfx` with names enough for sound? Will demo mode send `demoStart`, `requestCapture` and `forceReturn`?
- **All:** is the A/B folder `Assets/DovePet/` or `Assets/Dove/`?

## Splat drop (M6, built by C)

When the magic particles land, C grows the memory splat there itself (`MemorySplatDrop` on `C_Capture`):
- Needs a real memory: `CaptureBus.memoryReady {photoId, memory: MemoryResult}` (from `MemoryClient.makeMemory`). Without one the particles stay off and the photo opens big instead.
- Floor: stands on the landing spot, longest side `Floor Size Cm` (80). One hand moves it, two hands scale it. Hand: `Hand Size Cm` (20), rides on the palm.
- A new photo removes the old memory.
- Use Return Mode = "When memory is ready" for the real flow, so the memory exists when the birds come back.
- `CaptureFlow → Test Memory`: optional stand-in splat for Preview testing only (e.g. `Memories/Splats/test_cherry_50k.ply`). Keep it empty in builds.
- D's own memory display (test button) stays separate; it does not react to our photos.

## Palette flow (M7, default; `CaptureFlow → Flow` = Palette, Classic keeps the M1–M6 flow)

- After a photo: **Keep / Cancel / Retry**. Cancel sends `onCourierCancelled`.
- Keep: the dove takes the photo and the user can take the next one at once (max 5 away, `MemoryCourier → Max Away`).
- Each photo's memory is made while it is away (`memoryStarted` / `memoryReady` / `memoryFailed` per `photoId`, several can run at once).
- When its memory is ready (or failed, or after `Max Memory Wait`), **one 3D photo bird** comes back (`onCourierReturned` per photo). Shape: adult dove (simplified copy in `Capture/Models`), photo projected across it.
- Poke the bird: its photo flies to the **left-hand palette** (`onPhotoCaught`). Open palm facing you shows the photos; a fist hides them.
- Pinch a palette photo: particles; let go: the splat grows there (`onMemoryOpened` with `anchor`). Up to 3 splats (`MemorySplatDrop → Max Splats`), the photo stays in the palette, a second drop moves that splat.
- **Photos include our AR world** (dove, crack, birds, splats ...) but not C's UI (`ARSnapshot`, on `C_Capture`). Other areas' floating UI (e.g. the test menu) does appear: if you have UI that should stay out of photos, tell C.
- **For A (Casyi):** the dove hops onto a palm-up hand within 30 cm; the palette opens on an open left palm facing the eyes. Near the dove both can trigger. To check on device.
