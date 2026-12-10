# Area C: Capture and courier

Owner: Marko. Branch: `bozxm-capture-and-courier`. Status: proposal, open for comments from B, D and E.

Area C covers the photo gesture, the photo card, the dove that steals the photo and flies off, the birds that come back wearing the photo, and the moment the user gets the photo (and later the memory) back.

## The loop, as the user sees it

1. The user makes the photo gesture. Shutter sound and flash.
2. A bright framed photo card appears about 50 cm in front, then glides into the user's hand. This makes the user look at the hand.
3. A dove flies in and steals the card: from the hand, or in the air before it reaches the hand (an option).
4. The dove flies forward and away, slowly, with a light trail, and shrinks into the distance. It stays in the 51° view.
5. The wait. First version: a fixed delay. Later: until D says the memory is ready (or failed, then the fallback memory).
6. New birds come back, their bodies textured with the photo (Magritte cut-out). One carries the card, which shines.
7. The user pokes or pinches that bird. The card drops, the user catches it and holds it like a real photo.
8. The memory comes out of the photo (mode to be chosen, see "Memory reveal modes").

## Where things live

| Path | What | Who edits it |
| --- | --- | --- |
| `Assets/Capture/Capture.prefab` | The Capture root. The scene holds one instance of it at the root. | Area C only |
| `Assets/Capture/Scripts/` | Area C scripts | Area C only |
| `Assets/Capture/Scripts/CaptureBus.ts` | The shared events between areas (below) | Area C. Ask before changing a signature. |
| `Assets/Capture/Models/`, `Materials/`, `Textures/`, `Audio/` | Card, stand-in dove, photo material, demo photo, sounds | Area C only |
| `Docs/AREA_C.md` | This file | Area C |

Nothing else in the scene belongs to area C.

## The contract: `CaptureBus`

`CaptureBus` is a plain TypeScript module, not a component. Any script imports it and adds listeners. There are no scene lookups between areas, so hierarchy order and object names do not matter.

```ts
import { CaptureBus } from "../../Capture/Scripts/CaptureBus"
CaptureBus.onPhotoTaken.add((e) => { /* e.photoId, e.texture */ })
```

### Events area C sends

| Event | Payload | Who listens |
| --- | --- | --- |
| `onPhotoTaken` | `photoId: string`, `texture: Texture`, `width`, `height` | D: start making the splat. E: prompts. |
| `onCourierDeparted` | `photoId` | E: "Where is it going?" prompt, wait music |
| `onCourierReturned` | `photoId`, `birdCount` | E: prompt "Catch the photo" |
| `onPhotoCaught` | `photoId`, `handPosition: vec3` | E |
| `onMemoryOpened` | `photoId`, `worldPosition: vec3`, `worldRotation: quat` | D: show the splat here |
| `onSfx` | `name: string`, `position: vec3` | E: plays the sound. If nobody listens, C plays its own sound. |

Sound names: `shutter`, `card_appear`, `card_to_hand`, `dove_arrive`, `dove_steal`, `dove_flap`, `dove_depart`, `flock_return`, `card_shine`, `card_drop`, `card_catch`, `memory_open`.

### Events area C listens to

| Event | Sent by | Payload | What C does |
| --- | --- | --- | --- |
| `memoryStarted` | D | `photoId` | Nothing yet (the story wait goes on) |
| `memoryReady` | D | `photoId` | The birds come back with the photo |
| `memoryFailed` | D | `photoId`, `reason` | The birds come back. D shows the fallback memory. |
| `demoStart` | E | none | Uses the prepared demo photo, short delays |
| `forceReturn` | E | none | The birds come back now (demo, judging table) |

D sends these with `CaptureBus.memoryReady.invoke({ photoId })` and so on.

The handover to D is a `Texture`. D turns it into JPEG with `Base64.encodeTextureAsync` when uploading. The photo is square: a centre crop, or the area the user framed with the two-hand gesture.

### Borrowing the dove (with B)

Area C does not own the pet dove. When C needs it, it calls:

```ts
CaptureBus.doveProvider.borrow(): SceneObject | null   // B stops following, C flies it
CaptureBus.doveProvider.release(dove: SceneObject)      // C hands it back to B
```

Until B registers a provider (`CaptureBus.setDoveProvider(...)`), C uses its own stand-in dove (`BabyDove.glb`, or a sphere). The birds that come back with the photo are C's own birds, not the pet.

## Options, chosen in the Inspector of `Capture.prefab`

