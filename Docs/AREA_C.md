# Area C plan: capture and courier (internal)

Owner: Marko. Branch: `bozxm-capture-and-courier`. The contract with the other areas is in `Docs/CONTRACT_C.md`.

## The loop, as the user sees it

1. The user makes the photo gesture. Shutter sound and flash.
2. A bright framed photo card appears about 50 cm in front, then glides into the user's hand. This makes the user look at the hand.
3. A dove flies in and steals the card: from the hand, or in the air before it reaches the hand (an option).
4. The dove flies forward and away, slowly, with a light trail, and shrinks into the distance. It stays in the 51° view.
5. The wait. First version: a fixed delay. Later: until D says the memory is ready (or failed, then the fallback memory).
6. New birds come back, their bodies textured with the photo (Magritte cut-out). One carries the card, which shines.
7. The user pokes or pinches that bird. The card drops, the user catches it and holds it like a real photo.
8. The memory comes out of the photo (the reveal mode is chosen later).

## Build rules

- **Kits first.** Interaction Kit for pinch, poke, grab and hand positions (`Interactable`, `HandInputData`). UI Kit for buttons and panels. The Asset Library for models, effects and sounds. Write our own code only for what the kits do not cover (flight paths, the trail, the photo material).
- **Stand-ins:** the card is a scaled box with the photo on its face. The dove is `BabyDove.glb` or a sphere until A's model arrives. Swapping it is one Inspector field.
- **Everything works in Preview:** a UI Kit button takes the photo, and Interaction Kit's mouse in Preview pokes the bird.

## Options, chosen in the Inspector of `Capture.prefab`

| Option | Values |
| --- | --- |
| Photo gesture | `TwoHandFrame`, `PinchHold`, `PalmTap`, `Button` (always works) |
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
| M0 | Thu 15:00 | Contract sent, `CaptureBus.ts`, the prefab placed in the scene | Teammates have the contract |
| M1 | Thu 17:30 | **Safe loop:** a UI Kit button, demo photo on the box card, card to hand, a stand-in dove steals it, flies off with a trail, fixed delay, one bird comes back, poke, the card drops, catch it | The full loop plays in Preview with no camera |
| M2 | Thu 20:00 | **Real capture and gestures:** still capture on the device, frame freeze in the editor, the four gestures, the crop options | The real photo appears on the card |
| M3 | Thu 23:00 | **Magritte birds:** a photo-projected bird material (no UV work, bright for the display), 1 to 7 birds around the user, shine on the card, all sounds | It looks good in Preview. **Done Thu 15:20:** doves cut out of the photo (silhouette mask, one draw call for the flock), poke any bird to drop the photo; sounds are E's via `onSfx` |
| M4 | Fri 10:00 | **Integration:** B's dove, D's events replacing the fixed delay, the memory reveal modes, E's demo mode | It works merged with main. **Thu 16:00:** reveal modes (pull it big / stay), placeholder sounds (`CaptureSounds`, switch off when E plays them), courier dove takes A's hatch colour via `CaptureBus.setDoveTint`. Open: D's memory (Justin's `MemoryClient.makeMemory`) to replace the fixed delay; E's demo mode. |
| M5 | Fri 11:00 | Device test, punch list fixed, performance checked | Tested on SPECS |

## Budgets on SPECS

- Draw calls: area C at most 10 (the whole Lens aims for under 50). Every bird shares one photo material. A different look per bird comes from shader parameters, not from copied textures.
- Textures: photo at most 512 px square.
- Colours: everything bright. Black does not show. The photo material lifts dark tones and adds a bright rim.
- Movement: content stays 0.6 m to 2.5 m away and in front of the user (51° view).

## Workshop notes applied

- Storyboard: the 8 beats above.
- Check-and-report loop after each milestone: Preview, screenshot, logs, report.
- Punch list after the device test: voice notes turned into a fix list for M5.
- Performance: draw calls, frame rate and heat checked on the device.
