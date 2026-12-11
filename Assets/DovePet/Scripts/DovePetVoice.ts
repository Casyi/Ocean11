// DovePetVoice.ts
// Area A: the old carrier pigeon's voice for the dove's steps (Docs/VOICE.md, storyboard v3):
//   3  "But there is no one left to come home to."                 the egg starts up out of the sky
//   4  "So we are sending you one of ours. Will you be its home?"   the egg stops in front of the wearer
//   6  "It has never seen a person. It is afraid of you."           the chick has hatched
//   7  "Offer it food. That is how it will know you."               the treat cloud hangs over the hand
//   10 "There. Now you are its keeper. Wherever you are is home."   the chick has eaten from the hand
//
// Rules: one line at a time, and a line is never cut off: a new one waits until the last has
// ended (its own sound said so, or its whole length has passed) and no line's sound still plays.
// A line starts only once what it talks about has been in view (since it was asked); if that
// does not happen within Max Wait Sec it is skipped. Each line plays once per run (Restart builds a new copy of this
// script, so a new run plays them again). When the area is destroyed, the voice stops.
//
// DovePetMain calls say(step, where). The files are inputs; an empty input loads the file from
// Assets/Memories/Stories/Voice/ by name, so the voice works even before the inputs are picked.
//
// On SPECS, after the hatch, the MP3s would not load (length 0.0, never playing). Like the place
// stories, each line has a WAV copy (Assets/DovePet/Voice): if the MP3 is not playing 0.6 s after
// it started, the WAV plays instead. All players are made at start, before the hatch's sounds.

import { Head } from "../../Core/Scripts/Head"
import { StoryVoice } from "../../World/StoryVoice"

export type DoveVoiceStep = 3 | 4 | 6 | 7 | 10

// seen: its subject was in view at some moment while the line waited (it may be gone by its turn).
type Line = { step: DoveVoiceStep; where: (() => vec3 | null) | null; queuedAt: number; seen: boolean }

const FILES: { [step: number]: string } = {
  3: "voice_03_but_there_is_no",
  4: "voice_04_so_we_are_sending",
  6: "voice_06_it_has_never_seen",
  7: "voice_07_offer_it_food_that",
  10: "voice_10_there_now_you_are",
}

// WAV copies of the same five files (converted, not re-recorded), for when SPECS refuses the MP3.
const WAVS: { [step: number]: AudioTrackAsset } = {
  3: requireAsset("../Voice/voice_03_but_there_is_no.mp3") as AudioTrackAsset,
  4: requireAsset("../Voice/voice_04_so_we_are_sending.mp3") as AudioTrackAsset,
  6: requireAsset("../Voice/voice_06_it_has_never_seen.mp3") as AudioTrackAsset,
  7: requireAsset("../Voice/voice_07_offer_it_food_that.mp3") as AudioTrackAsset,
  10: requireAsset("../Voice/voice_10_there_now_you_are.mp3") as AudioTrackAsset,
}
const STEPS: DoveVoiceStep[] = [3, 4, 6, 7, 10]
const CHECK_SEC = 0.6

// Lengths from Docs/VOICE.md: a line is never treated as over before this.
const SECONDS: { [step: number]: number } = { 3: 3.3, 4: 5.9, 6: 3.8, 7: 4.8, 10: 4.7 }

