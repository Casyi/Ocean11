// PlaceGuide.ts
// W Walk area: guides the wearer to a place and tells them when they are there
// (storyboard steps 18 and 19: "walk to the place", "You're here. Take a picture.").
//
// The guiding itself is Snap's Navigation Kit: its NavigationDataComponent keeps the places and
// the wearer's GPS position, and its AR Navigation prefab shows the arrow, the place name and
// the distance. The arrow points straight at the place; it does not follow streets.
//
// What this script adds:
// - the list of places (name, latitude, longitude), editable in the Inspector;
// - the camera for the kit. A prefab cannot point at the scene's camera, and the kit needs a
//   Camera at start, so the prefab holds a stand-in Camera that is switched off and that this
//   script keeps on top of the real camera;
// - one line of text: "Finding the sky…" until there is a GPS fix, and the arrival line;
// - a test walk for the Preview, which has no GPS: it puts the wearer some metres from the
//   place, and after a few seconds at the place.
//
// Other areas can call guideTo(index) or guideToNext(), and listen to onArrived.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {EditableUserPosition} from "NavigationKit.lspkg/NavigationDataComponent/EditableUserPosition"
import {GeoLocationPlace} from "NavigationKit.lspkg/NavigationDataComponent/GeoLocationPlace"
import {NavigationDataComponent} from "NavigationKit.lspkg/NavigationDataComponent/NavigationDataComponent"
import {convertToNumber} from "NavigationKit.lspkg/NavigationDataComponent/NavigationUtils"
import {Place} from "NavigationKit.lspkg/NavigationDataComponent/Place"
import {UserPositionStatus} from "NavigationKit.lspkg/NavigationDataComponent/UserPosition"

const TAG = "PlaceGuide: "
const METRES_PER_DEGREE_LATITUDE = 111320
const START_DELAY = 0.2 // the kit's arrow starts listening in its own OnStart, so wait one beat

@component
export class PlaceGuide extends BaseScriptComponent {
  @ui.group_start("Wiring (inside this prefab)")
  @input
  @hint("The Navigation Kit component that keeps the places and the wearer's position.")
  navigation: NavigationDataComponent

  @input
  @hint("The object with the stand-in Camera that Navigation Kit reads. This script keeps it on the real camera.")
  cameraStandIn: SceneObject

  @input
  @hint("The one line of text in front of the wearer.")
  statusText: Text
  @ui.group_end

  @ui.group_start("Places")
  @input
  @hint("Names of the places, in the order the wearer visits them.")
  placeNames: string[] = []

  @input
  @hint("Latitude of each place, as a decimal number in text, for example 50.84194. Same order as the names.")
  placeLatitudes: string[] = []

  @input
  @hint("Longitude of each place, as a decimal number in text, for example 4.35861. West of Greenwich is negative.")
  placeLongitudes: string[] = []

  @input
  @hint("The wearer has arrived when GPS puts them within this many metres of the place. GPS is 5 to 30 m off between buildings.")
  arriveWithinMetres: number = 25

  @input("int")
  @hint("The place the guide starts with: 0 is the first. Use -1 to wait until another script calls guideTo.")
  startPlace: number = 0

  @input
  @hint("Seconds after arriving before the guide moves on to the next place. 0 stays at this place.")
  nextPlaceAfterSeconds: number = 8
  @ui.group_end

  @ui.group_start("Text")
  @input
  findingText: string = "Finding the sky…"

  @input
  arrivedText: string = "You're here. Take a picture."

  @input
  lastPlaceText: string = "That was the last place."
  @ui.group_end

  @ui.group_start("Test walk (Preview only, never on the glasses)")
  @input
  @hint("In the Preview there is no GPS. This puts the wearer this many metres south of the place. 0 switches the test walk off.")
  previewStartMetres: number = 120

  @input
  @hint("Seconds after which the test walk puts the wearer at the place, to show the arrival.")
  previewArriveAfterSeconds: number = 6
  @ui.group_end

  private readonly arrivedEvent = new Event<string>()
  /** Fires with the place's name when the wearer arrives at the place they were guided to. */
  readonly onArrived: PublicApi<string> = this.arrivedEvent.publicApi()

  private cameraTransform: Transform | null = null
  private standInTransform: Transform | null = null
  private places: Place[] = []
  private target: Place | null = null
  private ready = false

  onAwake(): void {
    if (!this.navigation || !this.cameraStandIn || !this.statusText) {
      print(TAG + "navigation, cameraStandIn or statusText is not wired, so the guide stays off.")
      return
    }
    this.statusText.text = ""
    this.standInTransform = this.cameraStandIn.getTransform()
    this.cameraTransform = this.findCamera()
    if (!this.cameraTransform) {
      print(TAG + "no camera found at the scene root, so the arrow cannot tell where the wearer looks.")
    }
    // This runs before Navigation Kit wakes up (this script sits above it), so the kit starts
    // with the stand-in already on the camera.
    this.followCamera()
    this.createEvent("UpdateEvent").bind(() => this.followCamera())
    this.createEvent("OnStartEvent").bind(() => this.start())
  }

