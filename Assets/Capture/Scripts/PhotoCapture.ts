// PhotoCapture.ts
// Owns: turning "the user made the photo gesture" into a photo Texture of what the user sees.
//   Keeps a low-res camera stream warm (works in the Lens Studio editor too) and, on device,
//   a high-res still capture session. capture() returns a cropped, downsampled copy
//   (side <= maxSize) for the photo card and for upload. Never blocks: any failure returns demoPhoto.
// @inputs: demo photo (fallback), still-on-device toggle, max output size, crop mode, demo mode.
// Public API: capture(frame, onDone), worldToImage(world), isCameraAvailable().
// Must NOT: find other areas' objects by name, show UI, upload, or keep static/module state.

export interface CaptureResult {
  texture: Texture
  width: number
  height: number
  source: "still" | "frame" | "demo"
  /** Horizontal field of view of THIS (cropped) photo in degrees, or null if unknown. */
  fovDeg: number | null
}

/** Normalized camera-image coords 0..1, (0,0) = top-left. */
export interface ImageRect {
  min: vec2
  max: vec2
}

import { ARSnapshot, ARPixels } from "./ARSnapshot"
import { Head } from "../../Core/Scripts/Head"

interface CaptureJob {
  frame: ImageRect | null
  onDone: (r: CaptureResult) => void
  done: boolean
  /** Source texture to copy pixels from (set once known). */
  src: Texture | null
  srcKind: "still" | "frame"
  /** Wait at least until this frame count before copying (createFromTexture throws right after capture()/inside onNewFrame). */
  copyAfterFrame: number
  /** A still capture is in flight for this job. */
  waitingStill: boolean
  stillDeadline: number
  /** AR layer to blend over the photo (null = camera only). */
  ar: ARPixels | null
  arPending: boolean
}

const STILL_TIMEOUT_S = 3.0
/** The first capture of a fresh session includes pipeline warm-up, so it gets longer. */
const STILL_TIMEOUT_FIRST_S = 6.0
const STREAM_SMALLER_DIM_DEVICE = 720
const STREAM_SMALLER_DIM_EDITOR = 512
/** Stills are requested at roughly this smaller dimension (enough for a 512 crop, cheap to read back). */
const STILL_SMALLER_DIM = 640

/** Blend our AR world into the photo. Off: the photo is the camera picture only. */
const PHOTO_WITH_AR = false

