// MemoryPhoto.ts
// Takes one still photo with the SPECS camera, for turning into a memory. Still capture works on
// the glasses only; in the Lens Studio Preview capture() returns null and callers use a test photo.
// The capture session starts on first use (the first photo includes the camera warming up) and is
// kept for the next photo. Also reports the camera's horizontal field of view, which the memories
// server needs to give the memory its real size.

export type CapturedPhoto = { texture: Texture; fovDeg: number | null; width: number; height: number }

export class MemoryPhoto {
  private cameraModule: CameraModule = require("LensStudio:CameraModule")
  private session: CameraModule.CaptureSession | null = null
  private location: string = ""

  /** Starts the camera early so the first photo is quicker. Safe to call more than once. */
  prepare(): boolean {
    if (this.session) return true
    if (global.deviceInfoSystem.isEditor()) return false
    try {
      let stream: CameraModule.StreamInfo | undefined
      for (const camera of this.cameraModule.getCameras()) {
        stream = camera.getStreams().find((s) => s.operation === CameraModule.Operation.Capture)
        if (stream) {
          this.location = String(camera.location)
          break
        }
      }
      if (!stream) {
        print("MemoryPhoto: no camera supports still photos")
        return false
      }
      const config = new CameraModule.StreamConfig()
      config.stream = stream
      const session = this.cameraModule.createCaptureSession()
      if (session.start(config) !== CameraModule.Result.Success) {
        print("MemoryPhoto: the camera did not start")
        return false
      }
      this.session = session
      return true
    } catch (e) {
      print("MemoryPhoto: camera error " + e)
      return false
    }
  }

  /** Takes one photo. Returns null in the Preview or when the camera fails. */
  async capture(): Promise<CapturedPhoto | null> {
    if (!this.prepare() || !this.session) return null
    try {
      const frame = await this.session.capture()
      if (!frame.texture) return null
      return { texture: frame.texture, fovDeg: this.fieldOfView(), width: frame.width, height: frame.height }
    } catch (e) {
      print("MemoryPhoto: capture failed " + e)
      return null
    }
  }

  stop(): void {
    if (this.session) this.session.stop()
    this.session = null
  }

  /** Horizontal field of view in degrees, from the colour camera's calibration. */
  private fieldOfView(): number | null {
    try {
      const id = this.location === String(CameraModule.CameraLocation.Left)
        ? CameraModule.CameraId.Left_Color
        : CameraModule.CameraId.Right_Color
      const cam = global.deviceInfoSystem.getTrackingCameraForId(id)
      if (!cam || cam.focalLength.x <= 0) return null
      return (2 * Math.atan(cam.resolution.x / (2 * cam.focalLength.x)) * 180) / Math.PI
    } catch (e) {
      return null
    }
  }
}
