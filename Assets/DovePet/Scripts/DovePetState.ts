// DovePetState.ts
// Owns: the phase machine (Pick -> Aim -> Hatching -> Hatched) and the selected element.
// @inputs: none (plain TS module, no component).
// Must NOT: touch the scene or call any controller/UI; it only reports transitions.

import { EggElement } from "./DovePetSceneContracts"

export enum DovePetPhase {
  Pick = "pick",
  Aim = "aim",
  Hatching = "hatching",
  Hatched = "hatched"
}

export type PhaseChangedCallback = (phase: DovePetPhase, previous: DovePetPhase) => void

export class DovePetState {
  private _phase: DovePetPhase = DovePetPhase.Pick
  private _selectedElement: EggElement | null = null

  /** Single listener invoked after every successful transition. */
  onPhaseChanged: PhaseChangedCallback | null = null

  get phase(): DovePetPhase {
    return this._phase
  }

  get selectedElement(): EggElement | null {
    return this._selectedElement
  }

  /** Pick -> Aim. Returns false (no change) when not in the Pick phase. */
  selectEgg(element: EggElement): boolean {
    if (this._phase !== DovePetPhase.Pick) {
      return false
    }
    this._selectedElement = element
    this.setPhase(DovePetPhase.Aim)
    return true
  }

  /** Aim -> Hatching. */
  beginHatching(): boolean {
    if (this._phase !== DovePetPhase.Aim) {
      return false
    }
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

  /** Any phase -> Pick; clears the selection. Always notifies. */
  reset(): void {
    this._selectedElement = null
    this.setPhase(DovePetPhase.Pick)
  }

  private setPhase(next: DovePetPhase): void {
    const previous = this._phase
    this._phase = next
    if (this.onPhaseChanged) {
      this.onPhaseChanged(next, previous)
    }
  }
}
