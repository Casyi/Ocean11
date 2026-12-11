// GameBus.ts
// Shared: the events between the Lens's systems (hatch, chick, capture, courier, memories).
// Plain TS module, no component. Import it anywhere and add listeners; never look up another
// system's objects by name. (Grew out of area C's CaptureBus; capture events: Docs/CONTRACT_C.md.)

/** Minimal event with add / remove / invoke. */
export class BusEvent<T> {
  private listeners: ((arg: T) => void)[] = []
  private kept: ((arg: T) => void)[] = []
  /** keepOnRestart: for listeners outside the area Restart rebuilds (they are not made again). */
  add(fn: (arg: T) => void, keepOnRestart: boolean = false): (arg: T) => void {
    this.listeners.push(fn)
    if (keepOnRestart) this.kept.push(fn)
    return fn
  }
  /** Restart: drop the listeners of the old, destroyed scripts (the new ones add their own). */
  clearForRestart(): void {
    this.listeners = this.listeners.filter((l) => this.kept.indexOf(l) >= 0)
  }
  remove(fn: (arg: T) => void): void {
    this.listeners = this.listeners.filter((l) => l !== fn)
  }
  hasListeners(): boolean {
    return this.listeners.length > 0
  }
  invoke(arg: T): void {
    const copy = this.listeners.slice()
    for (let i = 0; i < copy.length; i++) {
      try {
        copy[i](arg)
      } catch (e) {
        print("[GameBus] listener error: " + e)
      }
    }
  }
}

export interface PhotoTakenArgs {
  photoId: string
  texture: Texture
  width: number
  height: number
}
/** C asks D to open a place (Justin's PlaceStories.openPlaceByName). position: where C wants it shown. */
export interface PlaceRequestedArgs {
  place: string
  position?: vec3
  /** Seconds before the place's own story starts (default: PlaceStories' Story Delay Seconds). */
  storyDelaySeconds?: number
}

export interface PhotoIdArgs {
  photoId: string
}
export interface CourierReturnedArgs {
  photoId: string
  birdCount: number
}
export interface PhotoCaughtArgs {
  photoId: string
  handPosition: vec3
}
export interface MemoryOpenedArgs {
  photoId: string
  worldPosition: vec3
  worldRotation: quat
  /** Particle mode: an object C keeps at the memory's spot (on the floor, or following the hand).
   *  Parent the splat under it to move with the hand. */
  anchor?: SceneObject
  /** "floor" or "hand" in particle mode; absent in the older reveal modes. */
  landing?: string
}
/**
 * memoryReady: `memory` is set when area C made the memory itself with D's MemoryClient
 * (a MemoryResult: asset, bounds, splats, seconds). D shows it where onMemoryOpened says.
 */
export interface MemoryReadyArgs {
  photoId: string
  memory?: any
}
export interface MemoryFailedArgs {
  photoId: string
  reason: string
}
export interface SfxArgs {
  name: string
  position: vec3
}

/** Area B registers one of these so area C can borrow the pet dove. */
export interface DoveProvider {
  borrow(): SceneObject | null
  release(dove: SceneObject): void
}

/** C asks the pet dove to lead the wearer to a floor spot (null: stop leading and land). */
export interface DoveLeadArgs {
  target: vec3 | null
}

export interface FloorOpenedArgs {
  /** Centre of the hole, on the floor (world, cm). */
  position: vec3
}

export interface HatchSpotArgs {
  position: vec3
  rotation: quat
}

export interface StepArgs {
  /** Where the footprint landed, on the floor (world, cm). */
  position: vec3
  count: number
}

