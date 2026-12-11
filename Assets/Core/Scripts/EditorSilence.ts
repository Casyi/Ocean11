// EditorSilence.ts
// No sound at all while the Lens runs inside Lens Studio (any Preview): the team only listens to
// the Lens on Specs. On Specs it does nothing: deviceInfoSystem.isEditor() is false there.
// Sounds.play never starts a sound in the editor; this catches every other AudioComponent (the
// place stories, anything a script creates) by holding its volume at 0, before and after the
// scripts of each frame run. There is no switch: sound in the editor is off, always.

import { EDITOR_SOUND } from "./Sounds"

@component
export class EditorSilence extends BaseScriptComponent {
  onAwake() {
    if (!global.deviceInfoSystem.isEditor()) return
    if (EDITOR_SOUND) {
      print("EditorSilence: off, sound plays in the editor (Sounds.EDITOR_SOUND)")
      return
    }
    print("EditorSilence: no sound in the editor (Specs plays all sounds)")
    this.createEvent("OnStartEvent").bind(() => this.muteAll())
    this.createEvent("UpdateEvent").bind(() => this.muteAll())
    this.createEvent("LateUpdateEvent").bind(() => this.muteAll())
  }

  private muteAll() {
    const n = global.scene.getRootObjectsCount()
    for (let i = 0; i < n; i++) this.mute(global.scene.getRootObject(i))
  }

  private mute(obj: SceneObject) {
    const audios = obj.getComponents("Component.AudioComponent") as AudioComponent[]
    for (let i = 0; i < audios.length; i++) if (audios[i].volume !== 0) audios[i].volume = 0
    const c = obj.getChildrenCount()
    for (let i = 0; i < c; i++) this.mute(obj.getChild(i))
  }
}
