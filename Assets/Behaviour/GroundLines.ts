// Glowing cracks in the floor, as geometry. Shared by FootstepTrail (the
// cracks under each step) and FloorCrack (the big crack the floor breaks
// open along).
//
// A crack is a set of jagged lines. Each line is drawn as a thin flat strip
// with a bright core and a soft glow either side, and, if wanted, a low
// curtain of light standing up out of it. Everything is meant for an additive
// material: black adds nothing, so the strips have no visible edges.
//
// Lines open over time. Every point on a line knows how far it is from where
// the crack started, and setReveal(distance) opens the crack up to there.
//
// Not a component: nothing to add to the scene. Units are centimetres.

/** One point on a crack line, in the local space of the object that draws it. */
export type LineNode = {
  x: number
  z: number
  /** Distance from where the crack starts, along the crack. It opens in this order. */
  d: number
  /** Half the width of the glowing strip here. */
  w: number
  /** How high the light stands up out of the crack here. 0 for none. */
  h: number
}

export type Line = {
  nodes: LineNode[]
  /** True if the last node joins back to the first. */
  closed: boolean
}

const TEX = 32
const FLAT_V = 0.25 // the texture's lower half: brightness across a crack
const LIGHT_V = 0.75 // its upper half: brightness up a curtain of light

