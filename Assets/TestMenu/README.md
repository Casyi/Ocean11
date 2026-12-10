# Test menu

One pair of glasses, five areas. The test menu lets whoever wears the glasses run one area on its own, from a clean start, without the other areas in the way. **All together** runs every area at once: that is where the merged experience gets tested.

## How it works

- The `TestMenu` object in the scene holds the `TestAreaMenu` script and three children: `MenuPanel`, `MenuButton` and `ActiveArea`.
- Each area is **one prefab**. Picking an area destroys whatever runs and spawns a fresh copy of that prefab under `ActiveArea`. **Restart current** does the same for the area that runs now.
- The copy is lined up with where the wearer stands and looks. Author your prefab for a wearer at the origin, eyes at y = 0, looking down -Z.
- After a pick, the menu folds into a small **Test menu** button low on the left of the view. Pinch it to open the menu again.
- **Hide At Runtime** switches objects off while the Lens runs, without changing the scene file. It is empty now; use it for anything at the scene root that should not run during tests.

| Slot in Area Prefabs | Area | Owner |
| --- | --- | --- |
| 0 | A Dove | |
| 1 | B Behaviour | |
| 2 | C Capture | |
| 3 | D Memories | Justin (`Assets/Memories/Memories.prefab`) |
| 4 | E Onboarding | |
| 5 | D Spatial Image (comparison) | Justin (`Assets/Memories/SpatialImage/SpatialMemory.prefab`) |

## For the judges

Switch **Test Mode** off on the `TestAreaMenu` component. The menu disappears and all areas start together. To start only one area, set **Start Area** to its slot number.

## Rules for an area prefab

- Everything of your area sits under one root object, saved as a prefab in your own folder.
- A prefab cannot point at scene objects outside itself. Find the camera at runtime, for example by looking for the root object with a Camera component, or with Interaction Kit's `WorldCameraFinderProvider`.
- Keep no state outside the prefab (no static variables or globals), so destroying and re-spawning gives a clean start.
- Don't reference another area's objects directly. When areas need to talk (C hands the photo to D, for example), agree the hand-over first.

## Prompt for your Claude

Paste this into Claude Code in your copy of Ocean11, with Lens Studio open on the project. Fill in the three lines in angle brackets first.

```text
I work on the Ocean11 SPECS Lens in Lens Studio 5.25.2. My area is <letter and name, for example "A Dove">, slot <0 to 4> in the test menu. My objects and folders are <for example: DovePetRoot in the scene, Assets/DovePet/>.

The team tests every area through the test menu. Read Assets/TestMenu/README.md and Assets/TestMenu/TestAreaMenu.ts first. Then fit my area into it:

1. Put everything of my area under one root object named "<letter>_<name>" (for example "A_Dove") and save it as a prefab in my own folder. It is authored for a wearer at the origin, eyes at y = 0, looking down -Z.
2. Make it work as a prefab: no inputs pointing at scene objects outside the prefab (find the camera at runtime instead), and no state in static variables or globals, so destroying and re-spawning gives a clean start.
3. Remove my area's old objects from the scene root, so it only runs when the menu spawns it.
4. On the TestMenu object's TestAreaMenu component, put my prefab in my slot of Area Prefabs. Change nothing else on TestMenu, and don't touch other areas' objects or folders.
5. Recompile and run the Preview. Pick my area in the menu (the button named "Button" under "Area_<slot>"), check it starts with no errors, check that "Restart current" gives a clean start, and check that "All together" still starts with no errors. Show me a capture.
6. Commit only my folder, my prefab and the scene change, on my own branch. Don't push to main.
```
