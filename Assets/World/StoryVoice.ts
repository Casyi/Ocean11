// StoryVoice.ts
// The old carrier pigeon's voice for the places (Docs/VOICE.md, steps 11 to 24), from anywhere:
//   StoryVoice.say(13)
// Rules (as for the dove's voice): one line at a time, a line is never cut off, each line plays
// once per run, and a line that has waited too long is dropped (the moment has passed).
// The lines are WAV copies of Assets/Memories/Stories/Voice (SPECS sometimes refuses the MP3s).

import { GameBus } from "../Core/Scripts/GameBus"

// 1 is 01a, 101 is 01b, 2 is 02 (the opening, files in Memories/Stories/Voice).
export type StoryStep = 1 | 101 | 2 | 11 | 12 | 13 | 14 | 16 | 18 | 20 | 21 | 22 | 23 | 24

const FILES: { [step: number]: string } = {
  1: "voice_01a_you_know_us_you",
  101: "voice_01b_once_you_trusted_us",
  2: "voice_02_that_is_the_one",
  11: "voice_11_keeper_i_cant_stay",
  12: "voice_12_a_carrier_pigeon_cannot",
  13: "voice_13_so_a_keeper_carries",
  14: "voice_14_this_is_a_place",
  16: "voice_16_stay_close_it_is",
  18: "voice_18_this_is_it_let",
  20: "voice_20_now_this_place_is",
  21: "voice_21_see_stronger_already",
  22: "voice_22_go_on_or_go",
  23: "voice_23_this_stone_is_for",
  24: "voice_24_it_came_back_we",
}
// Lengths from Docs/VOICE.md: a line is never treated as over before this.
const SECONDS: { [step: number]: number } = { 1: 4.3, 101: 9.0, 2: 4.9, 11: 3.6, 12: 4.5, 13: 12.4, 14: 6.9, 16: 3.3, 18: 3.3, 20: 6.0, 21: 2.4, 22: 6.3, 23: 8.7, 24: 4.0 }
const GAP = 0.6 // a breath between two lines
const MAX_WAIT = 25 // a line not started within this many seconds is dropped

type Line = { step: StoryStep; at: number; then: (() => void) | null }

@component
export class StoryVoice extends BaseScriptComponent {
  @input
  volume: number = 1

  private static me: StoryVoice | null = null
  private players: { [step: number]: AudioComponent } = {}
  private queue: Line[] = []
  private asked: { [step: number]: boolean } = {}
  private current: Line | null = null
  private endsAt = 0
  private finished = false

  onAwake(): void {
    StoryVoice.me = this
    this.createEvent("OnStartEvent").bind(() => this.makePlayers())
    // The floor has opened and the sky shows (VOICE.md step 2).
    const onOpen = () => StoryVoice.say(2)
    GameBus.floorOpened.add(onOpen)
    this.createEvent("OnDestroyEvent").bind(() => GameBus.floorOpened.remove(onOpen))
    this.createEvent("UpdateEvent").bind(() => this.update())
    this.createEvent("OnDestroyEvent").bind(() => {
      for (const k in this.players) {
        try {
          this.players[k].stop(false)
        } catch (e) {}
      }
      if (StoryVoice.me === this) StoryVoice.me = null
    })
  }

  /** Ask for a line. `then` runs when it has ended (or right away if it can't play). */
  static say(step: StoryStep, then: (() => void) | null = null): void {
    const me = StoryVoice.me
    if (!me) {
      if (then) then()
      return
    }
    if (me.asked[step]) {
      if (then) then()
      return
    }
    me.asked[step] = true
    me.queue.push({ step, at: getTime(), then })
    print("[StoryVoice] step " + step + " queued")
  }

  /** Is a line playing (or waiting)? */
  /** Another voice (DovePetVoice) that must not be talked over; set by that voice. */
  static otherSpeaking: (() => boolean) | null = null

  static busy(): boolean {
    const me = StoryVoice.me
    return !!me && (me.current !== null || me.queue.length > 0)
  }

  /** A new run (Restart): every line may play again. */
  static reset(): void {
    const me = StoryVoice.me
    if (!me) return
    me.asked = {}
    me.queue = []
  }

