/**
 * Growth slider: 0 = baby, 1 = adult.
 *  - Baby blend shape: full at 0, off at 1 (linear)
 *  - Size: babyScale -> 1x the starting scale (with ease out)
 *  - Material "Age" parameter: switches quickly early on, between colorStart and colorEnd
 * Only writes when Growth changes, so Inspector sliders still work otherwise.
 */
@component
export class PigeonGrowth extends BaseScriptComponent {
    @input
    @hint("RenderMeshVisual that has the Baby blend shape and Pigeon_Mat")
    meshVisual: RenderMeshVisual

    @input shapeName: string = "Baby"

    @input
    @widget(new SliderWidget(0, 1, 0.01))
    @hint("0 = baby, 1 = adult")
    growth: number = 1

    @input
    @hint("Size of the baby relative to the adult")
    babyScale: number = 0.5

    @input
    @widget(new SliderWidget(0, 1, 0.01))
    @hint("Ease the size change (0 = linear, 1 = grows faster early)")
    easeOut: number = 0.4

    @ui.separator
    @input
    @hint("Script name of the Age parameter in the material")
    ageParameter: string = "Tweak_N52"

    @input
    @widget(new SliderWidget(0, 1, 0.01))
    @hint("Growth at which the colour starts changing")
    colorStart: number = 0.15

    @input
    @widget(new SliderWidget(0, 1, 0.01))
    @hint("Growth at which the colour is fully adult")
    colorEnd: number = 0.35

    @input
    @hint("Give this pigeon its own copy of the material (needed when several pigeons have different ages)")
    cloneMaterial: boolean = true

    private adultScale: vec3
    private pass: Pass
    private last = -1

    onAwake() {
        this.adultScale = this.getTransform().getLocalScale()
        if (this.meshVisual) {
            if (this.cloneMaterial) { this.meshVisual.mainMaterial = this.meshVisual.mainMaterial.clone() }
            this.pass = this.meshVisual.mainMaterial.mainPass
        }
        this.createEvent("UpdateEvent").bind(() => this.apply())
        this.apply()
    }

    /** Call from other scripts, e.g. to animate growth over time. */
    setGrowth(g: number) { this.growth = g }

    private smooth(a: number, b: number, x: number): number {
        if (b <= a) { return x >= b ? 1 : 0 }
        const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
        return t * t * (3 - 2 * t)
    }

    private apply() {
        const g = Math.min(1, Math.max(0, this.growth))
        if (g === this.last) { return }
        this.last = g
        const eased = g + this.easeOut * (1 - (1 - g) * (1 - g) - g)
        const s = this.babyScale + (1 - this.babyScale) * eased
        this.getTransform().setLocalScale(this.adultScale.uniformScale(s))
        if (this.meshVisual) { this.meshVisual.setBlendShapeWeight(this.shapeName, 1 - g) }
        if (this.pass) { (this.pass as any)[this.ageParameter] = this.smooth(this.colorStart, this.colorEnd, g) }
    }
}
