// PlaceStories.ts
// The places the sky doves bring (storyboard steps 15 and 16): a prepared splat of a place in
// Brussels, and a recorded voice that tells its story.
//
// Owns: showing a place on MemoryGrab, starting its story a few seconds after it opened, the test
// buttons in the Memories area, and counting how often each place is opened and heard to the end.
// Expects: the MemoryHandle on MemoryGrab, and three lists in the same order (splats, stories, names).
// Must not: make memories from photos (MemoryLoopTester and MemoryClient do that).
//
// Other areas open a place with openPlace(index) or openPlaceByName("Greenwich").

import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {MemoryHandle} from "./MemoryHandle"
import {MemoryBounds} from "./MemorySplatDecoder"
import {GameBus, PlaceRequestedArgs} from "../../Core/Scripts/GameBus"
import {Sounds} from "../../Core/Scripts/Sounds"

// Middle and size of each prepared splat in its own units (cm), ignoring the outer 2% of splats,
// the same measure MemorySplatDecoder.bounds() gives for a live memory. An imported .ply cannot be
// measured in the Lens, so these come from the file (see Docs/PLACES.md). Keyed by asset name.
// How slowly a place fades away once its story is told or the walk there starts.
const FADE_SECONDS = 3

const BOUNDS: {[assetName: string]: number[]} = {
  place_magritte_museum_50k: [-72.0, 22471.2, -45916.0, 49882.6, 32486.3, 42156.0],
  place_fleur_en_papier_dore_50k: [133.8, 73.6, -1214.0, 725.4, 388.4, 1963.1],
  place_greenwich_50k: [79.9, 26.2, -1385.5, 1237.7, 586.8, 2013.6],
  place_pigeon_soldier_50k: [7609.3, 6861.7, -17401.8, 17407.7, 14690.5, 33264.8],
}

// The same recordings as WAV, in the order of the Inspector lists. SPECS did not play the first
// MP3 versions, so if a story's MP3 is not playing one second after its start, its WAV plays instead.
const WAV_STORIES: AudioTrackAsset[] = [
  requireAsset("../Stories/story_magritte_museum.mp3") as AudioTrackAsset,
  requireAsset("../Stories/story_fleur_en_papier_dore.mp3") as AudioTrackAsset,
  requireAsset("../Stories/story_greenwich.mp3") as AudioTrackAsset,
  requireAsset("../Stories/story_pigeon_soldier.mp3") as AudioTrackAsset,
]

@component
export class PlaceStories extends BaseScriptComponent {
  @ui.label('<span style="color: #60A5FA;">PlaceStories – a place splat and its spoken story</span>')
  @ui.separator
  @ui.group_start("References")
  @input
  @hint("The MemoryHandle on MemoryGrab, which shows the place")
  handle: MemoryHandle

  @input
  @hint("Prepared splats of the places, one per place")
  splats: GaussianSplattingAsset[] = []

  @input
  @hint("Story recordings, in the same order as the splats")
  stories: AudioTrackAsset[] = []

  @input
  @hint("Place names for the test buttons and the counts, in the same order as the splats")
  names: string[] = []
  @ui.group_end
  @ui.separator
  @ui.group_start("Settings")
  @input
  @widget(new SliderWidget(0, 15, 0.5))
  @hint("Seconds between the place opening and the voice starting")
  storyDelaySeconds: number = 5

  @input
  @widget(new SliderWidget(0, 1, 0.05))
  @hint("Loudness of the voice, 0 to 1")
  storyVolume: number = 1

  @input
  @hint("Show one test button per place under this object. Switch off when another area opens the places.")
  showTestButtons: boolean = true
  @ui.group_end

  // One player per story, with its track set at start, like the sounds in Core/Sounds.ts.
  private players: (AudioComponent | null)[] = []
  private wavPlayers: (AudioComponent | null)[] = []
  private onWav = false
  private delay: DelayedCallbackEvent
  private check: DelayedCallbackEvent
  private pending = -1
  private playing = -1

