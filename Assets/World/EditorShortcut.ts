// EDITOR ONLY test shortcut: skip the hatch and the walk, and start at the desk (or straight in the
// weird reality), to try everything with the mouse and keyboard in the Lens Studio Preview.
// On the glasses (not the editor) it does nothing, whatever it is set to.
//   startAt "desk":    the desk in front of you. Drag the glass (it lifts to your mouth) and drink;
//                      the bread appears: hold the mouse on it to stretch it; click the baguette:
//                      crumbs and sky birds. Then the Photo button (low left): the picture becomes a
//                      bird and the weird reality begins.
//   startAt "explore": straight into the weird reality.
//   startAt "off":     the normal experience.
// Mouse: click = pinch/poke, hold = keep pinching. Keyboard: W A S D (with the right mouse button)
// walks the Preview camera.
import { GameBus } from "../Core/Scripts/GameBus"
import { Floor } from "../Core/Scripts/Floor"
import { Head } from "../Core/Scripts/Head"
import { Prompts } from "../Core/Scripts/Prompts"
import { BreadTable } from "./BreadTable"
import { MagritteSpheres } from "./MagritteSpheres"
import { WeirdReality } from "./WeirdReality"

@component
export class EditorShortcut extends BaseScriptComponent {
  @input
  @hint("off, desk or explore (editor only)")
  startAt: string = "off"

  @input
  breadTable: BreadTable

  @input
  @allowUndefined
  magritte: MagritteSpheres

  @input
  weird: WeirdReality

  @input
  @allowUndefined
  @hint("Scripts to switch off while the shortcut runs (the hatch start), so the Preview is not crowded")
  pause: ScriptComponent[]

  private photoWaiting = false

  onAwake(): void {
    if (!global.deviceInfoSystem.isEditor()) return
    const mode = (this.startAt || "off").toLowerCase()
    if (mode !== "desk" && mode !== "explore") return
    this.createEvent("OnStartEvent").bind(() => {
      if (this.pause) for (const s of this.pause) if (s) s.enabled = false
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => (mode === "desk" ? this.desk() : this.explore()))
      ev.reset(1.5)
      print("[EditorShortcut] starting at the " + mode)
    })
    GameBus.onCourierDeparted.add(() => {
      if (!this.photoWaiting) return
      this.photoWaiting = false
      this.later(3, () => {
        if (this.magritte) this.magritte.clearAll()
        this.breadTable.clear()
        Prompts.flash("Your picture became a bird", "Your dove lets you go now. Look around.", 4)
        this.later(4, () => this.explore())
      })
    })
  }

  private desk(): void {
    const spot = Floor.below(Head.inFront(130, 0, 0))
    this.breadTable.begin(spot, Head.position(), {
      onDrank: () => {
        Prompts.flash("Oh, so refreshing...", "", 2.6)
        this.later(2.8, () => Prompts.flash("Oh... was it the water?", "", 2.6))
        this.later(5.6, () => {
          Prompts.flash("Or something else?", "", 3)
          this.breadTable.showBread()
        })
        this.later(8.8, () => Prompts.show("Where did that bread come from?", "Pinch it and pull, to stretch it"))
      },
      onBaguette: () => Prompts.show("A baguette!", "Poke it"),
      onCrumbs: () => {
        Prompts.flash("Look who's hungry", "", 3)
        if (this.magritte) this.magritte.trip(spot)
      },
      onEating: () => {
        GameBus.photoToBird = true
        this.photoWaiting = true
        Prompts.show("Is this real? Take a picture of it", "Frame it with both hands (in the editor: the Photo button, low left)")
      },
    })
    Prompts.show("A glass of sky", "Pick up the glass and drink")
  }

  private explore(): void {
    GameBus.photoToBird = true
    this.weird.begin(Floor.below(Head.inFront(130, 0, 0)))
  }

  private later(sec: number, fn: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(sec)
  }
}