| Option | Values |
| --- | --- |
| Photo gesture | `TwoHandFrame`, `PinchHold`, `PalmTap`, `Button` (always works), plus an editor key or tap in Preview |
| Crop | `CenterSquare`, `FramedArea` (only with `TwoHandFrame`), `Full` |
| Steal from | `Hand` (the card reaches the hand first), `Air` (the dove grabs it on the way) |
| Return trigger | `FixedDelay` (seconds), `MemoryReady` (D's event), both, with a timeout |
| Return birds | 1 to 7 |
| Drop trigger | `Poke`, `Pinch`, `Either` |
| Memory reveal | `RiseFromPhoto`, `PhotoGrows`, `None` (first version) |
| Demo mode | On or off, a prepared photo texture, short delays |

## Milestones

Each milestone ends with a demo that works on its own. If time runs out, we ship the last finished one.

| # | Ready by | Milestone | Done when |
| --- | --- | --- | --- |
| M0 | Thu 15:00 | This contract, `CaptureBus.ts`, the prefab placed in the scene | Teammates have it |
| M1 | Thu 17:30 | **Safe loop:** Button or editor key, demo photo on the card, card to hand, a stand-in dove steals it, flies off with a trail, fixed delay, one bird comes back, poke, the card drops, catch it | The full loop plays in Preview with no camera |
| M2 | Thu 20:00 | **Real capture and gestures:** still capture on the device, frame freeze in the editor, the four gestures, the crop options | The real photo appears on the card |
| M3 | Thu 23:00 | **Magritte birds:** a photo-projected bird material (no UV work needed, bright for the display), 1 to 7 birds wandering around the user, shine on the card, all sounds | It looks good in Preview |
| M4 | Fri 10:00 | **Integration:** B's dove, D's events replacing the fixed delay, the memory reveal modes, E's demo mode | It works merged with main |
| M5 | Fri 11:00 | Device test, punch list fixed, performance checked | Tested on SPECS |

## Budgets on SPECS

- Draw calls: area C at most 10 (the whole Lens aims for under 50). Every bird shares one photo material. A different look per bird comes from shader parameters, not from copied textures.
- Textures: photo at most 512 px square.
- Colours: everything bright. Black does not show. The photo material lifts dark tones and adds a bright rim.
- Movement: content stays 0.6 m to 2.5 m away and in front of the user (51° view).

## Message for every teammate's agent

> Paste this into your agent's context.
>
> We are 5 areas (A dove, B behaviour, C capture, D memories, E onboarding) on one Lens Studio 5.25.2 SPECS project. To keep merges safe:
>
> 1. **One folder per area:** `Assets/Dove*` (A/B), `Assets/Capture/` (C), `Assets/Memories/` (D), `Assets/Onboarding/` (E). Edit only your own folder. Never edit another area's files. Ask the owner.
> 2. **One prefab per area, one instance at the scene root.** Build everything inside your prefab. Edit `Scene.scene` only to add or remove your one prefab instance. If `Scene.scene` conflicts in a rebase, take main's version and add your prefab instance again in Lens Studio.
> 3. **Areas talk through events, not scene lookups.** Use the shared bus modules (`CaptureBus.ts` for anything about the photo, the courier and the memory). Do not find another area's objects by name.
> 4. **Do not hand-edit** `Ocean11.esproj`, `Cache/`, `Support/` or `Workspaces/`. Install packages only after you agree with the team, since packages change the project file.
> 5. **Small commits** with the area in the message (`C: dove steals card`). Rebase on `origin/main` often. Push only your own branch.
> 6. **Every feature works in Preview without hand tracking** (keyboard, tap or a button stand-in), because raw hand gestures do not fire in the editor. Demo mode must play the whole loop on the spot.
> 7. **SPECS limits:** black is invisible, so everything is bright. 51° view, content 0.6 to 2.5 m in front. Under 50 draw calls in total, textures 512 px or smaller, no PBR or shadows.
> 8. **Verify before you say done:** run Preview, capture a screenshot, read the logs and list what changed. Write down anything that is only testable on the device.

## Open questions

- B: which dove object and which script will be the provider? Is `borrow`/`release` enough?
- D: is a `Texture` handover fine? Will you send `memoryStarted`, `memoryReady` and `memoryFailed` through `CaptureBus`?
- E: is `onSfx` with names enough for sound? What does demo mode send: `demoStart` and `forceReturn`?
- All: is the folder name for A/B `Assets/DovePet/` or `Assets/Dove/`?