@component
export class PhotoCapture extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Fallback photo; also always used when Demo Mode is on")
  demoPhoto: Texture

  @input
  @hint("On device, use a high-res still capture session (else a copy of the live stream frame)")
  useStillOnDevice: boolean = true

  @input
  @hint("Output side limit in pixels")
  maxSize: number = 512

  @input
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("Center square", "center"),
      new ComboBoxItem("Full frame", "full"),
      new ComboBoxItem("Framed area", "framed")
    ])
  )
  cropMode: string = "center"

  @input
  @hint("Always return the demo photo (no camera)")
  demoMode: boolean = false

  @input
  @allowUndefined
  @hint("Blends our AR world (no UI) into the photo")
  arSnapshot: ARSnapshot

  private cameraModule: CameraModule | null = null
  private cameraId: CameraModule.CameraId = CameraModule.CameraId.Default_Color
  private cameraTexture: Texture | null = null
  private cameraProvider: CameraTextureProvider | null = null
  private frameReg: EventRegistration | null = null
  private hasFrame: boolean = false
  private cameraOk: boolean = false

  private session: CameraModule.CaptureSession | null = null
  private sessionStatusReg: EventRegistration | null = null
  private stillConfig: CameraModule.StreamConfig | null = null
  private stillInFlight: boolean = false
  private sessionCaptures: number = 0
  private lastCropWidthFraction: number = 1

  private deviceCamera: DeviceCamera | null = null
  private headObject: SceneObject | null = null

  private jobs: CaptureJob[] = []
  private frameCount: number = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.setupCamera())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  // ---------------------------------------------------------------- public API

  isCameraAvailable(): boolean {
    return this.cameraOk && this.hasFrame
  }

  /**
   * Produces a photo and calls onDone exactly once (asynchronously, at least one frame later
   * unless the demo photo is returned). frame is only used when cropMode is "framed".
   */
  /**
   * Start (or restart) the still capture session ahead of the shot. The camera service ends an
   * idle session after 60 s, so call this whenever the user can take a photo again.
   */
  prewarm(): void {
    if (this.demoMode || this.isEditor() || !this.useStillOnDevice) return
    try {
      this.ensureSession()
    } catch (e) {
      print("[PhotoCapture] prewarm failed: " + e)
    }
  }

  capture(frame: ImageRect | null, onDone: (r: CaptureResult) => void): void {
    const job: CaptureJob = {
      frame: frame,
      onDone: onDone,
      done: false,
      src: null,
      srcKind: "frame",
      copyAfterFrame: 0,
      waitingStill: false,
      stillDeadline: 0,
      ar: null,
      arPending: false
    }
    if (this.demoMode || !this.isCameraAvailable()) {
      this.finishDemo(job, this.demoMode ? "demo mode" : "camera unavailable")
      return
    }
    try {
      if (this.useStillOnDevice && !this.isEditor() && !this.stillInFlight && this.ensureSession()) {
        this.startStill(job)
      } else {
        this.useStreamFrame(job)
      }
      this.jobs.push(job)
      // No AR layer in the photo (Justin, 11 Dec): it painted the sky hole's clouds over the
      // picture. The photo is what the camera saw.
      if (this.arSnapshot && PHOTO_WITH_AR) {
        job.arPending = true
        this.arSnapshot.snapshot((r: ARPixels | null) => {
          job.ar = r
          job.arPending = false
        })
      }
    } catch (e) {
      this.finishDemo(job, "capture setup failed: " + e)
    }
  }

  /**
   * Projects a world point into normalized camera-image coords (0..1, top-left origin) of the
   * stream camera. world -> device reference space via the inverse world transform of the
   * tracked head (the scene object with the main Camera / DeviceTracking), then
   * DeviceCamera.project() which applies the camera extrinsics (pose) and intrinsics.
   * Returns null when the camera/head is unknown, the point is behind the camera, or on error.
   * Stills come from the same physical camera on device, so the coords apply to them approximately.
   */
  worldToImage(world: vec3): vec2 | null {
    try {
      const cam = this.getDeviceCamera()
      const head = this.getHead()
      if (!cam || !head) return null
      const pDevice = head.getTransform().getInvertedWorldTransform().multiplyPoint(world)
      // Camera space: the device camera looks down -Z (see CameraIntrinsics reference).
      const pCam = cam.pose.inverse().multiplyPoint(pDevice)
      if (pCam.z >= 0) return null
      let uv = cam.project(pDevice)
      // d.ts says project() returns normalized coords; guard against a pixel-space result.
      if (Math.abs(uv.x) > 4 || Math.abs(uv.y) > 4) {
        const res = cam.resolution
        if (res.x <= 0 || res.y <= 0) return null
        uv = new vec2(uv.x / res.x, uv.y / res.y)
      }
      if (!isFinite(uv.x) || !isFinite(uv.y)) return null
      return uv
    } catch (e) {
      return null
    }
  }

  // ---------------------------------------------------------------- camera setup

  private isEditor(): boolean {
    try {
      return global.deviceInfoSystem.isEditor()
    } catch (e) {
      return true
    }
  }

  private setupCamera(): void {
    if (this.demoMode) return
    try {
      this.cameraModule = require("LensStudio:CameraModule") as CameraModule
      const editor = this.isEditor()
      this.cameraId = editor ? CameraModule.CameraId.Default_Color : CameraModule.CameraId.Right_Color
      const request = CameraModule.createCameraRequest()
      request.cameraId = this.cameraId
      request.imageSmallerDimension = editor ? STREAM_SMALLER_DIM_EDITOR : STREAM_SMALLER_DIM_DEVICE
      this.cameraTexture = this.cameraModule.requestCamera(request)
      this.cameraProvider = this.cameraTexture.control as CameraTextureProvider
      this.frameReg = this.cameraProvider.onNewFrame.add(() => {
        this.hasFrame = true
      })
      this.cameraOk = true
    } catch (e) {
      print("[PhotoCapture] camera stream unavailable: " + e)
      this.cameraOk = false
      return
    }
    // Warm up the still pipeline early (first capture pays for warm-up).
    if (this.useStillOnDevice && !this.isEditor()) this.ensureSession()
  }

  /** Starts (or reuses) the still capture session. Returns false if stills are not possible. */
  private ensureSession(): boolean {
    if (this.session) return true
    if (!this.cameraModule) return false
    try {
      const stream = this.pickStillStream()
      if (!stream) {
        print("[PhotoCapture] no still capture stream; using stream frames")
        return false
      }
      const session = this.cameraModule.createCaptureSession()
      let config = this.makeStillConfig(stream, true)
      let result: CameraModule.Result
      try {
        result = session.start(config)
      } catch (e) {
        // Output size rejected: retry at the capability's native size.
        config = this.makeStillConfig(stream, false)
        result = session.start(config)
      }
      if (result !== CameraModule.Result.Success && result !== CameraModule.Result.AlreadyStarted) {
        print("[PhotoCapture] still session start failed: " + result)
        return false
      }
      this.session = session
      this.sessionCaptures = 0
      this.stillConfig = config
      this.sessionStatusReg = session.onStatusChanged.add((status: CameraModule.StreamStatus) => {
        if (status === CameraModule.StreamStatus.Disconnected) this.dropSession(false)
      })
      return true
    } catch (e) {
      print("[PhotoCapture] still session unavailable: " + e)
      return false
    }
  }

  private pickStillStream(): CameraModule.StreamInfo | null {
    const cams = this.cameraModule!.getCameras()
    let best: CameraModule.StreamInfo | null = null
    let bestScore = -1
    for (let i = 0; i < cams.length; i++) {
      const cam = cams[i]
      const streams = cam.getStreams()
      for (let j = 0; j < streams.length; j++) {
        const s = streams[j]
        if (s.operation !== CameraModule.Operation.Capture) continue
        let score = 0
        if (cam.type === CameraModule.CameraType.Rgb) score += 2
        if (cam.location === CameraModule.CameraLocation.Right) score += 1
        if (score > bestScore) {
          best = s
          bestScore = score
        }
      }
    }
    return best
  }

  private makeStillConfig(stream: CameraModule.StreamInfo, limitSize: boolean): CameraModule.StreamConfig {
    const config = new CameraModule.StreamConfig()
    config.stream = stream
    if (limitSize) {
      const small = Math.min(stream.width, stream.height)
      if (small > STILL_SMALLER_DIM) {
        const k = STILL_SMALLER_DIM / small
        const even = (v: number) => Math.max(2, Math.floor((v * k) / 2) * 2)
        config.outputWidth = even(stream.width)
        config.outputHeight = even(stream.height)
      }
    }
    return config
  }

  private dropSession(stop: boolean): void {
    const s = this.session
    if (!s) return
    if (this.sessionStatusReg) {
      try {
        s.onStatusChanged.remove(this.sessionStatusReg)
      } catch (e) {}
    }
    if (stop) {
      try {
        s.stop()
      } catch (e) {}
    }
    this.sessionStatusReg = null
    this.session = null
  }

  // ---------------------------------------------------------------- capture pipeline

  private startStill(job: CaptureJob): void {
    job.waitingStill = true
    job.stillDeadline = getTime() + (this.sessionCaptures === 0 ? STILL_TIMEOUT_FIRST_S : STILL_TIMEOUT_S)
    const session = this.session!
    const promise = session.capture()
    this.stillInFlight = true
    this.sessionCaptures++
    promise
      .then((f: CameraModule.Frame) => {
        this.stillInFlight = false
        if (job.done || !job.waitingStill) return // timed out; the stream frame is used
        job.waitingStill = false
        const tex = f ? f.texture : null
        if (tex) {
          job.src = tex
          job.srcKind = "still"
        } else {
          this.useStreamFrame(job)
        }
        job.copyAfterFrame = this.frameCount + 1
      })
      .catch((e: any) => {
        this.stillInFlight = false
        print("[PhotoCapture] still capture failed, using stream frame: " + e)
        if (job.done || !job.waitingStill) return
        job.waitingStill = false
        this.useStreamFrame(job)
      })
  }

  private useStreamFrame(job: CaptureJob): void {
    job.src = this.cameraTexture
    job.srcKind = "frame"
    job.copyAfterFrame = this.frameCount + 1
  }

  private onUpdate(): void {
    this.frameCount++
    if (this.jobs.length === 0) return
    const job = this.jobs[0]
    if (job.done) {
      this.jobs.shift()
      return
    }
    if (job.waitingStill) {
      if (getTime() < job.stillDeadline) return
      print("[PhotoCapture] still capture timed out, using stream frame")
      job.waitingStill = false
      this.useStreamFrame(job)
    }
    if (!job.src || this.frameCount <= job.copyAfterFrame || job.arPending) return
    this.jobs.shift()
    try {
      const out = this.cropAndScale(job.src, job.frame, job.ar)
      this.finish(job, {
        texture: out,
        width: out.getWidth(),
        height: out.getHeight(),
        source: job.srcKind,
        fovDeg: this.croppedFov()
      })
    } catch (e) {
      this.finishDemo(job, "pixel copy failed: " + e)
    }
  }

  /** Copies src once into CPU-readable pixels, crops per cropMode and nearest-neighbour downsamples. */
  private cropAndScale(src: Texture, frame: ImageRect | null, ar: ARPixels | null = null): Texture {
    let copy: Texture
    try {
      copy = ProceduralTextureProvider.createFromTexture(src)
    } catch (e) {
      copy = ProceduralTextureProvider.createFromTexture(src.copyFrame())
    }
    const provider = copy.control as ProceduralTextureProvider
    const W = copy.getWidth()
    const H = copy.getHeight()
    if (W <= 0 || H <= 0) throw new Error("empty source " + W + "x" + H)

    // Crop rectangle in top-left pixel coords.
    let cx = 0
    let cy = 0
    let cw = W
    let ch = H
    const mode = this.cropMode
    let rect: ImageRect | null = null
    if (mode === "framed" && frame) rect = this.validRect(frame)
    if (mode !== "full") {
      if (rect) {
        const x0 = rect.min.x * W
        const y0 = rect.min.y * H
        const x1 = rect.max.x * W
        const y1 = rect.max.y * H
        const side = Math.min(Math.max(x1 - x0, y1 - y0), W, H)
        const midX = (x0 + x1) / 2
        const midY = (y0 + y1) / 2
        cw = ch = Math.max(1, Math.floor(side))
        cx = Math.floor(Math.min(Math.max(midX - cw / 2, 0), W - cw))
        cy = Math.floor(Math.min(Math.max(midY - ch / 2, 0), H - ch))
      } else {
        const side = Math.min(W, H)
        cw = ch = side
        cx = Math.floor((W - side) / 2)
        cy = Math.floor((H - side) / 2)
      }
    }

    this.lastCropWidthFraction = cw / W

    // Output size: longer side <= maxSize.
    const limit = Math.max(16, Math.floor(this.maxSize > 0 ? this.maxSize : 512))
    const k = Math.min(1, limit / Math.max(cw, ch))
    const ow = Math.max(1, Math.floor(cw * k))
    const oh = Math.max(1, Math.floor(ch * k))

    // getPixels/setPixels regions grow "upward": convert the top-left crop origin to bottom-left.
    const by = H - (cy + ch)
    const srcBuf = new Uint8Array(cw * ch * 4)
    provider.getPixels(cx, by, cw, ch, srcBuf)
    const outBuf = new Uint8Array(ow * oh * 4)
    for (let y = 0; y < oh; y++) {
      const sy = Math.min(ch - 1, Math.floor(((y + 0.5) * ch) / oh))
      const srow = sy * cw * 4
      const orow = y * ow * 4
      for (let x = 0; x < ow; x++) {
        const sx = Math.min(cw - 1, Math.floor(((x + 0.5) * cw) / ow))
        const si = srow + sx * 4
        const oi = orow + x * 4
        if (ar) {
          // Same lens: sample the AR layer at this pixel's place in the full frame (bottom-up rows).
          const ax = Math.min(ar.width - 1, Math.floor(((cx + sx + 0.5) / W) * ar.width))
          const ay = Math.min(ar.height - 1, Math.floor(((by + sy + 0.5) / H) * ar.height))
          const ai = (ay * ar.width + ax) * 4
          const r = ar.pixels[ai]
          const g = ar.pixels[ai + 1]
          const b = ar.pixels[ai + 2]
          // Premultiplied over: additive glows have no alpha, so their brightness counts as cover.
          const cover = Math.min(255, Math.max(ar.pixels[ai + 3], r, g, b)) / 255
          outBuf[oi] = Math.min(255, r + srcBuf[si] * (1 - cover))
          outBuf[oi + 1] = Math.min(255, g + srcBuf[si + 1] * (1 - cover))
          outBuf[oi + 2] = Math.min(255, b + srcBuf[si + 2] * (1 - cover))
        } else {
          outBuf[oi] = srcBuf[si]
          outBuf[oi + 1] = srcBuf[si + 1]
          outBuf[oi + 2] = srcBuf[si + 2]
        }
        outBuf[oi + 3] = 255
      }
    }
    const out = ProceduralTextureProvider.createWithFormat(ow, oh, TextureFormat.RGBA8Unorm)
    ;(out.control as ProceduralTextureProvider).setPixels(0, 0, ow, oh, outBuf)
    return out
  }

  /** Clamps a frame rect to 0..1 and orders it; null if degenerate. */
  private validRect(r: ImageRect): ImageRect | null {
    if (!r || !r.min || !r.max) return null
    const c = (v: number) => Math.min(1, Math.max(0, v))
    const x0 = c(Math.min(r.min.x, r.max.x))
    const x1 = c(Math.max(r.min.x, r.max.x))
    const y0 = c(Math.min(r.min.y, r.max.y))
    const y1 = c(Math.max(r.min.y, r.max.y))
    if (!isFinite(x0 + x1 + y0 + y1) || x1 - x0 < 0.02 || y1 - y0 < 0.02) return null
    return { min: new vec2(x0, y0), max: new vec2(x1, y1) }
  }

  private finish(job: CaptureJob, r: CaptureResult): void {
    if (job.done) return
    job.done = true
    try {
      job.onDone(r)
    } catch (e) {
      print("[PhotoCapture] onDone threw: " + e)
    }
  }

  private finishDemo(job: CaptureJob, why: string): void {
    if (!this.demoMode) print("[PhotoCapture] using demo photo (" + why + ")")
    const t = this.demoPhoto
    let w = 0
    let h = 0
    try {
      if (t) {
        w = t.getWidth()
        h = t.getHeight()
      }
    } catch (e) {}
    this.finish(job, { texture: t, width: w, height: h, source: "demo", fovDeg: null })
  }

  // ---------------------------------------------------------------- helpers

  /** Field of view of a full square crop (the camera's narrower side), degrees, or null. */
  squareFovDeg(): number | null {
    try {
      const cam = this.getDeviceCamera()
      if (!cam || cam.focalLength.x <= 0 || cam.focalLength.y <= 0) return null
      const h = 2 * Math.atan(cam.resolution.x / (2 * cam.focalLength.x))
      const v = 2 * Math.atan(cam.resolution.y / (2 * cam.focalLength.y))
      return (Math.min(h, v) * 180) / Math.PI
    } catch (e) {
      return null
    }
  }

  /** Field of view of the last crop: the camera's horizontal FOV narrowed to the cropped width. */
  private croppedFov(): number | null {
    try {
      const cam = this.getDeviceCamera()
      if (!cam || cam.focalLength.x <= 0 || cam.resolution.x <= 0) return null
      const halfTan = cam.resolution.x / (2 * cam.focalLength.x)
      const f = Math.max(0.01, Math.min(1, this.lastCropWidthFraction))
      return (2 * Math.atan(halfTan * f) * 180) / Math.PI
    } catch (e) {
      return null
    }
  }

  private getDeviceCamera(): DeviceCamera | null {
    if (this.deviceCamera) return this.deviceCamera
    try {
      this.deviceCamera = global.deviceInfoSystem.getTrackingCameraForId(this.cameraId)
    } catch (e) {
      this.deviceCamera = null
    }
    return this.deviceCamera
  }

  /** The tracked head: first root object with a Camera component (same rule as CaptureFlow). */
  private getHead(): SceneObject | null {
    if (this.headObject && !isNull(this.headObject)) return this.headObject
    this.headObject = Head.object()
    return this.headObject
  }

  private cleanup(): void {
    // Pending jobs are dropped without a callback: the caller is being destroyed with us, and
    // answering now would announce a fake (demo) photo during teardown.
    const pending = this.jobs
    this.jobs = []
    for (let i = 0; i < pending.length; i++) pending[i].done = true
    this.dropSession(true)
    if (this.cameraProvider && this.frameReg) {
      try {
        this.cameraProvider.onNewFrame.remove(this.frameReg)
      } catch (e) {}
    }
    this.frameReg = null
    this.cameraProvider = null
    this.cameraTexture = null
    this.cameraOk = false
  }
}
