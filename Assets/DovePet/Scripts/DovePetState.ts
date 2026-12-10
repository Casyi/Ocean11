// DovePetState.ts
// Owns: the phase machine (Surface -> Pick -> Hatching -> Hatched), the chosen surface
// spot and the selected element.
// @inputs: none (plain TS module, no component).
// Must NOT: touch the scene or call any controller/UI; it only reports transitions.

import { EggElement, PlacementResult } from "./DovePetSceneContracts"

export enum DovePetPhase {
  Surface = "surface",
  Pick = "pick",
  Hatching = "hatching",
  Hatched = "hatched"
}

export type PhaseChangedCallback = (phase: DovePetPhase, previous: DovePetPhase) => void

export class DovePetState {
  private _phase: DovePetPhase = DovePetPhase.Surface
  private _selectedElement: EggElement | null = null
  private _surface: PlacementResult | null = null

  /** Single listener invoked after every successful transition. */
  onPhaseChanged: PhaseChangedCallback | null = null

  get phase(): DovePetPhase {
    return this._phase
  }

  get selectedElement(): EggElement | null {
    return this._selectedElement
  }

  /** The spot on the table where the egg will hatch, once chosen. */
  get surface(): PlacementResult | null {
    return this._surface
  }

  /** Surface -> Pick. Stores the hatch spot. */
  chooseSurface(result: PlacementResult): boolean {
    if (this._phase !== DovePetPhase.Surface) {
      return false
    }
    this._surface = result
    this.setPhase(DovePetPhase.Pick)
    return true
  }

  /** Pick -> Hatching. Needs a chosen surface. */
  selectEgg(element: EggElement): boolean {
    if (this._phase !== DovePetPhase.Pick || this._surface === null) {
      return false
    }
    this._selectedElement = element
    this.setPhase(DovePetPhase.Hatching)
    return true
  }

  /** Hatching -> Hatched. */
  completeHatch(): boolean {
    if (this._phase !== DovePetPhase.Hatching) {
      return false
    }
    this.setPhase(DovePetPhase.Hatched)
    return true
  }

  /** Any phase -> Pick, keeping the chosen surface (or Surface if none yet). Always notifies. */
  restart(): void {
    this._selectedElement = null
    this.setPhase(this._surface !== null ? DovePetPhase.Pick : DovePetPhase.Surface)
  }

  /** Any phase -> Surface; clears the surface and the selection. Always notifies. */
  reset(): void {
    this._selectedElement = null
    this._surface = null
    this.setPhase(DovePetPhase.Surface)
  }

  private setPhase(next: DovePetPhase): void {
    const previous = this._phase
    this._phase = next
    if (this.onPhaseChanged) {
      this.onPhaseChanged(next, previous)
    }
  }
}
