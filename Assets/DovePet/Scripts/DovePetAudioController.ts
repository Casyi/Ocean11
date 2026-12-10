/**
 * DovePetAudioController — one-shot SFX playback for the DovePet experience.
 *
 * Contract:
 *  - Lives on the area root, A_Dove.
 *  - Every track @input is optional. Missing tracks are a silent no-op: one info
 *    print in onAwake lists which are missing; play calls never print or throw.
 *  - For each defined track, onAwake creates a child SceneObject
 *    "DovePetSfx_<Name>" carrying its own AudioComponent (LowLatency playback).
 *  - Public API (safe to call from OnStartEvent onward):
 *      playSelect(), playPlace(), playCrack(), playHatch(), playChirp(), setVolume(volume)
 *  - playHatch() is the moment the shell bursts: it plays hatchPopTrack and
 *    hatchSparkleTrack together.
 *  - Nothing loops; every play is play(1). No cross-component calls, no UI,
 *    no requireAsset.
 */
@component
export class DovePetAudioController extends BaseScriptComponent {
    @input
    @allowUndefined
    eggSelectTrack: AudioTrackAsset;

    @input
    @allowUndefined
    eggPlaceTrack: AudioTrackAsset;

    @input
    @allowUndefined
    eggCrackTrack: AudioTrackAsset;

    @input
    @allowUndefined
    @hint("The shell bursts open and the chick comes out")
    hatchPopTrack: AudioTrackAsset;

    @input
    @allowUndefined
    @hint("Magic sparkle that plays with the hatch")
    hatchSparkleTrack: AudioTrackAsset;

    @input
    @allowUndefined
    @hint("Baby bird chirp: after hatching and now and then while it hops")
    hatchChirpTrack: AudioTrackAsset;

    @input
    @widget(new SliderWidget(0, 1, 0.05))
    sfxVolume: number = 0.8;

    private selectAudio: AudioComponent | null = null;
    private placeAudio: AudioComponent | null = null;
    private crackAudio: AudioComponent | null = null;
    private chirpAudio: AudioComponent | null = null;
    private popAudio: AudioComponent | null = null;
    private sparkleAudio: AudioComponent | null = null;

    onAwake(): void {
        this.sfxVolume = DovePetAudioController.clamp01(this.sfxVolume);

        const missing: string[] = [];
        this.selectAudio = this.createAudio("Select", this.eggSelectTrack, missing);
        this.placeAudio = this.createAudio("Place", this.eggPlaceTrack, missing);
        this.crackAudio = this.createAudio("Crack", this.eggCrackTrack, missing);
        this.popAudio = this.createAudio("HatchPop", this.hatchPopTrack, missing);
        this.sparkleAudio = this.createAudio("HatchSparkle", this.hatchSparkleTrack, missing);
        this.chirpAudio = this.createAudio("Chirp", this.hatchChirpTrack, missing);

        if (missing.length > 0) {
            print("[DovePetAudioController] info: SFX tracks not assigned (silent no-op): " + missing.join(", "));
        }
    }

    playSelect(): void {
        this.playOneShot(this.selectAudio);
    }

    playPlace(): void {
        this.playOneShot(this.placeAudio);
    }

    playCrack(): void {
        this.playOneShot(this.crackAudio);
    }

    playChirp(): void {
        this.playOneShot(this.chirpAudio);
    }

    /** The shell bursts: hatch pop and sparkle together. */
    playHatch(): void {
        this.playOneShot(this.popAudio);
        this.playOneShot(this.sparkleAudio);
    }

    setVolume(volume: number): void {
        this.sfxVolume = DovePetAudioController.clamp01(volume);
        const all = [this.selectAudio, this.placeAudio, this.crackAudio, this.popAudio, this.sparkleAudio, this.chirpAudio];
        for (let i = 0; i < all.length; i++) {
            const comp = all[i];
            if (comp) {
                comp.volume = this.sfxVolume;
            }
        }
    }

    private createAudio(name: string, track: AudioTrackAsset, missing: string[]): AudioComponent | null {
        if (!track) {
            missing.push(name);
            return null;
        }
        const obj = global.scene.createSceneObject("DovePetSfx_" + name);
        obj.setParent(this.getSceneObject());
        const comp = obj.createComponent("Component.AudioComponent") as AudioComponent;
        comp.audioTrack = track;
        comp.volume = this.sfxVolume;
        try {
            comp.playbackMode = Audio.PlaybackMode.LowLatency;
        } catch (e) {
            // LowLatency unsupported on this target — keep default playback mode.
        }
        return comp;
    }

    private playOneShot(comp: AudioComponent | null): void {
        if (!comp) {
            return;
        }
        try {
            if (comp.isPlaying()) {
                comp.stop(false);
            }
            comp.play(1);
        } catch (e) {
            // Silent by contract.
        }
    }

    private static clamp01(v: number): number {
        if (typeof v !== "number" || isNaN(v)) {
            return 0.8;
        }
        return Math.max(0, Math.min(1, v));
    }
}
