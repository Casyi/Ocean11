# Footsteps, anchors and follow (branch `dove-hatch-and-footsteps`)

Everything lives in `Assets/Dove/` on one scene object, `Footsteps`. Objects are built at run time, so the scene holds only that object. Hatching (DovePet) and the art experience are not built here; this gives them places to attach to. Units are cm.

## Scripts

**`FootstepTrail`** drops a footprint on the floor every 65 cm the head moves.
- `stepCount`, `onStep((position, stepCount) => ...)`, `getPrintPositions()`
- `peekOldestPrint()` / `eatOldestPrint()`: oldest uneaten print; eating hides it
- `getFloorY()`, `isFloorDetected()`: the one source of floor height

**`SpaceAnchors`** creates the named places, fixed in world space, from the head pose at start.
- `HatchAnchor`: 60 cm ahead at floor + 75 cm (cyan ring). `ArtArea`: about 250 cm ahead-left on the floor, radius 100 cm (pink ring). Offsets, radius and `showMarkers` are inputs.
- `getAnchor(name)`, `setAnchorPose(name, position, rotation)`, `isReady()`
- `onAreaEnter(name, cb)` / `onAreaExit(name, cb)`: the head crossing the radius

**`TrailFollower`** moves a target from `HatchAnchor` along the prints, oldest first, eating each one it reaches. With no prints left it waits.
- `eatenCount`, `onEat((position, eatenCount) => ...)`, `setTarget(object)`, `getTarget()`
- The target is a green 6 cm sphere until `setTarget` is given the real pet (origin at the feet, facing +Z). Growth is not implemented; hook it to `onEat`.

`DoveShared.ts` holds the placeholder meshes. It is not a component.

## Plugging in

```ts
const anchors = footsteps.getComponent(SpaceAnchors.getTypeName())
anchors.setAnchorPose("HatchAnchor", tablePosition, tableRotation) // from DovePet's surface placement
anchors.onAreaEnter("ArtArea", () => startArt())
footsteps.getComponent(TrailFollower.getTypeName()).setTarget(doveObject)
```

## Testing on the SPECS

1. Send the Lens. Stand still facing the room for the first second: the anchors are laid out from that pose.
2. Look for the cyan ring ahead at table height and the pink circle on the floor ahead-left.
3. Walk. Orange prints appear behind you; the green sphere leaves the cyan ring, follows them and eats them.
4. Walk into and out of the pink circle. With `debug` on, the Logger shows `SpaceAnchors: entered ArtArea` / `left ArtArea`.

Not checkable in the Lens Studio Preview: floor detection (World Query returns no hits there, so the floor is assumed 160 cm below the head). Check on the device that prints and the pink circle sit on the real floor.
