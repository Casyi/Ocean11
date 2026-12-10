// MemoryClient.ts
// Turns a photo into a splat memory through the memories server on the laptop
// (MemoriesServer/server.py): JPEG-encode, upload, wait while the server converts it, download the
// MSP1 memory, decode it over a few frames and build a GaussianSplattingAsset.
//
// The server address and access key come from Assets/Local/memory-server.json, which git ignores:
//   {"url": "https://some-words.trycloudflare.com", "key": "<MemoriesServer/local/server-key.txt>"}
// Create it on the machine that sends the Lens to SPECS. Without it isConfigured is false and the
// Lens keeps showing its prepared memory.
//
// Usage from any script:  const client = new MemoryClient(this)
//                         const memory = await client.makeMemory(texture, fovDeg, (u) => print(u.status))

import {MemoryBounds, MemorySplatDecoder} from "./MemorySplatDecoder"

export type MemoryStatus =
  | "encoding"
  | "uploading"
  | "queued"
  | "working"
  | "downloading"
  | "decoding"
  | "done"
  | "failed"

export type MemoryUpdate = {status: MemoryStatus; etaSeconds?: number; message?: string}

export type MemoryResult = {
  asset: GaussianSplattingAsset
  bounds: MemoryBounds
  splats: number
  seconds: number
}

type ServerConfig = {url: string; key: string}

export class MemoryClient {
  /** Longest wait for one memory before giving up, in seconds. */
  timeoutSeconds = 180
  /** Seconds between status checks while the server converts the photo. */
  pollSeconds = 2
  /** Milliseconds of decoding per frame. */
  decodeBudgetMs = 4

  private readonly internet: InternetModule = require("LensStudio:InternetModule") as InternetModule
  private readonly config: ServerConfig | null

  constructor(private readonly host: BaseScriptComponent) {
    this.config = MemoryClient.loadConfig()
  }

  get isConfigured(): boolean {
    return this.config !== null
  }

  static loadConfig(): ServerConfig | null {
    let asset: JsonAsset | null = null
    try {
      asset = requireAsset("../../Local/memory-server.json") as JsonAsset
    } catch (e) {
      asset = null
    }
    if (!asset) {
      print("MemoryClient: no Assets/Local/memory-server.json, so the Lens keeps its prepared memory (setup: MemoriesServer/README.md).")
      return null
    }
    try {
      const data = JSON.parse(asset.getString())
      const url = typeof data.url === "string" ? data.url.trim().replace(/\/+$/, "") : ""
      const key = typeof data.key === "string" ? data.key.trim() : ""
      if (!url || !key) {
        print("MemoryClient: memory-server.json has no url and key (a placeholder), so the Lens keeps its prepared memory.")
        return null
      }
      print(`MemoryClient: server configured (${url.replace(/^(https?:\/\/)[^.]+/, "$1...")}, key ${key.length} characters).`)
      return {url, key}
    } catch (e) {
      print("MemoryClient: could not read memory-server.json.")
      return null
    }
  }

  /** Sends one photo and resolves with the finished memory, or rejects with a short reason. */
  async makeMemory(
    photo: Texture,
    fovDeg: number | null,
    onUpdate?: (update: MemoryUpdate) => void
  ): Promise<MemoryResult> {
    if (!this.config) throw new Error("memory server not configured")
    const t0 = Date.now()
    const deadline = t0 + this.timeoutSeconds * 1000
    const report = (update: MemoryUpdate) => {
      if (onUpdate) onUpdate(update)
    }

    report({status: "encoding"})
    const image = await this.encodeJpeg(photo)

    report({status: "uploading"})
    const query = fovDeg && fovDeg > 0 ? `?fov_deg=${fovDeg.toFixed(2)}` : ""
    const created = await this.callJson("POST", `/memories${query}`, JSON.stringify({image}))
    if (created.code !== 202 || !created.body || !created.body.id) {
      throw new Error(`upload refused (${created.code}${created.body && created.body.error ? ": " + created.body.error : ""})`)
    }
    const id: string = created.body.id
    report({status: "queued", etaSeconds: created.body.eta_seconds})

    while (true) {
      if (Date.now() > deadline) throw new Error("timed out")
      await this.wait(this.pollSeconds)
      const state = await this.callJson("GET", `/memories/${id}`, null)
      if (state.code !== 200 || !state.body) throw new Error(`status check failed (${state.code})`)
      if (state.body.status === "done") break
      if (state.body.status === "failed") throw new Error(`conversion failed (${state.body.error || "unknown"})`)
      report({status: state.body.status, etaSeconds: state.body.eta_seconds})
    }

    report({status: "downloading"})
    const response = await this.internet.fetch(this.config.url + `/memories/${id}/splat`, {
      method: "GET",
      headers: this.baseHeaders()
    })
    if (response.status !== 200) throw new Error(`download failed (${response.status})`)
    const bytes = await response.bytes()

    report({status: "decoding"})
    const decoder = new MemorySplatDecoder(bytes)
    while (!decoder.step(this.decodeBudgetMs)) {
      await this.wait(0)
    }
    const asset = decoder.createAsset()
    const result: MemoryResult = {
      asset,
      bounds: decoder.bounds(),
      splats: decoder.count,
      seconds: (Date.now() - t0) / 1000
    }
    report({status: "done", message: `${result.splats} splats in ${result.seconds.toFixed(0)}s`})
    return result
  }

  private encodeJpeg(texture: Texture): Promise<string> {
    return new Promise((resolve, reject) => {
      Base64.encodeTextureAsync(
        texture,
        (encoded) => resolve(encoded),
        () => reject(new Error("could not encode the photo")),
        CompressionQuality.IntermediateQuality,
        EncodingType.Jpg
      )
    })
  }

  // The access key, plus a header that makes ngrok's free addresses skip their "you are visiting"
  // warning page, which would otherwise answer instead of the server. Other tunnels ignore it.
  private baseHeaders(): {[name: string]: string} {
    return {"X-Memory-Key": this.config!.key, "ngrok-skip-browser-warning": "1"}
  }

  private async callJson(method: string, path: string, body: string | null): Promise<{code: number; body: any}> {
    const headers: {[name: string]: string} = this.baseHeaders()
    if (body !== null) headers["Content-Type"] = "application/json"
    const options: any = {method, headers}
    if (body !== null) options.body = body
    const response = await this.internet.fetch(this.config!.url + path, options)
    let parsed: any = null
    try {
      parsed = JSON.parse(await response.text())
    } catch (e) {
      parsed = null
    }
    return {code: response.status, body: parsed}
  }

  /** Waits the given seconds (0 = next frame) using a timer on the host script. */
  private wait(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      const event = this.host.createEvent("DelayedCallbackEvent")
      event.bind(() => {
        this.host.removeEvent(event)
        resolve()
      })
      event.reset(seconds)
    })
  }
}
