// ARSnapshot.ts
// Area C, M7: lets the photo include our AR world (dove, floor crack, footsteps, memories ...).
// The Specs RGB camera only sees the real world, so a second scene camera sits where the RGB
// camera is (its pose and lens from DeviceCamera) and renders the AR, without our UI, into a
// hidden transparent texture. It runs only for a moment at the shutter. PhotoCapture blends this
// layer over the camera pixels (premultiplied: AR colour + photo * (1 - AR coverage)).
//
// UI that must stay out of the photo (hint text, buttons, brackets, palette ...) is listed in
// uiRoots; at each snapshot those objects are moved to a private render layer that the main
// camera still draws but the snapshot camera skips.
//
// Public API: snapshot(onDone(pixels | null)), addUiRoot(obj).

export interface ARPixels {
  pixels: Uint8Array
  width: number
  height: number
}

const UI_LAYER_ID = 27

@component
export class ARSnapshot extends BaseScriptComponent {
  @input
  @hint("Put AR content into photos")
  includeAR: boolean = true

  @input
  @allowUndefined
  @hint("Objects (with their children) that never appear in photos: hint text, buttons, brackets ...")
  uiRoots: SceneObject[] = []

  @input
  @hint("Size of the AR layer (longer side, px); it is stretched to the photo")
  layerSize: number = 640

  private mainCam: Camera | null = null
  private camObj: SceneObject | null = null
  private cam: Camera | null = null
  private rt: Texture | null = null
  private uiLayer: LayerSet = LayerSet.fromNumber(UI_LAYER_ID)
  private pending: ((r: ARPixels | null) => void)[] = []
  private framesLeft = -1
  private extraRoots: SceneObject[] = []
  private ready = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.setup())
    this.createEvent("LateUpdateEvent").bind(() => this.update())
  }

  /** Something created at runtime that must stay out of photos (e.g. the palette). */
  addUiRoot(obj: SceneObject): void {
    if (obj && this.extraRoots.indexOf(obj) < 0) this.extraRoots.push(obj)
  }

  /** Renders the AR layer for a couple of frames and returns its pixels (or null). */
  snapshot(onDone: (r: ARPixels | null) => void): void {
    if (!this.includeAR || !this.ready || !this.cam) {
      onDone(null)
      return
    }
    this.pending.push(onDone)
    if (this.framesLeft < 0) {
      this.markUi()
      this.place()
      this.camObj.enabled = true
      this.framesLeft = 2 // render, then read
    }
  }

  private setup(): void {
    try {
      for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
        const o = global.scene.getRootObject(i)
        const c = o.getComponent("Component.Camera") as Camera
        if (c) {
          this.mainCam = c
          break
        }
      }
      if (!this.mainCam) {
        print("[ARSnapshot] no main camera")
        return
      }
      // The main camera keeps drawing the UI layer.
      this.mainCam.renderLayer = this.mainCam.renderLayer.union(this.uiLayer)

      this.rt = global.scene.createRenderTargetTexture()
      const rtc = this.rt.control as RenderTargetProvider
      const lens = this.lens()
      const longSide = Math.max(64, this.layerSize || 640)
      const w = lens.aspect >= 1 ? longSide : Math.round(longSide * lens.aspect)
      const h = lens.aspect >= 1 ? Math.round(longSide / lens.aspect) : longSide
      rtc.resolution = new vec2(w, h)
      rtc.clearColorOption = ClearColorOption.CustomColor
      rtc.clearColor = new vec4(0, 0, 0, 0)

      this.camObj = global.scene.createSceneObject("ARSnapshotCamera")
      this.camObj.setParent(this.mainCam.getSceneObject())
      this.cam = this.camObj.createComponent("Component.Camera") as Camera
      this.cam.devicePropertyUsage = Camera.DeviceProperty.None
      this.cam.type = Camera.Type.Perspective
      this.cam.fov = lens.fovY
      this.cam.aspect = lens.aspect
      this.cam.near = this.mainCam.near
      this.cam.far = this.mainCam.far
      this.cam.renderTarget = this.rt
      this.cam.renderOrder = this.mainCam.renderOrder - 1
      this.cam.renderLayer = this.mainCam.renderLayer.except(this.uiLayer)
      this.camObj.enabled = false
      this.ready = true
      print("[ARSnapshot] ready: " + w + "x" + h + ", fov " + ((lens.fovY * 180) / Math.PI).toFixed(1) + " deg, " + lens.source)
    } catch (e) {
      print("[ARSnapshot] setup failed, photos stay camera-only: " + e)
    }
  }

  /** Vertical FOV (radians) and aspect of the photo camera; the main camera's in the editor. */
  private lens(): { fovY: number; aspect: number; source: string } {
    const dc = this.deviceCamera()
    if (dc) {
      try {
        if (dc.focalLength.y > 0 && dc.resolution.y > 0) {
          return {
            fovY: 2 * Math.atan(dc.resolution.y / (2 * dc.focalLength.y)),
            aspect: (dc.resolution.x / dc.resolution.y) * (dc.focalLength.y / dc.focalLength.x),
            source: "device camera"
          }
        }
      } catch (e) {}
    }
    return { fovY: this.mainCam.fov, aspect: this.mainCam.aspect, source: "main camera" }
  }

  private deviceCamera(): DeviceCamera | null {
    try {
      const editor = global.deviceInfoSystem.isEditor()
      if (editor) return null
      return global.deviceInfoSystem.getTrackingCameraForId(CameraModule.CameraId.Right_Color)
    } catch (e) {
      return null
    }
  }

  /** Puts the snapshot camera where the RGB camera is (pose relative to the tracked head). */
  private place(): void {
    if (!this.camObj) return
    const t = this.camObj.getTransform()
    const dc = this.deviceCamera()
    if (!dc) {
      t.setLocalPosition(vec3.zero())
      t.setLocalRotation(quat.quatIdentity())
      return
    }
    try {
      const pose = dc.pose
      const pos = pose.multiplyPoint(vec3.zero())
      const fwd = pose.multiplyDirection(new vec3(0, 0, -1)).normalize()
      const up = pose.multiplyDirection(new vec3(0, 1, 0)).normalize()
      t.setLocalPosition(pos)
      // A Camera looks down its -Z: point +Z away from the view direction.
      t.setLocalRotation(quat.lookAt(fwd.uniformScale(-1), up))
    } catch (e) {
      t.setLocalPosition(vec3.zero())
      t.setLocalRotation(quat.quatIdentity())
    }
  }

  private markUi(): void {
    const set = (o: SceneObject) => {
      if (!o || isNull(o)) return
      o.layer = this.uiLayer
      for (let i = 0; i < o.getChildrenCount(); i++) set(o.getChild(i))
    }
    for (const r of this.uiRoots || []) set(r)
    for (const r of this.extraRoots) set(r)
  }

  private update(): void {
    if (this.framesLeft < 0) return
    this.framesLeft--
    if (this.framesLeft > 0) return
    this.framesLeft = -1
    let result: ARPixels | null = null
    try {
      const copy = ProceduralTextureProvider.createFromTexture(this.rt)
      const w = copy.getWidth()
      const h = copy.getHeight()
      const buf = new Uint8Array(w * h * 4)
      ;(copy.control as ProceduralTextureProvider).getPixels(0, 0, w, h, buf)
      result = { pixels: buf, width: w, height: h }
    } catch (e) {
      print("[ARSnapshot] read failed: " + e)
    }
    if (this.camObj) this.camObj.enabled = false
    const list = this.pending
    this.pending = []
    for (const fn of list) fn(result)
  }
}
