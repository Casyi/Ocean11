// PlaceSpot.ts
// Area C. Puts the place a sky dove brings where its picture card opened: moves its target (the
// Places object's MemoryGrab) to GameBus.placeRequested's position, turned to face the wearer.
// Lives on the scene's Places object next to Memories' PlaceStories; does not touch D's scripts.

import { GameBus, PlaceRequestedArgs } from "../../Core/Scripts/GameBus"
import { Head } from "../../Core/Scripts/Head"

@component
export class PlaceSpot extends BaseScriptComponent {
  @input
  @hint("The object that shows the place (MemoryGrab with its MemoryHandle)")
  target: SceneObject

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => {
      const onPlace = (e: PlaceRequestedArgs) => this.place(e)
      GameBus.placeRequested.add(onPlace)
      this.createEvent("OnDestroyEvent").bind(() => GameBus.placeRequested.remove(onPlace))
    })
  }

  private place(e: PlaceRequestedArgs) {
    if (!this.target || !e.position) return
    const t = this.target.getTransform()
    t.setWorldPosition(e.position)
    const eye = Head.position()
    t.setWorldRotation(quat.angleAxis(Math.atan2(eye.x - e.position.x, eye.z - e.position.z), vec3.up()))
    print("PlaceSpot: " + e.place + " shown at " + e.position.toString())
  }
}