  /** Guides the wearer to the place with this index in the Inspector list. */
  guideTo(index: number): void {
    const place = this.places[index]
    if (!this.ready || !place) {
      print(TAG + `no place ${index} to guide to.`)
      return
    }
    this.target = place
    this.navigation.navigateToPlace(place)
    this.statusText.text = this.hasFix() ? "" : this.findingText
    print(TAG + `guiding to ${place.name}.`)
    if (this.testWalkOn()) this.startTestWalk(place)
  }

  /** Guides to the next place the wearer has not been to. Returns false when there is none left. */
  guideToNext(): boolean {
    for (let i = 0; i < this.places.length; i++) {
      if (!this.places[i].visited) {
        this.guideTo(i)
        return true
      }
    }
    return false
  }

  /** Stops guiding and hides the arrow. */
  stop(): void {
    if (!this.ready) return
    this.target = null
    this.navigation.stopNavigation()
    this.statusText.text = ""
  }

  private start(): void {
    const user = this.navigation.getUserPosition()
    const count = Math.min(this.placeNames.length, this.placeLatitudes.length, this.placeLongitudes.length)
    for (let i = 0; i < count; i++) {
      const latitude = convertToNumber(this.placeLatitudes[i].trim())
      const longitude = convertToNumber(this.placeLongitudes[i].trim())
      if (isNaN(latitude) || isNaN(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        print(TAG + `place "${this.placeNames[i]}" has no valid latitude and longitude, so it is left out.`)
        continue
      }
      const geo = GeoPosition.create()
      geo.latitude = latitude
      geo.longitude = longitude
      const place = new GeoLocationPlace(geo, this.arriveWithinMetres, this.placeNames[i], null, "", user)
      this.navigation.addPlace(place)
      this.places.push(place)
    }
    print(TAG + `${this.places.length} places` + (this.testWalkOn() ? ", test walk on (Preview)." : "."))
    if (this.places.length === 0) return

    this.navigation.onArrivedAtPlace.add((place) => this.arrived(place))
    user.onUserPositionUpdated.add(() => {
      if (this.target && this.statusText.text === this.findingText && this.hasFix()) this.statusText.text = ""
    })
    this.ready = true
    if (this.startPlace >= 0) this.after(START_DELAY, () => this.guideTo(this.startPlace))
  }

  private arrived(place: Place): void {
    if (place !== this.target) return
    this.target = null
    this.statusText.text = this.arrivedText
    print(TAG + `arrived at ${place.name}.`)
    this.arrivedEvent.invoke(place.name)
    if (this.nextPlaceAfterSeconds <= 0) return
    this.after(this.nextPlaceAfterSeconds, () => {
      if (this.target) return // another script already chose the next place
      if (!this.guideToNext()) {
        this.statusText.text = this.lastPlaceText
        print(TAG + "every place has been visited.")
      }
    })
  }

  private hasFix(): boolean {
    return this.navigation.getUserPosition().status === UserPositionStatus.GeoLocalizationAvailable
  }

  // --- test walk, Preview only ---

  private testWalkOn(): boolean {
    return this.previewStartMetres > 0 && global.deviceInfoSystem.isEditor()
  }

  private startTestWalk(place: Place): void {
    const at = place.getGeoPosition()
    if (!at) return
    const user = this.navigation.getUserPosition() as EditableUserPosition
    user.setOverridePosition(this.geo(at.latitude - this.previewStartMetres / METRES_PER_DEGREE_LATITUDE, at.longitude))
    const metres = user.getDistanceTo(place)
    print(TAG + `test walk: ${metres === null ? "?" : metres.toFixed(0)} m south of ${place.name}.`)
    this.after(this.previewArriveAfterSeconds, () => {
      if (this.target !== place) return
      print(TAG + `test walk: now at ${place.name}.`)
      user.setOverridePosition(this.geo(at.latitude, at.longitude))
    })
  }

  private geo(latitude: number, longitude: number): GeoPosition {
    const position = GeoPosition.create()
    position.latitude = latitude
    position.longitude = longitude
    return position
  }

  // --- camera ---

  private followCamera(): void {
    if (!this.cameraTransform || !this.standInTransform) return
    this.standInTransform.setWorldPosition(this.cameraTransform.getWorldPosition())
    this.standInTransform.setWorldRotation(this.cameraTransform.getWorldRotation())
  }

  private findCamera(): Transform | null {
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const object = global.scene.getRootObject(i)
      if (object.getComponent("Component.Camera")) return object.getTransform()
    }
    return null
  }

  private after(seconds: number, action: () => void): void {
    const event = this.createEvent("DelayedCallbackEvent")
    event.bind(() => {
      this.removeEvent(event)
      action()
    })
    event.reset(seconds)
  }
}
