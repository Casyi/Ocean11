// EditorSilence.ts
// Keeps the Lens quiet while it runs inside Lens Studio (the Preview), so working in the editor is
// silent. On Specs it does nothing: deviceInfoSystem.isEditor() is false there.
// Every frame it sets the volume of every AudioComponent in the scene to 0, including ones other
// scripts create or turn up at runtime (Sounds, PlaceStories, the pigeons). Untick "Silent In
// Editor" to hear the Lens in the editor again.

@component
export class EditorSilence extends BaseScriptComponent {
  @input
  @hint("Mute every sound while the Lens runs in Lens Studio. Specs always plays sound.")
  silentInEditor: boolean = true

  private active = false

  onAwake() {
    this.active = this.silentInEditor && global.deviceInfoSystem.isEditor()
    if (!this.active) return
    print("EditorSilence: the Lens is muted in the editor (untick Silent In Editor to hear it)")
    this.createEvent("OnStartEvent").bind(() => this.muteAll())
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
