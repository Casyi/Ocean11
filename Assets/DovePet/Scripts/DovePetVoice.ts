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
// A line starts only once what it talks about is in view; if that does not happen within
// Max Wait Sec it is skipped. Each line plays once per run (Restart builds a new copy of this
// script, so a new run plays them again). When the area is destroyed, the voice stops.
//
// DovePetMain calls say(step, where). The files are inputs; an empty input loads the file from
// Assets/Memories/Stories/Voice/ by name, so the voice works even before the inputs are picked.

import { Head } from "../../Core/Scripts/Head"

export type DoveVoiceStep = 3 | 4 | 6 | 7 | 10

type Line = { step: DoveVoiceStep; where: (() => vec3 | null) | null; queuedAt: number }

const FILES: { [step: number]: string } = {
  3: "voice_03_but_there_is_no",
  4: "voice_04_so_we_are_sending",
  6: "voice_06_it_has_never_seen",
  7: "voice_07_offer_it_food_that",
  10: "voice_10_there_now_you_are",
}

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
  private queue: Line[] = []
  private asked: { [step: number]: boolean } = {}
  private current: DoveVoiceStep | null = null
  private startedAt = 0
  private checked = false
  private retried = false
  private doneByCallback = false

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.update())
    this.createEvent("OnDestroyEvent").bind(() => this.stop())
  }

  /** Ask for a step's line. `where` gives where its subject is (it returns null while there is none). */
  say(step: DoveVoiceStep, where: (() => vec3 | null) | null = null): void {
    if (this.asked[step]) return
    this.asked[step] = true
    this.queue.push({ step, where, queuedAt: getTime() })
    print("[DovePetVoice] step " + step + " queued (" + FILES[step] + ")")
  }

  private update(): void {
    if (this.current !== null && !this.updateCurrent()) return
    if (this.queue.length === 0) return
    // Never two at once: wait while any line's sound still plays.
    if (this.anyPlaying()) return
    const line = this.queue[0]
    // No `where`: start now. A `where` that returns null: its subject is not there yet, so wait.
    const at = line.where ? line.where() : null
    if (line.where && (at === null || !Head.sees(at, this.inViewDeg))) {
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
   * whole length has passed. "Not playing" alone never ends a line (after the hatch, SPECS said
   * so a moment after a line started, and the next line cut in).
   */
  private updateCurrent(): boolean {
    const step = this.current!
    const p = this.players[step]
    const elapsed = getTime() - this.startedAt
    const playing = this.isPlaying(p)
    const length = Math.max(p && !isNull(p) ? p.duration : 0, SECONDS[step])
    if (!this.checked && elapsed >= 1) {
      // Proof that the sound really runs (SPECS once refused MP3s that loaded fine).
      this.checked = true
      print("[DovePetVoice] step " + step + " check at 1 s: playing=" + playing + this.where(p))
      if (!playing && !this.doneByCallback && !this.retried && p && !isNull(p)) {
        this.retried = true
        try {
          p.play(1)
          print("[DovePetVoice] step " + step + " was not playing: started it again")
          this.startedAt = getTime()
          return false
        } catch (e) {
          print("[DovePetVoice] step " + step + " could not start again: " + e)
        }
      }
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

  private start(step: DoveVoiceStep): void {
    const track = this.trackFor(step)
    if (!track) {
      print("[DovePetVoice] step " + step + ": no audio file (" + FILES[step] + ".mp3)")
      return
    }
    let p = this.players[step]
    if (!p || isNull(p)) {
      // One player per line: a late "finished" from one line can never end another.
      const host = global.scene.createSceneObject("Voice_" + step)
      host.setParent(this.getSceneObject())
      p = host.createComponent("Component.AudioComponent") as AudioComponent
      p.audioTrack = track
      try {
        // Same set-up as the place stories, which play to the end on SPECS.
        p.playbackMode = Audio.PlaybackMode.LowLatency
      } catch (e) {
        print("[DovePetVoice] low-latency mode not available: " + e)
      }
      p.setOnFinish(() => {
        if (this.current === step) this.doneByCallback = true
      })
      this.players[step] = p
    }
    p.volume = Math.max(0, Math.min(1, this.volume))
    this.current = step
    this.startedAt = getTime()
    this.checked = false
    this.retried = false
    this.doneByCallback = false
    try {
      p.play(1)
    } catch (e) {
      print("[DovePetVoice] step " + step + " could not start: " + e)
      this.current = null
      return
    }
    print("[DovePetVoice] step " + step + " started: " + FILES[step] + " (" + SECONDS[step] + " s)")
  }

  private ended(why: string): void {
    print("[DovePetVoice] step " + this.current + " ended after " + (getTime() - this.startedAt).toFixed(1) + " s: " + why)
    this.current = null
  }

  private anyPlaying(): boolean {
    for (const k in this.players) if (this.isPlaying(this.players[k])) return true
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
    for (const k in this.players) {
      const p = this.players[k]
      if (this.isPlaying(p)) {
        p.stop(false)
        stopped = true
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