  onAwake(): void {
    this.delay = this.createEvent("DelayedCallbackEvent")
    this.delay.bind(() => this.startStory())
    this.check = this.createEvent("DelayedCallbackEvent")
    this.check.bind(() => this.reportStory())
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnDestroyEvent").bind(() => this.stopStory())
  }

  private onStart(): void {
    if (!this.handle) {
      print("PlaceStories: wire Handle.")
      return
    }
    this.buildPlayers()
    if (this.showTestButtons) this.buildTestButtons()
    // Area C's sky dove asks for a place when the wearer takes its picture (storyboard 14).
    const onPlace = (e: PlaceRequestedArgs) => {
      if (!this.openPlaceByName(e.place, e.storyDelaySeconds)) print(`PlaceStories: no place called ${e.place}.`)
    }
    GameBus.placeRequested.add(onPlace, true) // Places sits outside the area Restart rebuilds
    // Area C: the walk to the place starts, so the place view is over.
    const onDone = () => {
      if (this.handle) {
        Sounds.play("memory_fade", this.handle.getSceneObject())
        this.handle.fadeOut(FADE_SECONDS)
      }
    }
    GameBus.placeDone.add(onDone, true)
    this.createEvent("OnDestroyEvent").bind(() => {
      GameBus.placeRequested.remove(onPlace)
      GameBus.placeDone.remove(onDone)
    })
  }

  /** Opens place number index: shows its splat now and starts its story after storyDelaySeconds. */
  public openPlace(index: number, storyDelay: number = -1): void {
    const wait = storyDelay >= 0 ? storyDelay : this.storyDelaySeconds
    const splat = this.splats[index]
    if (!splat) {
      print(`PlaceStories: no place ${index}.`)
      return
    }
    this.stopStory()
    Sounds.play("place_appear", this.handle ? this.handle.getSceneObject() : null)
    const b = BOUNDS[splat.name]
    if (b) {
      this.handle.showMemory(splat, {center: new vec3(b[0], b[1], b[2]), size: new vec3(b[3], b[4], b[5])} as MemoryBounds)
    } else {
      print(`PlaceStories: no size known for ${splat.name}, so it is shown as it is.`)
      this.handle.showMemory(splat, {center: vec3.zero(), size: new vec3(100, 100, 100)} as MemoryBounds)
    }
    this.count("place_opened", index)
    if (this.stories[index]) {
      this.pending = index
      this.delay.reset(Math.max(0, wait))
    }
    print(`PlaceStories: opened ${this.nameOf(index)}; story in ${wait}s.`)
  }

  /** Opens the place whose name contains the given text (case does not matter). False if none does. */
  public openPlaceByName(name: string, storyDelay: number = -1): boolean {
    const wanted = name.toLowerCase()
    for (let i = 0; i < this.splats.length; i++) {
      if (this.nameOf(i).toLowerCase().indexOf(wanted) >= 0) {
        this.openPlace(i, storyDelay)
        return true
      }
    }
    return false
  }

  /** Stops the voice, and a story that is still waiting to start. */
  public stopStory(): void {
    this.pending = -1
    this.playing = -1
    for (const player of this.players.concat(this.wavPlayers)) {
      try {
        if (player && (player.isPlaying() || player.isPaused())) player.stop(false)
      } catch (e) {
        // a player that never started has nothing to stop
      }
    }
  }

  private buildPlayers(): void {
    for (let i = 0; i < this.stories.length; i++) {
      this.players.push(this.makePlayer(`Story_${i}`, this.stories[i]))
      this.wavPlayers.push(this.makePlayer(`StoryWav_${i}`, WAV_STORIES[i]))
    }
    print(`PlaceStories: ${this.players.filter((p) => p !== null).length} story players ready.`)
  }

  private makePlayer(name: string, track: AudioTrackAsset): AudioComponent | null {
    if (!track || isNull(track)) return null
    const host = global.scene.createSceneObject(name)
    host.setParent(this.sceneObject)
    const player = host.createComponent("Component.AudioComponent") as AudioComponent
    player.audioTrack = track
    player.volume = this.storyVolume
    try {
      player.playbackMode = Audio.PlaybackMode.LowLatency
    } catch (e) {
      print("PlaceStories: low-latency mode not available: " + e)
    }
    player.setOnFinish(() => this.onStoryFinished())
    return player
  }

