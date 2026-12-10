// A small step count, on from the start of the experience.
//
// Each footprint the trail puts down is one step. The count sits low in the
// view, starts at "0 steps", follows the head softly and goes up as the
// wearer walks. With hideWhenStill on it instead appears when a step lands
// and fades away a few seconds after the wearer stops. It only reads from
// FootstepTrail.
//
// SPECS displays are additive, so the text fades by its alpha, which reads
// as getting dimmer. Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"

@component
export class StepCounter extends BaseScriptComponent {
  @input
  trail: FootstepTrail

  @input
  @hint("Distance in cm from the eyes to the counter")
  distance: number = 110

  @input
  @hint("How far below the centre of the view the counter sits, as a fraction of the distance")
  below: number = 0.16

  @input
  @hint("Size of the counter text")
  textSize: number = 120

  @input
  @hint("Off: the counter is always on. On: it shows only while walking and fades when the wearer stops")
  hideWhenStill: boolean = false

  @input
  @hint("With hideWhenStill: seconds without a new step before the counter starts to fade")
  holdSeconds: number = 3

  @input
  @hint("Seconds the fade in and the fade out take")
  fadeSeconds: number = 0.8

  @input
  @widget(new ColorWidget())
  textColor: vec4 = new vec4(1, 0.72, 0.1, 1)

  private cameraTransform: Transform | null = null
  private textObject: SceneObject | null = null
  private text: Text | null = null
  private placed = false
  private lastStepAt = -1000
  private shown = 0 // 0 hidden, 1 fully visible

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart() {
    if (!this.trail) {
      print("StepCounter: ERROR trail must be set")
      return
    }
    const camera = this.findCamera()
    if (!camera) {
      print("StepCounter: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = camera.getTransform()

    this.textObject = global.scene.createSceneObject("StepCount")
    this.textObject.setParent(this.getSceneObject()) // removed with this object on a test-menu restart
    this.textObject.layer = this.getSceneObject().layer
    this.text = this.textObject.createComponent("Component.Text") as Text
    this.text.size = this.textSize > 0 ? this.textSize : 120
    this.text.horizontalAlignment = HorizontalAlignment.Center
    this.text.verticalAlignment = VerticalAlignment.Center
    this.text.text = this.label(this.trail.stepCount)
    this.textObject.enabled = false

    this.trail.onStep((position: vec3, stepCount: number) => {
      this.lastStepAt = getTime()
      if (this.text) this.text.text = this.label(stepCount)
    })
  }

  private label(count: number): string {
    return count === 1 ? "1 step" : count + " steps"
  }

  private onUpdate() {
    if (!this.cameraTransform || !this.textObject || !this.text) return

    const fade = this.fadeSeconds > 0.01 ? this.fadeSeconds : 0.01
    const walking = !this.hideWhenStill || getTime() - this.lastStepAt < this.holdSeconds
    const change = getDeltaTime() / fade
    this.shown = Math.max(0, Math.min(1, this.shown + (walking ? change : -change)))

    if (this.shown <= 0) {
      if (this.textObject.enabled) {
        this.textObject.enabled = false
        this.placed = false
      }
      return
    }
    this.textObject.enabled = true

    const eased = this.shown * this.shown * (3 - 2 * this.shown)
    const c = this.textColor
    this.text.textFill.color = new vec4(c.x, c.y, c.z, c.w * eased)

    // Low in the view, trailing the head softly.
    const head = this.cameraTransform.getWorldPosition()
    const look = this.cameraTransform.forward.uniformScale(-1)
    const up = this.cameraTransform.up
    const distance = this.distance > 0 ? this.distance : 110
    const target = head.add(look.uniformScale(distance)).sub(up.uniformScale(distance * this.below))

    const transform = this.textObject.getTransform()
    let position = target
    if (this.placed) {
      const t = 1 - Math.exp(-6 * getDeltaTime())
      position = vec3.lerp(transform.getWorldPosition(), target, t)
    }
    this.placed = true
    transform.setWorldPosition(position)
    transform.setWorldRotation(quat.lookAt(head.sub(position).normalize(), up))
  }

  // The enabled perspective camera, which on SPECS is the wearer's head.
  private findCamera(): SceneObject | null {
    const search = (object: SceneObject): SceneObject | null => {
      if (!object.enabled) return null
      const camera = object.getComponent("Component.Camera")
      if (camera && camera.enabled && camera.type === Camera.Type.Perspective) return object
      for (let i = 0; i < object.getChildrenCount(); i++) {
        const found = search(object.getChild(i))
        if (found) return found
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const found = search(global.scene.getRootObject(i))
      if (found) return found
    }
    return null
  }
}