@component
export class DovePetVoice extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Step 3: voice_03_but_there_is_no.mp3")
  voice03: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Step 4: voice_04_so_we_are_sending.mp3")
  voice04: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Step 6: voice_06_it_has_never_seen.mp3")
  voice06: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Step 7: voice_07_offer_it_food_that.mp3")
  voice07: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Step 10: voice_10_there_now_you_are.mp3")
  voice10: AudioTrackAsset

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  volume: number = 1

  @input
  @hint("A line starts once its subject is within this many degrees of where the wearer looks")
  inViewDeg: number = 35

  @input
  @hint("Seconds a line waits for its subject to come into view before it is skipped")
  maxWaitSec: number = 10

  private players: { [step: number]: AudioComponent } = {}
  private wavPlayers: { [step: number]: AudioComponent } = {}
  private queue: Line[] = []
  private asked: { [step: number]: boolean } = {}
  private current: DoveVoiceStep | null = null
  private onWav = false
  private startedAt = 0
  private checked = false
  private doneByCallback = false

  onAwake(): void {
    StoryVoice.otherSpeaking = () => this.isSpeaking()
    this.createEvent("OnStartEvent").bind(() => this.makePlayers())
    this.createEvent("UpdateEvent").bind(() => this.update())
    this.createEvent("OnDestroyEvent").bind(() => this.stop())
  }

  /** Ask for a step's line. `where` gives where its subject is (it returns null while there is none). */
  say(step: DoveVoiceStep, where: (() => vec3 | null) | null = null): void {
    if (this.asked[step]) return
    this.asked[step] = true
    this.queue.push({ step, where, queuedAt: getTime(), seen: false })
    print("[DovePetVoice] step " + step + " queued (" + FILES[step] + ")")
  }

  /** Every line's MP3 and WAV player, made at start so they are loaded before the hatch. */
  private makePlayers(): void {
    if (Object.keys(this.players).length > 0) return
    let n = 0
    for (const step of STEPS) {
      const mp3 = this.trackFor(step)
      if (mp3) {
        this.players[step] = this.makePlayer("Voice_" + step, step, mp3, false)
        n++
      }
      const wav = WAVS[step]
      if (wav && !isNull(wav)) this.wavPlayers[step] = this.makePlayer("VoiceWav_" + step, step, wav, true)
    }
    print("[DovePetVoice] ready: " + n + " lines, each with a WAV copy")
  }

  /** One player per file: a late "finished" from one line can never end another. */
  private makePlayer(name: string, step: DoveVoiceStep, track: AudioTrackAsset, wav: boolean): AudioComponent {
    const host = global.scene.createSceneObject(name)
    host.setParent(this.getSceneObject())
    const p = host.createComponent("Component.AudioComponent") as AudioComponent
    p.audioTrack = track
    try {
      // Same set-up as the place stories, which play to the end on SPECS.
      p.playbackMode = Audio.PlaybackMode.LowLatency
    } catch (e) {
      print("[DovePetVoice] low-latency mode not available: " + e)
    }
    p.setOnFinish(() => {
      if (this.current === step && this.onWav === wav) this.doneByCallback = true
    })
    return p
  }

  /** Speaking now (StoryVoice waits for this). */
  isSpeaking(): boolean {
    return this.current !== null || this.anyPlaying()
  }

  private update(): void {
    // Every waiting line notes when its subject is in view (step 7's cloud may leave while 6 plays).
    for (const l of this.queue) {
      if (l.seen || !l.where) continue
      const w = l.where()
      if (w !== null && Head.sees(w, this.inViewDeg)) l.seen = true
    }
    if (this.current !== null && !this.updateCurrent()) return
    if (this.queue.length === 0) return
    // Never two at once: wait while any line's sound still plays, or the old pigeon (StoryVoice) speaks.
    if (this.anyPlaying() || StoryVoice.busy()) return
    const line = this.queue[0]
    // No `where`: start now. A `where` that returns null: its subject is not there yet, so wait.
    const at = line.where ? line.where() : null
    if (line.where && !line.seen && (at === null || !Head.sees(at, this.inViewDeg))) {
      if (getTime() - line.queuedAt < this.maxWaitSec) return
      this.queue.shift()
      print("[DovePetVoice] step " + line.step + " skipped: its subject was not in view within " + this.maxWaitSec + " s")
      return
    }
    this.queue.shift()
    this.start(line.step)
  }

  /**
   * The line now playing. Returns true once it is over: its own sound said it finished, or its
   * whole length has passed. "Not playing" alone never ends a line.
   */
  private updateCurrent(): boolean {
    const step = this.current!
    const p = this.onWav ? this.wavPlayers[step] : this.players[step]
    const elapsed = getTime() - this.startedAt
    const playing = this.isPlaying(p)
    const length = Math.max(p && !isNull(p) ? p.duration : 0, SECONDS[step])
    if (!this.checked && elapsed >= CHECK_SEC) {
      // Proof that the sound really runs; if the MP3 does not, the WAV copy plays.
      this.checked = true
      const pos = p && !isNull(p) ? p.position : 0
      print("[DovePetVoice] step " + step + " check: " + (this.onWav ? "wav" : "mp3") + " playing=" + playing + this.where(p))
      if (!this.onWav && (!playing || pos < 0.05) && this.playWav(step)) return false
    }
    if (this.doneByCallback && elapsed >= Math.min(length, 1)) {
      this.ended("its sound finished")
      return true
    }
    if (elapsed >= length + 0.5 && !playing) {
      this.ended("its " + length.toFixed(1) + " s have passed")
      return true
    }
    if (elapsed >= length + 5) {
      this.ended("still playing " + elapsed.toFixed(1) + " s after it started; moving on")
      return true
    }
    return false
  }

  private playWav(step: DoveVoiceStep): boolean {
    const w = this.wavPlayers[step]
    if (!w || isNull(w)) return false
    const m = this.players[step]
    if (this.isPlaying(m)) m.stop(false)
    w.volume = Math.max(0, Math.min(1, this.volume))
    this.onWav = true
    this.doneByCallback = false
    this.checked = false
    this.startedAt = getTime()
    try {
      w.play(1)
    } catch (e) {
      print("[DovePetVoice] step " + step + " WAV could not start: " + e)
      return false
    }
    print("[DovePetVoice] step " + step + ": the MP3 did not play, playing the WAV copy")
    return true
  }

  private start(step: DoveVoiceStep): void {
    this.makePlayers()
    const p = this.players[step]
    this.current = step
    this.onWav = false
    this.startedAt = getTime()
    this.checked = false
    this.doneByCallback = false
    if (!p || isNull(p)) {
      if (!this.playWav(step)) {
        print("[DovePetVoice] step " + step + ": no audio file (" + FILES[step] + ")")
        this.current = null
      }
      return
    }
    p.volume = Math.max(0, Math.min(1, this.volume))
    try {
      p.play(1)
    } catch (e) {
      print("[DovePetVoice] step " + step + " MP3 could not start: " + e)
    }
    print("[DovePetVoice] step " + step + " started: " + FILES[step] + " (" + SECONDS[step] + " s)")
  }

  private ended(why: string): void {
    print("[DovePetVoice] step " + this.current + " ended after " + (getTime() - this.startedAt).toFixed(1) + " s" + (this.onWav ? " (wav)" : "") + ": " + why)
    this.current = null
  }

  private anyPlaying(): boolean {
    for (const k in this.players) if (this.isPlaying(this.players[k])) return true
    for (const k in this.wavPlayers) if (this.isPlaying(this.wavPlayers[k])) return true
    return false
  }

  private isPlaying(p: AudioComponent | undefined): boolean {
    return !!p && !isNull(p) && (p.isPlaying() || p.isPaused())
  }

  private where(p: AudioComponent | undefined): string {
    if (!p || isNull(p)) return ""
    return ", at " + p.position.toFixed(1) + " s of " + p.duration.toFixed(1) + " s"
  }

  private stop(): void {
    this.queue = []
    let stopped = false
    for (const list of [this.players, this.wavPlayers]) {
      for (const k in list) {
        const p = list[k]
        if (this.isPlaying(p)) {
          p.stop(false)
          stopped = true
        }
      }
    }
    if (stopped) print("[DovePetVoice] stopped: the area was destroyed")
    this.current = null
  }

  private trackFor(step: DoveVoiceStep): AudioTrackAsset | null {
    const picked: { [s: number]: AudioTrackAsset } = {
      3: this.voice03,
      4: this.voice04,
      6: this.voice06,
      7: this.voice07,
      10: this.voice10,
    }
    const t = picked[step]
    if (t && !isNull(t)) return t
    try {
      switch (step) {
        case 3:
          return requireAsset("../../Memories/Stories/Voice/voice_03_but_there_is_no.mp3") as AudioTrackAsset
        case 4:
          return requireAsset("../../Memories/Stories/Voice/voice_04_so_we_are_sending.mp3") as AudioTrackAsset
        case 6:
          return requireAsset("../../Memories/Stories/Voice/voice_06_it_has_never_seen.mp3") as AudioTrackAsset
        case 7:
          return requireAsset("../../Memories/Stories/Voice/voice_07_offer_it_food_that.mp3") as AudioTrackAsset
        case 10:
          return requireAsset("../../Memories/Stories/Voice/voice_10_there_now_you_are.mp3") as AudioTrackAsset
      }
    } catch (e) {
      print("[DovePetVoice] could not load " + FILES[step] + ": " + e)
    }
    return null
  }
}
