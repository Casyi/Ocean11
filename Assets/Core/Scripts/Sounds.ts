// Sounds.ts
// Shared: the one sound system of the Lens. Sounds are played by name, where they happen
// (spatial: a dove on your left is heard on your left), plus one looping ambience.
//
//   Sounds.play("hatch_pop", eggPosition)     at a world position
//   Sounds.play("countdown_tick")             at the wearer's head
//   GameBus.onSfx.invoke({ name, position })   the same, for code that only knows the bus
//
// One SoundService (on Core) holds the tracks: `names[i]` plays `tracks[i]`. A name with no track
// is a silent no-op, so code can ask for sounds before E's final audio is in.
// (Merged from A's DovePetAudioController: spatial set-up and listener; and C's CaptureSounds:
// sounds by name from GameBus.onSfx.)

import { GameBus, SfxArgs } from "./GameBus"
import { Head } from "./Head"

let service: SoundService | null = null


/** True inside Lens Studio (Preview), false on Specs. */
function inEditor(): boolean {
  try {
    return global.deviceInfoSystem.isEditor()
  } catch (e) {
    return false
  }
}

export const Sounds = {
  play(name: string, at?: vec3 | SceneObject | null): void {
    if (!service || isNull(service)) return
    let pos: vec3 | null = null
    if (at && !isNull(at)) {
      const o = at as any
      pos = typeof o.getTransform === "function" ? o.getTransform().getWorldPosition() : (at as vec3)
    }
    service.play(name, pos)
  },
  has(name: string): boolean {
    return service !== null && !isNull(service) && service.has(name)
  },
}

@component
export class SoundService extends BaseScriptComponent {
  @input
  @hint("Sound names, matched by position with Tracks (e.g. hatch_pop, dove_arrive, shutter)")
  names: string[] = []

  @input
  @hint("The track for each name")
  tracks: AudioTrackAsset[] = []

  @input
  @allowUndefined
  @hint("Background ambience that loops for the whole Lens")
  ambienceTrack: AudioTrackAsset

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  ambienceVolume: number = 0.35

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  volume: number = 0.8

  @input
  @hint("Hear each sound from where it happens (adds an Audio Listener to the camera if it has none)")
  spatial: boolean = true

  @input
  debug: boolean = false

  private players: { [name: string]: AudioComponent } = {}
  private ambience: AudioComponent | null = null
  private addedListener: AudioListenerComponent | null = null
  private unsub: (() => void) | null = null

  onAwake(): void {
    service = this
    const n = Math.min(this.names ? this.names.length : 0, this.tracks ? this.tracks.length : 0)
    for (let i = 0; i < n; i++) {
      const name = this.names[i]
      const track = this.tracks[i]
      if (!name || !track || isNull(track)) continue
      this.players[name] = this.makePlayer(name, track)
    }
    const fn = (a: SfxArgs) => this.play(a.name, a.position ? a.position : null)
    GameBus.onSfx.add(fn)
    this.unsub = () => GameBus.onSfx.remove(fn)
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanUp())
  }

  has(name: string): boolean {
    return this.players[name] !== undefined
  }

  play(name: string, pos: vec3 | null): void {
    const comp = this.players[name]
    if (!comp) {
      if (this.debug) print("Sounds: no track for " + name)
      return
    }
    if (inEditor()) return // never any sound in Lens Studio: the Lens is only listened to on Specs
    try {
      comp.getSceneObject().getTransform().setWorldPosition(pos !== null ? pos : Head.position())
      if (comp.isPlaying()) comp.stop(false)
      comp.play(1)
      if (this.debug) print("Sounds: " + name)
    } catch (e) {
      // a missing or busy sound never breaks the story
    }
  }

  private onStart(): void {
    if (this.spatial) {
      const cam = Head.object()
      try {
        if (cam && !cam.getComponent("Component.AudioListenerComponent")) {
          this.addedListener = cam.createComponent("Component.AudioListenerComponent") as AudioListenerComponent
        }
      } catch (e) {
        print("Sounds: could not add an Audio Listener: " + e)
      }
    }
    if (this.ambienceTrack && !isNull(this.ambienceTrack) && !inEditor()) {
      const obj = global.scene.createSceneObject("Ambience")
      obj.setParent(this.getSceneObject())
      const comp = obj.createComponent("Component.AudioComponent") as AudioComponent
      comp.audioTrack = this.ambienceTrack
      comp.volume = Math.max(0, Math.min(1, this.ambienceVolume))
      this.ambience = comp
      try {
        comp.play(-1)
      } catch (e) {
        print("Sounds: ambience could not start: " + e)
      }
    }
    print("Sounds: ready, " + Object.keys(this.players).length + " sounds")
  }

  private makePlayer(name: string, track: AudioTrackAsset): AudioComponent {
    const obj = global.scene.createSceneObject("Sfx_" + name)
    obj.setParent(this.getSceneObject())
    const comp = obj.createComponent("Component.AudioComponent") as AudioComponent
    comp.audioTrack = track
    comp.volume = Math.max(0, Math.min(1, this.volume))
    let spatialOk = false
    if (this.spatial) {
      try {
        // Position and distance falloff, no directivity (from A's audio set-up).
        const sp = comp.spatialAudio
        sp.enabled = true
        sp.positionEffect.enabled = true
        sp.distanceEffect.enabled = true
        sp.distanceEffect.type = Audio.DistanceCurveType.Logarithm
        sp.distanceEffect.minDistance = 30
        sp.distanceEffect.maxDistance = 1500
        sp.directivityEffect.enabled = false
        spatialOk = true
      } catch (e) {
        print("Sounds: spatial audio unavailable, playing in stereo: " + e)
      }
    }
    if (!spatialOk) {
      try {
        comp.playbackMode = Audio.PlaybackMode.LowLatency
      } catch (e) {
        // keep the default playback mode
      }
    }
    return comp
  }

  private cleanUp(): void {
    if (this.unsub) this.unsub()
    this.unsub = null
    if (this.ambience && !isNull(this.ambience)) {
      try {
        this.ambience.stop(false)
      } catch (e) {
        // already gone
      }
    }
    if (this.addedListener && !isNull(this.addedListener)) this.addedListener.destroy()
    this.addedListener = null
    if (service === this) service = null
  }
}