class GameBusImpl {
  // ---- The hatch (FloorCrack sends; the sky dove and the egg follow) ----
  /** The floor has broken open onto the sky. */
  readonly floorOpened = new BusEvent<FloorOpenedArgs>()
  /** B's FirstSteps chose (or moved) the hatch spot on the floor; A stands the egg there. */
  readonly hatchSpotChosen = new BusEvent<HatchSpotArgs>()
  /** B's footprint trail: a step landed on the floor. */
  readonly stepTaken = new BusEvent<StepArgs>()
  /** A: the chick trusts the wearer and follows them now (storyboard step 10). */
  readonly chickFollowing = new BusEvent<void>()
  /** C: the wearer reached the place the carrier dove showed and took a picture there (Act 5): the chick grows. */
  readonly placeVisited = new BusEvent<void>()
  /** C -> A: lead the wearer to target (null: land). */
  readonly doveLead = new BusEvent<DoveLeadArgs>()
  /** C -> A: during the walk the dove keeps the wearer company (true: flies around them, ahead, beside, behind) instead of leading; false: it lands. */
  readonly doveCompanion = new BusEvent<boolean>()
  /** C -> A: at a stop the dove flies off out of sight: the wearer plays there alone. */
  readonly doveAway = new BusEvent<void>()
  /** C -> A: the dove flies back into view and hovers in front of the wearer (to eat the picture). */
  readonly doveBack = new BusEvent<void>()
  /** C -> A: the dove flies back and stands at this spot (e.g. on the bread table) facing the wearer. */
  readonly doveLandOn = new BusEvent<vec3>()
  /** A -> C: while leading, true when the dove stops to wait for the wearer. */
  readonly doveWaiting = new BusEvent<boolean>()
  /** C: the wearer took the picture from the sky dove's beak (storyboard 14): open this place (D). */
  readonly placeRequested = new BusEvent<PlaceRequestedArgs>()
  /** C -> D: the walk to the place starts, so the place view is over: it fades away. */
  readonly placeDone = new BusEvent<void>()
  /** C -> A: the dove ate a picture; grow to this stage (1, 2, 3...). */
  readonly doveGrow = new BusEvent<number>()
  /** A: where the pet dove is now (A sets it when the dove hatches; null before that). */
  dovePosition: (() => vec3 | null) | null = null
  /** Set by C at a stop: the kept picture turns into a sky bird (a memory) instead of feeding the dove. */
  photoToBird = false
  /** The walk's current place (its title), so a photo taken now knows where it was taken. */
  placeTitle = ""

  // ---- Sent by area C ----
  readonly onPhotoTaken = new BusEvent<PhotoTakenArgs>()
  readonly onCourierDeparted = new BusEvent<PhotoIdArgs>()
  readonly onCourierReturned = new BusEvent<CourierReturnedArgs>()
  readonly onPhotoCaught = new BusEvent<PhotoCaughtArgs>()
  readonly onMemoryOpened = new BusEvent<MemoryOpenedArgs>()
  /** The loop ended early (area C destroyed or restarted while the photo was away). */
  readonly onCourierCancelled = new BusEvent<PhotoIdArgs>()
  readonly onSfx = new BusEvent<SfxArgs>()

  // ---- Listened to by area C ----
  readonly memoryStarted = new BusEvent<PhotoIdArgs>() // from D
  readonly memoryReady = new BusEvent<MemoryReadyArgs>() // from D, or from C in "memory" return mode
  readonly memoryFailed = new BusEvent<MemoryFailedArgs>() // from D
  readonly demoStart = new BusEvent<void>() // from E
  readonly forceReturn = new BusEvent<void>() // from E
  /** Starts a photo as if the user made the gesture (E's demo mode, test buttons). */
  readonly requestCapture = new BusEvent<void>()
  /** Opens the memory museum, or closes it (the Museum button on the left hand). */
  readonly museumToggle = new BusEvent<void>()
  /** Hand menu End: skip the rest of the walk and show the ending (the pictures in a half circle). */
  readonly endNow = new BusEvent<void>()

  // ---- Dove borrowing (B) ----
  private provider: DoveProvider | null = null
  setDoveProvider(p: DoveProvider | null): void {
    this.provider = p
  }
  get doveProvider(): DoveProvider | null {
    return this.provider
  }

  // ---- Dove colour (A) ----
  // A calls setDoveTint(colour) when the dove hatches. It is remembered, so area C picks it up
  // even if it starts later; C tints its courier dove the same colour.
  readonly doveTint = new BusEvent<vec4>()
  private tint: vec4 | null = null
  setDoveTint(c: vec4 | null): void {
    this.tint = c
    if (c) this.doveTint.invoke(c)
  }
  get currentDoveTint(): vec4 | null {
    return this.tint
  }
}

export const GameBus = new GameBusImpl()

/** Restart: every bus event forgets the listeners of the scripts being thrown away. */
export function clearBusForRestart(): void {
  const bus = GameBus as any
  for (const k of Object.keys(bus)) {
    const e = bus[k]
    if (e && typeof e.clearForRestart === "function") e.clearForRestart()
  }
  GameBus.dovePosition = null
}
