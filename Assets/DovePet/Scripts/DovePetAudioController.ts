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
 *  - ambienceTrack (optional) loops quietly for as long as the area exists.
 *  - Crack, pop, sparkle and chirp are spatial: setListener(camera) puts an
 *    AudioListener on the camera (only if it has none, and removes it again when
 *    the area goes away), and setSourcePosition(fn) makes those sounds follow the
 *    egg or the dove, so a dove on your left is heard on your left.
 *  - No UI, no requireAsset.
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
    @allowUndefined
    @hint("Background ambience that loops while the area is open")
    ambienceTrack: AudioTrackAsset;

    @input
    @widget(new SliderWidget(0, 1, 0.05))
    ambienceVolume: number = 0.35;

    @input
    @hint("Hear the egg and the dove from where they are (needs an Audio Listener on the camera; added if missing)")
    spatialSfx: boolean = true;

    @input
    @widget(new SliderWidget(0, 1, 0.05))
    sfxVolume: number = 0.8;

    private selectAudio: AudioComponent | null = null;
    private placeAudio: AudioComponent | null = null;
    private crackAudio: AudioComponent | null = null;
    private chirpAudio: AudioComponent | null = null;
    private popAudio: AudioComponent | null = null;
    private sparkleAudio: AudioComponent | null = null;
    private ambienceAudio: AudioComponent | null = null;
    private spatialObjects: SceneObject[] = [];
    private sourcePosition: (() => vec3 | null) | null = null;
    private addedListener: AudioListenerComponent | null = null;

    onAwake(): void {
        this.sfxVolume = DovePetAudioController.clamp01(this.sfxVolume);

        const missing: string[] = [];
        this.selectAudio = this.createAudio("Select", this.eggSelectTrack, missing, false);
        this.placeAudio = this.createAudio("Place", this.eggPlaceTrack, missing, false);
        this.crackAudio = this.createAudio("Crack", this.eggCrackTrack, missing, true);
        this.popAudio = this.createAudio("HatchPop", this.hatchPopTrack, missing, true);
        this.sparkleAudio = this.createAudio("HatchSparkle", this.hatchSparkleTrack, missing, true);
        this.chirpAudio = this.createAudio("Chirp", this.hatchChirpTrack, missing, true);
        this.createAmbience();

        this.createEvent("UpdateEvent").bind(() => this.followSource());
        this.createEvent("OnDestroyEvent").bind(() => this.cleanUp());

        if (missing.length > 0) {
            print("[DovePetAudioController] info: SFX tracks not assigned (silent no-op): " + missing.join(", "));
        }
    }

    /** The camera: spatial sounds are heard relative to it. Adds an AudioListener if it has none. */
    setListener(camera: SceneObject | null): void {
        if (!this.spatialSfx || !camera || isNull(camera)) {
            return;
        }
        try {
            if (camera.getComponent("Component.AudioListenerComponent")) {
                return;
            }
            this.addedListener = camera.createComponent("Component.AudioListenerComponent") as AudioListenerComponent;
        } catch (e) {
            print("[DovePetAudioController] Could not add an Audio Listener: " + e);
        }
    }

    /** Where the spatial sounds come from (the egg, then the dove), asked every frame. */
    setSourcePosition(fn: () => vec3 | null): void {
        this.sourcePosition = fn;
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

    private createAudio(name: string, track: AudioTrackAsset, missing: string[], spatial: boolean): AudioComponent | null {
        if (!track) {
            missing.push(name);
            return null;
        }
        const obj = global.scene.createSceneObject("DovePetSfx_" + name);
        obj.setParent(this.getSceneObject());
        const comp = obj.createComponent("Component.AudioComponent") as AudioComponent;
        comp.audioTrack = track;
        comp.volume = this.sfxVolume;
        if (spatial && this.spatialSfx && this.makeSpatial(comp)) {
            this.spatialObjects.push(obj);
            return comp;
        }
        try {
            comp.playbackMode = Audio.PlaybackMode.LowLatency;
        } catch (e) {
            // LowLatency unsupported on this target — keep default playback mode.
        }
        return comp;
    }

    /** Position (left/right/front/back) and distance falloff; no directivity. */
    private makeSpatial(comp: AudioComponent): boolean {
        try {
            const spatial = comp.spatialAudio;
            spatial.enabled = true;
            spatial.positionEffect.enabled = true;
            spatial.distanceEffect.enabled = true;
            spatial.distanceEffect.type = Audio.DistanceCurveType.Logarithm;
            spatial.distanceEffect.minDistance = 30;
            spatial.distanceEffect.maxDistance = 1500;
            spatial.directivityEffect.enabled = false;
            return true;
        } catch (e) {
            print("[DovePetAudioController] Spatial audio unavailable, playing in stereo: " + e);
            return false;
        }
    }

    private createAmbience(): void {
        if (!this.ambienceTrack) {
            return;
        }
        const obj = global.scene.createSceneObject("DovePetAmbience");
        obj.setParent(this.getSceneObject());
        const comp = obj.createComponent("Component.AudioComponent") as AudioComponent;
        comp.audioTrack = this.ambienceTrack;
        comp.volume = DovePetAudioController.clamp01(this.ambienceVolume);
        this.ambienceAudio = comp;
        try {
            comp.play(-1);
        } catch (e) {
            print("[DovePetAudioController] Ambience could not start: " + e);
        }
    }

    private followSource(): void {
        if (!this.sourcePosition || this.spatialObjects.length === 0) {
            return;
        }
        const pos = this.sourcePosition();
        if (pos === null) {
            return;
        }
        for (let i = 0; i < this.spatialObjects.length; i++) {
            this.spatialObjects[i].getTransform().setWorldPosition(pos);
        }
    }

    private cleanUp(): void {
        if (this.ambienceAudio && !isNull(this.ambienceAudio)) {
            try {
                this.ambienceAudio.stop(false);
            } catch (e) {
                // already gone
            }
        }
        if (this.addedListener && !isNull(this.addedListener)) {
            this.addedListener.destroy();
        }
        this.addedListener = null;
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
