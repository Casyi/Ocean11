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
import { IK } from "InteractionKit.lspkg/IK"

let service: SoundService | null = null


/** Sound in the Lens Studio Preview too (so the voice lines can be heard while testing). */
export const EDITOR_SOUND = true

/** True inside Lens Studio (Preview) when the editor is silent, false on Specs. */
function inEditor(): boolean {
  if (EDITOR_SOUND) return false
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
  /** Music on or off, always with a smooth fade (MUSIC_FADE_SEC). */
  music(on: boolean): void {
    if (service && !isNull(service)) service.setMusic(on)
  },
  /** The wearer's own levels (the hand menu), 0..1 of the Lens's set loudness. */
  setLevels(music: number, sfx: number): void {
    musicUser = Math.max(0, Math.min(1, music))
    sfxUser = Math.max(0, Math.min(1, sfx))
    if (service && !isNull(service)) service.applySfxVolume()
  },
  musicLevel(): number {
    return musicUser
  },
  sfxLevel(): number {
    return sfxUser
  },
}

let musicUser = 1
/** The background music stays very soft, under the voices. */
const MUSIC_MAX = 0.08
let sfxUser = 1

const MUSIC_FADE_SEC = 0.7
const MUSIC_CHECK_SEC = 1
const HOLD_POP_SEC = 0.3
const HOVER_GAP_SEC = 0.35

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
  ambienceVolume: number = 0.08

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  volume: number = 0.4

  @input
  @hint("Hear each sound from where it happens (adds an Audio Listener to the camera if it has none)")
  spatial: boolean = true

  @input
  debug: boolean = false

  private players: { [name: string]: AudioComponent } = {}
  private ambience: AudioComponent | null = null
  private musicOn = true // wanted
  private musicLevel = 0 // 0..1 of ambienceVolume, faded
  private musicCheck = 0
  private addedListener: AudioListenerComponent | null = null
  private unsub: (() => void) | null = null

  onAwake(): void {
    service = this
    // Opening an MP3 takes about half a second in Lens Studio: all players at once in onAwake
    // ran past the script time limit and stopped the Lens. They are made one per frame instead
    // (and at once when a sound is needed before its turn).
    const n = Math.min(this.names ? this.names.length : 0, this.tracks ? this.tracks.length : 0)
    for (let i = 0; i < n; i++) {
      const name = this.names[i]
      const track = this.tracks[i]
      if (!name || !track || isNull(track)) continue
      this.pending[name] = track
    }
    const warm = this.createEvent("UpdateEvent")
    warm.bind(() => {
      const next = Object.keys(this.pending)[0]
      if (next === undefined) {
        warm.enabled = false
        return
      }
      this.ensurePlayer(next)
    })
    const fn = (a: SfxArgs) => this.play(a.name, a.position ? a.position : null)
    GameBus.onSfx.add(fn)
    this.unsub = () => GameBus.onSfx.remove(fn)
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanUp())
  }

  has(name: string): boolean {
    return this.players[name] !== undefined || this.pending[name] !== undefined
  }

  private pending: { [name: string]: AudioTrackAsset } = {}

  private ensurePlayer(name: string): AudioComponent | undefined {
    const track = this.pending[name]
    if (track) {
      delete this.pending[name]
      this.players[name] = this.makePlayer(name, track)
    }
    return this.players[name]
  }

  play(name: string, pos: vec3 | null): void {
    const comp = this.ensurePlayer(name)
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
      comp.volume = 0 // fades in
      this.ambience = comp
      this.musicLevel = 0
      try {
        comp.play(-1)
      } catch (e) {
        print("Sounds: ambience could not start: " + e)
      }
      this.createEvent("UpdateEvent").bind(() => this.updateMusic())
    }
    this.createEvent("UpdateEvent").bind(() => this.updateTouches())
    print("Sounds: ready, " + (Object.keys(this.players).length + Object.keys(this.pending).length) + " sounds")
  }

  // ---- Every interaction makes a sound: each Interactable in the Lens (ours and the teammates')
  // clicks when pressed, pops when held, swishes when let go after a hold, ticks softly on hover.
  private hooked = new Set<any>()
  private held: { at: number; obj: SceneObject; popped: boolean; id: any }[] = []
  private nextScan = 0
  private lastHover = 0

  private updateTouches(): void {
    const now = getTime()
    if (now >= this.nextScan) {
      this.nextScan = now + 1
      this.hookInteractables()
    }
    for (const h of this.held) {
      if (!h.popped && now - h.at > HOLD_POP_SEC) {
        h.popped = true
        this.playAtObj("grab", h.obj)
      }
    }
  }

  private hookInteractables(): void {
    let list: any = null
    try {
      list = IK.InteractionManager.interactables
    } catch (e) {
      return
    }
    if (!list) return
    list.forEach((it: any) => {
      if (!it || this.hooked.has(it)) return
      this.hooked.add(it)
      try {
        const obj: SceneObject = it.sceneObject
        it.onTriggerStart.add(() => {
          this.playAtObj("ui_press", obj)
          this.held = this.held.filter((h) => h.id !== it)
          this.held.push({ at: getTime(), obj: obj, popped: false, id: it })
        })
        const end = () => {
          const h = this.held.filter((x) => x.id === it)[0]
          this.held = this.held.filter((x) => x.id !== it)
          if (h && h.popped) this.playAtObj("release", obj)
        }
        it.onTriggerEnd.add(end)
        if (it.onTriggerCanceled) it.onTriggerCanceled.add(end)
        it.onHoverEnter.add(() => {
          const t = getTime()
          if (t - this.lastHover < HOVER_GAP_SEC) return
          this.lastHover = t
          this.playAtObj("ui_hover", obj)
        })
      } catch (e) {
        // an interactable without these events just stays silent
      }
    })
  }

  private playAtObj(name: string, obj: SceneObject): void {
    let pos: vec3 | null = null
    try {
      if (obj && !isNull(obj)) pos = obj.getTransform().getWorldPosition()
    } catch (e) {
      pos = null
    }
    this.play(name, pos)
  }

  private makePlayer(name: string, track: AudioTrackAsset): AudioComponent {
    const obj = global.scene.createSceneObject("Sfx_" + name)
    obj.setParent(this.getSceneObject())
    const comp = obj.createComponent("Component.AudioComponent") as AudioComponent
    comp.audioTrack = track
    comp.volume = Math.max(0, Math.min(1, this.volume)) * sfxUser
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

  applySfxVolume(): void {
    const v = Math.max(0, Math.min(1, this.volume)) * sfxUser
    for (const k of Object.keys(this.players)) {
      try {
        this.players[k].volume = v
      } catch (e) {}
    }
  }

  setMusic(on: boolean): void {
    this.musicOn = on
  }

  /** Fades the music to where it should be; if the device stopped it, it starts again with a fade-in. */
  private updateMusic(): void {
    const a = this.ambience
    if (!a || isNull(a)) return
    const dt = getDeltaTime()
    let playing = false
    try {
      playing = a.isPlaying()
    } catch (e) {}
    if (this.musicOn && !playing) {
      this.musicCheck += dt
      if (this.musicCheck >= MUSIC_CHECK_SEC) {
        this.musicCheck = 0
        this.musicLevel = 0
        try {
          a.volume = 0
          a.play(-1)
          print("Sounds: music had stopped, fading it back in")
        } catch (e) {}
      }
      return
    }
    this.musicCheck = 0
    const step = dt / MUSIC_FADE_SEC
    this.musicLevel = this.musicOn ? Math.min(1, this.musicLevel + step) : Math.max(0, this.musicLevel - step)
    // smoothstep, so the fade has no audible corners
    const l = this.musicLevel * this.musicLevel * (3 - 2 * this.musicLevel)
    // Soft background only: the music never goes above MUSIC_MAX, whatever the slider says.
    a.volume = Math.max(0, Math.min(MUSIC_MAX, this.ambienceVolume)) * l * musicUser
    if (!this.musicOn && this.musicLevel <= 0 && playing) {
      try {
        a.pause()
      } catch (e) {}
    }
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
