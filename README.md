# Ocean11

Specs Hack project for SPECS, built in Lens Studio.

## What's in it

- **Walking demo** (`Assets/Behaviour/`, area B Behaviour in the test menu): footprints follow you on the real floor, between two anchor markers. Uses SPECS surface detection to find the floor.
- **Interaction Kit, UI Kit, Icons, Motion, SnapDecorators and Utilities** packages, from SPECS' [Base Template With Examples](https://github.com/specs-devs/samples/tree/main/Base%20Template%20With%20Examples) (MIT, see `LICENSE.md`). The template's example content was removed.

The 3-egg hatch prototype lives on the `three-eggs-hatch` branch.

## Setup

1. Install [Git LFS](https://git-lfs.com) (`brew install git-lfs`, then `git lfs install`). Assets and Packages are stored in LFS.
2. Clone the repo and open `Ocean11.esproj` in Lens Studio 5.25.2 or newer.