  /** Static paths, so every file is packed into the Lens. */
  private tracks(): { [step: string]: AudioTrackAsset | null } {
    const out: { [step: string]: AudioTrackAsset | null } = {}
    const add = (k: number, get: () => AudioTrackAsset) => {
      try {
        out[String(k)] = get()
      } catch (e) {
        out[String(k)] = null
        print("[StoryVoice] missing the line for step " + k)
      }
    }
      add(1, () => requireAsset("../Memories/Stories/Voice/voice_01a_you_know_us_you.mp3") as AudioTrackAsset)
      add(101, () => requireAsset("../Memories/Stories/Voice/voice_01b_once_you_trusted_us.mp3") as AudioTrackAsset)
      add(2, () => requireAsset("../Memories/Stories/Voice/voice_02_that_is_the_one.mp3") as AudioTrackAsset)
      add(11, () => requireAsset("./Voice/voice_11_keeper_i_cant_stay.mp3") as AudioTrackAsset)
      add(12, () => requireAsset("./Voice/voice_12_a_carrier_pigeon_cannot.mp3") as AudioTrackAsset)
      add(13, () => requireAsset("./Voice/voice_13_so_a_keeper_carries.mp3") as AudioTrackAsset)
      add(14, () => requireAsset("./Voice/voice_14_this_is_a_place.mp3") as AudioTrackAsset)
      add(16, () => requireAsset("./Voice/voice_16_stay_close_it_is.mp3") as AudioTrackAsset)
      add(18, () => requireAsset("./Voice/voice_18_this_is_it_let.mp3") as AudioTrackAsset)
      add(20, () => requireAsset("./Voice/voice_20_now_this_place_is.mp3") as AudioTrackAsset)
      add(21, () => requireAsset("./Voice/voice_21_see_stronger_already.mp3") as AudioTrackAsset)
      add(22, () => requireAsset("./Voice/voice_22_go_on_or_go.mp3") as AudioTrackAsset)
      add(23, () => requireAsset("./Voice/voice_23_this_stone_is_for.mp3") as AudioTrackAsset)
      add(24, () => requireAsset("./Voice/voice_24_it_came_back_we.mp3") as AudioTrackAsset)
    return out
  }

  private pendingTracks: { [step: number]: AudioTrackAsset } = {}

  // Opening an MP3 takes about half a second: all players at once ran past the script time limit
  // (as in Sounds). The tracks are found here; the players are made one per frame in update().
  private makePlayers(): void {
    const all = this.tracks()
    let n = 0
    for (const k in FILES) {
      const track = all[k]
      if (!track) continue
      this.pendingTracks[Number(k)] = track
      n++
    }
    print("[StoryVoice] ready: " + n + " lines")
  }

  private player(step: number): AudioComponent | undefined {
    const track = this.pendingTracks[step]
    if (track) {
      delete this.pendingTracks[step]
      const o = global.scene.createSceneObject("StoryVoice_" + step)
      o.setParent(this.getSceneObject())
      const a = o.createComponent("Component.AudioComponent") as AudioComponent
      a.audioTrack = track
      a.volume = this.volume
      a.setOnFinish(() => {
        if (this.current && this.current.step === step) this.finished = true
      })
      this.players[step] = a
    }
    return this.players[step]
  }

  private update(): void {
    const now = getTime()
    const next = Object.keys(this.pendingTracks)[0]
    if (next !== undefined && !this.current) this.player(Number(next))
    if (this.current) {
      const p = this.players[this.current.step]
      let playing = false
      try {
        playing = !!p && p.isPlaying()
      } catch (e) {}
      if (now < this.endsAt || (playing && !this.finished)) return
      const done = this.current
      this.current = null
      print("[StoryVoice] step " + done.step + " ended")
      this.endsAt = now + GAP
      if (done.then) done.then()
      return
    }
    if (now < this.endsAt) return
    if (this.queue.length > 0 && StoryVoice.otherSpeaking && StoryVoice.otherSpeaking()) {
      // Wait for the dove's voice to finish; the wait does not count against a line's moment.
      for (const l of this.queue) l.at = Math.max(l.at, now - 1)
      return
    }
    while (this.queue.length > 0) {
      const l = this.queue.shift()!
      if (now - l.at > MAX_WAIT) {
        print("[StoryVoice] step " + l.step + " dropped, its moment passed")
        if (l.then) l.then()
        continue
      }
      const p = this.player(l.step)
      this.current = l
      this.finished = false
      this.endsAt = now + (SECONDS[l.step] || 3)
      if (p) {
        try {
          p.play(1)
        } catch (e) {}
      }
      print("[StoryVoice] step " + l.step + " started")
      return
    }
  }
}
