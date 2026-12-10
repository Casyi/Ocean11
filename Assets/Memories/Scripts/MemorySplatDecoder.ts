// MemorySplatDecoder.ts
// Decodes an MSP1 memory from the memories server (format: MemoriesServer/splat_pack.py) into the
// four Float32Arrays that GaussianSplattingAsset.createFromBuffers takes: positions and scales in
// cm, rotations w x y z, colours r g b a from 0 to 1. step() decodes a slice within a time budget,
// so a 50,000-splat memory is spread over a few frames instead of stalling the Lens.

export type MemoryBounds = {
  /** Middle of the memory, in its own units (cm), ignoring the outer 2% of splats. */
  center: vec3
  /** Size of the memory on each axis, in cm, ignoring the outer 2% of splats. */
  size: vec3
}

const HEADER_BYTES = 48
const BYTES_PER_SPLAT = 17

export class MemorySplatDecoder {
  readonly count: number
  readonly positions: Float32Array
  readonly scales: Float32Array
  readonly rotations: Float32Array
  readonly colors: Float32Array

  private next = 0
  private readonly posQ: Uint16Array
  private readonly sclQ: Uint8Array
  private readonly rotQ: Int8Array
  private readonly colQ: Uint8Array
  private readonly pMin: number[]
  private readonly pStep: number[]
  private readonly scaleTable = new Float32Array(256)
  private readonly unitTable = new Float32Array(256)

  constructor(bytes: Uint8Array) {
    if (bytes.length < HEADER_BYTES) throw new Error("memory too short")
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
    if (magic !== "MSP1") throw new Error("not an MSP1 memory")
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const n = view.getUint32(4, true)
    if (n <= 0 || bytes.length < HEADER_BYTES + BYTES_PER_SPLAT * n) throw new Error("memory truncated")
    this.count = n

    const min = [view.getFloat32(8, true), view.getFloat32(12, true), view.getFloat32(16, true)]
    const max = [view.getFloat32(20, true), view.getFloat32(24, true), view.getFloat32(28, true)]
    const lMin = view.getFloat32(32, true)
    const lMax = view.getFloat32(36, true)
    this.pMin = min
    this.pStep = [0, 1, 2].map((k) => (max[k] - min[k]) / 65535)
    for (let v = 0; v < 256; v++) {
      this.scaleTable[v] = Math.exp(lMin + (v / 255) * (lMax - lMin))
      this.unitTable[v] = v / 255
    }

    const start = bytes.byteOffset + HEADER_BYTES
    // Copy the positions so the 16-bit view is aligned whatever offset the download has.
    this.posQ = new Uint16Array(bytes.buffer.slice(start, start + 6 * n))
    this.sclQ = new Uint8Array(bytes.buffer, start + 6 * n, 3 * n)
    this.rotQ = new Int8Array(bytes.buffer, start + 9 * n, 4 * n)
    this.colQ = new Uint8Array(bytes.buffer, start + 13 * n, 4 * n)

    this.positions = new Float32Array(3 * n)
    this.scales = new Float32Array(3 * n)
    this.rotations = new Float32Array(4 * n)
    this.colors = new Float32Array(4 * n)
  }

  get done(): boolean {
    return this.next >= this.count
  }

  /** Decodes splats until budgetMs has passed. Returns true once every splat is decoded. */
  step(budgetMs: number): boolean {
    const t0 = Date.now()
    while (this.next < this.count) {
      const end = Math.min(this.count, this.next + 2000)
      for (let i = this.next; i < end; i++) {
        const i3 = i * 3
        const i4 = i * 4
        for (let k = 0; k < 3; k++) {
          this.positions[i3 + k] = this.pMin[k] + this.posQ[i3 + k] * this.pStep[k]
          this.scales[i3 + k] = this.scaleTable[this.sclQ[i3 + k]]
        }
        const w = this.rotQ[i4] / 127
        const x = this.rotQ[i4 + 1] / 127
        const y = this.rotQ[i4 + 2] / 127
        const z = this.rotQ[i4 + 3] / 127
        const len = Math.sqrt(w * w + x * x + y * y + z * z)
        if (len > 1e-6) {
          this.rotations[i4] = w / len
          this.rotations[i4 + 1] = x / len
          this.rotations[i4 + 2] = y / len
          this.rotations[i4 + 3] = z / len
        } else {
          this.rotations[i4] = 1
        }
        for (let k = 0; k < 4; k++) this.colors[i4 + k] = this.unitTable[this.colQ[i4 + k]]
      }
      this.next = end
      if (Date.now() - t0 >= budgetMs) break
    }
    return this.done
  }

  /** Builds the splat asset. Call once step() has returned true. */
  createAsset(): GaussianSplattingAsset {
    if (!this.done) throw new Error("decode not finished")
    return GaussianSplattingAsset.createFromBuffers(this.positions, this.scales, this.rotations, this.colors)
  }

  /** Middle and size of the memory from a sample of splats, ignoring the outer 2% on each axis. */
  bounds(): MemoryBounds {
    const stride = Math.max(1, Math.floor(this.count / 4000))
    const axes: number[][] = [[], [], []]
    for (let i = 0; i < this.count; i += stride) {
      for (let k = 0; k < 3; k++) axes[k].push(this.positions[i * 3 + k])
    }
    const lo: number[] = []
    const hi: number[] = []
    for (let k = 0; k < 3; k++) {
      const a = axes[k].sort((p, q) => p - q)
      lo.push(a[Math.floor(a.length * 0.02)])
      hi.push(a[Math.min(a.length - 1, Math.floor(a.length * 0.98))])
    }
    return {
      center: new vec3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2),
      size: new vec3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
    }
  }
}