function smooth(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

/** A small repeatable random number source, so a crack can be the same every time. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The texture every crack strip uses, white on black. Lower half: a bright
 * core in the middle with glow falling away to black at both sides. Upper
 * half: light that is brightest at the left and fades out to the right, for
 * the curtains.
 */
export function buildLineTexture(): Texture | null {
  try {
    const texture = ProceduralTextureProvider.createWithFormat(TEX, TEX, TextureFormat.RGBA8Unorm)
    const data = new Uint8Array(TEX * TEX * 4)
    for (let row = 0; row < TEX; row++) {
      for (let column = 0; column < TEX; column++) {
        const u = (column + 0.5) / TEX
        let value: number
        if (row < TEX / 2) {
          const side = Math.abs(u - 0.5) * 2 // 0 in the middle, 1 at the edge
          const core = Math.exp(-(side / 0.2) * (side / 0.2))
          const glow = 0.32 * (1 - side) * (1 - side)
          value = Math.min(1, core + glow) * smooth((1 - side) / 0.12)
        } else {
          value = 0.34 * Math.pow(1 - u, 1.6) * smooth(u / 0.08)
        }
        const i = (row * TEX + column) * 4
        data[i] = data[i + 1] = data[i + 2] = Math.round(255 * value)
        data[i + 3] = 255
      }
    }
    ;(texture.control as ProceduralTextureProvider).setPixels(0, 0, TEX, TEX, data)
    return texture
  } catch (e) {
    print("GroundLines: could not draw the crack texture (" + e + ")")
    return null
  }
}

/**
 * Adds one jagged crack running out from a point, and now and then a smaller
 * one splitting off it.
 */
export function addBranch(
  lines: Line[],
  random: () => number,
  x: number,
  z: number,
  angle: number,
  length: number,
  width: number,
  light: number,
  startDistance: number = 0,
  depth: number = 0
) {
  const stride = 4.5
  const count = Math.max(2, Math.round(length / stride))
  const nodes: LineNode[] = []
  let wander = 0
  let d = startDistance
  for (let i = 0; i <= count; i++) {
    const along = i / count
    const taper = Math.pow(1 - along, 0.7) // thins to nothing at the tip
    nodes.push({ x: x, z: z, d: d, w: width * (0.25 + 0.75 * taper) * (i === count ? 0 : 1), h: light * taper * (0.5 + random()) })
    if (i === count) break
    wander = wander * 0.5 + (random() - 0.5) * 1.3
    const heading = angle + wander
    x += Math.sin(heading) * stride
    z += Math.cos(heading) * stride
    d += stride
    if (depth < 1 && i > 0 && i < count - 1 && random() < 0.3) {
      const side = random() < 0.5 ? -1 : 1
      addBranch(lines, random, x, z, heading + side * (0.6 + random() * 0.7), length * (1 - along) * 0.7, width * 0.65, light * 0.6, d, depth + 1)
    }
  }
  lines.push({ nodes: nodes, closed: false })
}

/** Adds one jagged crack from one point to another, widest in the middle. */
export function addLink(
  lines: Line[],
  random: () => number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  light: number,
  startDistance: number = 0
) {
  const dx = x1 - x0
  const dz = z1 - z0
  const length = Math.sqrt(dx * dx + dz * dz)
  if (length < 1) return
  const count = Math.max(2, Math.round(length / 5))
  const sideX = dz / length
  const sideZ = -dx / length
  const nodes: LineNode[] = []
  for (let i = 0; i <= count; i++) {
    const along = i / count
    const bulge = Math.sin(Math.PI * along) // 0 at both ends
    const off = (random() - 0.5) * 2 * Math.min(6, length * 0.12) * bulge
    nodes.push({
      x: x0 + dx * along + sideX * off,
      z: z0 + dz * along + sideZ * off,
      d: startDistance + length * along,
      w: width * (0.55 + 0.45 * bulge),
      h: light * (0.4 + 0.6 * bulge) * (0.5 + random())
    })
  }
  lines.push({ nodes: nodes, closed: false })
}

/** The mesh for a set of crack lines. Starts closed: call setReveal to open it. */
export class LineMesh {
  /** The farthest any line reaches from where the crack starts. */
  readonly reach: number

  private builder: MeshBuilder
  private lines: Line[]
  private withLight = false

  constructor(lines: Line[]) {
    this.lines = lines
    let reach = 0
    for (let l = 0; l < lines.length; l++) {
      const nodes = lines[l].nodes
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].d > reach) reach = nodes[i].d
        if (nodes[i].h > 0) this.withLight = true
      }
    }
    this.reach = reach

    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    this.builder.topology = MeshTopology.Triangles
    this.builder.indexType = MeshIndexType.UInt16

    const per = this.withLight ? 4 : 2
    let first = 0
    for (let l = 0; l < lines.length; l++) {
      const line = lines[l]
      const count = line.nodes.length
      for (let i = 0; i < count; i++) {
        const node = line.nodes[i]
        // Closed, to begin with: every strip has no width and no height.
        this.builder.appendVerticesInterleaved([node.x, 0, node.z, 0, 1, 0, 0, FLAT_V, node.x, 0, node.z, 0, 1, 0, 1, FLAT_V])
        if (this.withLight) {
          this.builder.appendVerticesInterleaved([node.x, 0, node.z, 0, 1, 0, 0.05, LIGHT_V, node.x, 0, node.z, 0, 1, 0, 0.97, LIGHT_V])
        }
      }
      const segments = line.closed ? count : count - 1
      for (let i = 0; i < segments; i++) {
        const a = first + i * per
        const b = first + ((i + 1) % count) * per
        // Both ways round, so each face shows from either side.
        this.builder.appendIndices([a, a + 1, b + 1, a, b + 1, b, a, b + 1, a + 1, a, b, b + 1])
        if (this.withLight) {
          this.builder.appendIndices([a + 2, b + 2, b + 3, a + 2, b + 3, a + 3, a + 2, b + 3, b + 2, a + 2, a + 3, b + 3])
        }
      }
      first += count * per
    }
    this.builder.updateMesh()
  }

  getMesh(): RenderMesh {
    return this.builder.getMesh()
  }

  /**
   * Opens the crack as far as `distance` from its start. The last `edge` cm
   * before that are still opening, so the crack has a pointed tip as it runs.
   * Pass a distance of reach + edge or more to open it completely.
   * `light` scales the curtains of light, 0 to 1.
   */
  setReveal(distance: number, edge: number = 6, light: number = 1) {
    const per = this.withLight ? 4 : 2
    let first = 0
    for (let l = 0; l < this.lines.length; l++) {
      const line = this.lines[l]
      const nodes = line.nodes
      const count = nodes.length
      for (let i = 0; i < count; i++) {
        const node = nodes[i]
        const open = smooth((distance - node.d) / Math.max(edge, 0.01))
        // Across the line: square to the direction between its neighbours.
        const before = nodes[line.closed ? (i + count - 1) % count : Math.max(i - 1, 0)]
        const after = nodes[line.closed ? (i + 1) % count : Math.min(i + 1, count - 1)]
        let tx = after.x - before.x
        let tz = after.z - before.z
        const length = Math.sqrt(tx * tx + tz * tz)
        if (length > 0.0001) {
          tx /= length
          tz /= length
        } else {
          tx = 1
          tz = 0
        }
        const w = node.w * open
        const index = first + i * per
        this.builder.setVertexInterleaved(index, [node.x + tz * w, 0, node.z - tx * w, 0, 1, 0, 0, FLAT_V])
        this.builder.setVertexInterleaved(index + 1, [node.x - tz * w, 0, node.z + tx * w, 0, 1, 0, 1, FLAT_V])
        if (this.withLight) {
          this.builder.setVertexInterleaved(index + 3, [node.x, node.h * open * light, node.z, 0, 1, 0, 0.97, LIGHT_V])
        }
      }
      first += count * per
    }
    this.builder.updateMesh()
  }
}
