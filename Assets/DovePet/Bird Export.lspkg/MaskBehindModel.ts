/**
 * Keeps this camera-facing Image behind the model, so a material with
 * depthFunction GreaterEqual only draws where the model covers it.
 * The image keeps the same on-screen size as at its start position.
 */
@component
export class MaskBehindModel extends BaseScriptComponent {
    @input camera: SceneObject
    @input
    @hint("How far behind its start point (in parent units) the image is pushed, away from the camera. Use about the model's radius.")
    depthOffset: number = 12

    private center: vec3
    private baseScale: vec3

    onAwake() {
        const t = this.sceneObject.getTransform()
        this.center = t.getLocalPosition()
        this.baseScale = t.getLocalScale()
        this.createEvent("LateUpdateEvent").bind(() => this.place())
    }

    private place() {
        const t = this.sceneObject.getTransform()
        const parent = this.sceneObject.getParent()
        if (!parent || !this.camera) { return }
        const pt = parent.getTransform()
        const centerW = pt.getWorldTransform().multiplyPoint(this.center)
        const camW = this.camera.getTransform().getWorldPosition()
        const toCenter = centerW.sub(camW)
        const dist = toCenter.length
        if (dist < 1e-4) { return }
        const s = pt.getWorldScale().x
        const offset = this.depthOffset * s
        t.setWorldPosition(centerW.add(toCenter.normalize().uniformScale(offset)))
        t.setLocalScale(this.baseScale.uniformScale((dist + offset) / dist))
    }
}
