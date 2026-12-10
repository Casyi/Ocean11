// CaptureSounds - area C (capture and courier), milestone M4.
//
// Placeholder sounds for area C. It listens to GameBus.onSfx, the same event area E would
// use, and plays the matching track. When E's own audio is in, untick "Play Sounds" (or remove
// this component) so nothing plays twice.
//
// Sound names (see Docs/CONTRACT_C.md): shutter, card_appear, card_to_hand, dove_arrive,
// dove_steal, dove_depart, flock_return, card_drop, card_catch, memory_open.

import { GameBus, SfxArgs } from "../../Core/Scripts/GameBus"

@component
export class CaptureSounds extends BaseScriptComponent {
  @input
  @hint("Play area C's own placeholder sounds. Untick once E plays the onSfx sounds.")
  playSounds: boolean = true

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  volume: number = 0.8

  @input @allowUndefined shutter: AudioTrackAsset
  @input @allowUndefined cardAppear: AudioTrackAsset
  @input @allowUndefined cardToHand: AudioTrackAsset
  @input @allowUndefined doveArrive: AudioTrackAsset
  @input @allowUndefined doveSteal: AudioTrackAsset
  @input @allowUndefined doveDepart: AudioTrackAsset
  @input @allowUndefined flockReturn: AudioTrackAsset
  @input @allowUndefined cardDrop: AudioTrackAsset
  @input @allowUndefined cardCatch: AudioTrackAsset
  @input @allowUndefined memoryOpen: AudioTrackAsset
  @input @allowUndefined countdownTick: AudioTrackAsset
  @input @allowUndefined memoryPull: AudioTrackAsset
  @input @allowUndefined memoryLand: AudioTrackAsset

  private players: { [name: string]: AudioComponent } = {}
  private unsub: (() => void) | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnDestroyEvent").bind(() => {
      if (this.unsub) this.unsub()
      this.unsub = null
    })
  }

  private onStart(): void {
    if (!this.playSounds) return
    const tracks: [string, AudioTrackAsset][] = [
      ["shutter", this.shutter],
      ["card_appear", this.cardAppear],
      ["card_to_hand", this.cardToHand],
      ["dove_arrive", this.doveArrive],
      ["dove_steal", this.doveSteal],
      ["dove_depart", this.doveDepart],
      ["flock_return", this.flockReturn],
      ["card_drop", this.cardDrop],
      ["card_catch", this.cardCatch],
      ["memory_open", this.memoryOpen],
      ["countdown_tick", this.countdownTick],
      ["memory_pull", this.memoryPull],
      ["memory_land", this.memoryLand]
    ]
    for (const [name, track] of tracks) {
      if (!track) continue
      const obj = global.scene.createSceneObject("CaptureSfx_" + name)
      obj.setParent(this.getSceneObject())
      const comp = obj.createComponent("Component.AudioComponent") as AudioComponent
      comp.audioTrack = track
      comp.volume = Math.max(0, Math.min(1, this.volume))
      try {
        comp.playbackMode = Audio.PlaybackMode.LowLatency
      } catch (e) {
        // keep the default playback mode
      }
      this.players[name] = comp
    }
    const fn = (a: SfxArgs) => this.play(a.name)
    GameBus.onSfx.add(fn)
    this.unsub = () => GameBus.onSfx.remove(fn)
  }

  private play(name: string): void {
    const comp = this.players[name]
    if (!comp) return
    try {
      if (comp.isPlaying()) comp.stop(false)
      comp.play(1)
      print("[CaptureSounds] " + name)
    } catch (e) {
      // a missing or busy sound never breaks the loop
    }
  }
}
