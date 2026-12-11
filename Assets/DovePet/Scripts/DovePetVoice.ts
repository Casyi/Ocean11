// DovePetVoice.ts
// Area A: the old carrier pigeon's voice for the dove's steps (Docs/VOICE.md, storyboard v3):
//   3  "But there is no one left to come home to."                 the egg starts up out of the sky
//   4  "So we are sending you one of ours. Will you be its home?"   the egg stops in front of the wearer
//   6  "It has never seen a person. It is afraid of you."           the chick has hatched
//   7  "Offer it food. That is how it will know you."               the treat cloud hangs over the hand
//   10 "There. Now you are its keeper. Wherever you are is home."   the chick has eaten from the hand
//
// Rules: one line at a time, and a line is never cut off: a new one waits until the last has ended.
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

  private player: AudioComponent | null = null
  private queue: Line[] = []
  private asked: { [step: number]: boolean } = {}
  private current: DoveVoiceStep | null = null
  private startedAt = 0
  private checked = false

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
    if (this.current !== null) {
      // setOnFinish ends a line; this is the backstop if a device never calls it.
      const p = this.player
      const playing = p !== null && !isNull(p) && (p.isPlaying() || p.isPaused())
      if (!this.checked && getTime() - this.startedAt >= 1) {
        // Proof that the sound really runs (SPECS once refused MP3s that loaded fine).
        this.checked = true
        print("[DovePetVoice] step " + this.current + " check at 1 s: playing=" + playing + (p ? ", at " + p.position.toFixed(1) + " s" : ""))
      }
      if (playing || getTime() - this.startedAt < 0.5) return
      this.finished()
    }
    if (this.queue.length === 0) return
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

  private start(step: DoveVoiceStep): void {
    const track = this.trackFor(step)
    if (!track) {
      print("[DovePetVoice] step " + step + ": no audio file (" + FILES[step] + ".mp3)")
      return
    }
    if (this.player === null || isNull(this.player)) {
      this.player = this.getSceneObject().createComponent("Component.AudioComponent") as AudioComponent
      this.player.setOnFinish(() => this.finished())
    }
    this.player.audioTrack = track
    this.player.volume = Math.max(0, Math.min(1, this.volume))
    try {
      this.player.play(1)
    } catch (e) {
      print("[DovePetVoice] step " + step + " could not start: " + e)
      return
    }
    this.current = step
    this.startedAt = getTime()
    this.checked = false
    print("[DovePetVoice] step " + step + " started: " + FILES[step] + " (" + this.player.duration.toFixed(1) + " s)")
  }

  private finished(): void {
    if (this.current === null) return
    print("[DovePetVoice] step " + this.current + " ended")
    this.current = null
  }

  private stop(): void {
    this.queue = []
    const p = this.player
    if (p !== null && !isNull(p) && (p.isPlaying() || p.isPaused())) {
      p.stop(false)
      print("[DovePetVoice] stopped: the area was destroyed")
    }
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