  /** One second after a story starts: says whether the voice is really playing; if not, plays the WAV. */
  private reportStory(): void {
    const index = this.playing
    if (index < 0) return
    const player = this.onWav ? this.wavPlayers[index] : this.players[index]
    if (!player) return
    let playing = false
    try {
      playing = player.isPlaying()
      print(
        `PlaceStories: voice check for ${this.nameOf(index)} (${this.onWav ? "wav" : "mp3"}): playing=${playing}, ` +
          `at ${player.position.toFixed(1)}s of ${player.duration.toFixed(1)}s, volume ${player.volume}.`
      )
    } catch (e) {
      print("PlaceStories: voice check failed: " + e)
    }
    if (playing || this.onWav) return
    const wav = this.wavPlayers[index]
    if (!wav) return
    try {
      wav.volume = this.storyVolume
      wav.play(1)
      this.onWav = true
      this.check.reset(1)
      print(`PlaceStories: the mp3 is not playing, so the wav of ${this.nameOf(index)} plays instead.`)
    } catch (e) {
      print(`PlaceStories: the wav of ${this.nameOf(index)} could not start: ${e}`)
    }
  }

  private startStory(): void {
    // A DelayedCallbackEvent cannot be cancelled, so a stopped or replaced story leaves pending at -1.
    const index = this.pending
    this.pending = -1
    const player = this.players[index]
    if (index < 0 || !player) return
    try {
      player.volume = this.storyVolume
      player.play(1)
    } catch (e) {
      print(`PlaceStories: the story of ${this.nameOf(index)} could not start: ${e}`)
      return
    }
    this.playing = index
    this.onWav = false
    this.count("story_started", index)
    this.check.reset(1)
    print(`PlaceStories: telling the story of ${this.nameOf(index)}.`)
  }

  private onStoryFinished(): void {
    if (this.playing < 0) return
    this.count("story_finished", this.playing)
    this.playing = -1
    // The story is told: the place fades away slowly (or when the walk starts, if that is first).
    if (this.handle) this.handle.fadeOut(FADE_SECONDS)
  }

  private nameOf(index: number): string {
    return this.names[index] || (this.splats[index] ? this.splats[index].name : `place ${index}`)
  }

  /** Counts on the device, kept across restarts. No personal data. Read with getCounts(). */
  private count(event: string, index: number): void {
    try {
      const store = global.persistentStorageSystem.store
      const key = `places_${event}_${this.nameOf(index).toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
      store.putInt(key, store.getInt(key) + 1)
    } catch (e) {
      print("PlaceStories: could not save a count: " + e)
    }
  }

  /** Counts per place: how often it was opened, and how often its story started and finished. */
  public getCounts(): {[key: string]: number} {
    const out: {[key: string]: number} = {}
    const store = global.persistentStorageSystem.store
    for (let i = 0; i < this.splats.length; i++) {
      const slug = this.nameOf(i).toLowerCase().replace(/[^a-z0-9]+/g, "_")
      for (const event of ["place_opened", "story_started", "story_finished"]) {
        out[`${event}_${slug}`] = store.getInt(`places_${event}_${slug}`)
      }
    }
    return out
  }

  private buildTestButtons(): void {
    for (let i = 0; i < this.splats.length; i++) {
      const host = global.scene.createSceneObject(`PlaceButton_${i}`)
      host.setParent(this.sceneObject)
      host.layer = this.sceneObject.layer
      host.getTransform().setLocalPosition(new vec3(0, -4.2 * i, 0))
      const button = host.createComponent(Button.getTypeName()) as Button
      button.setVariant({theme: "System3", shape: "Capsule", style: "Secondary"})
      button.size = new vec3(14, 3.4, 1)
      button.initialize()
      addContentToElement(host, {text: this.nameOf(i), textSize: 32})
      const index = i
      button.onTriggerUp.add(() => this.openPlace(index))
    }
    print(`PlaceStories: ${this.splats.length} test buttons. Counts so far: ${JSON.stringify(this.getCounts())}`)
  }
}
