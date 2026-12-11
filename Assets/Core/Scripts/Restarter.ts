// Restarter.ts
// Start the whole experience over without closing the Lens: Restarter.restart().
//
// It must be the FIRST child of the root it restarts (Ocean11). On awake, before any sibling has
// awoken, it copies its parent into a switched-off holder: a clean copy of everything as authored.
// restart() throws the live tree away and switches the copy on; the copy's own Restarter then
// makes the next clean copy, so it can restart any number of times.
// Used by the left-hand menu (HandMenu's Restart button).

import { clearBusForRestart } from "./GameBus"

let current: RestarterComponent | null = null

export const Restarter = {
  available(): boolean {
    return current !== null && !isNull(current)
  },
  restart(): void {
    if (current && !isNull(current)) current.requestRestart()
  },
}

@component
export class RestarterComponent extends BaseScriptComponent {
  @input
  @hint("Test only: restart by itself this many seconds after start (0 = off)")
  testRestartAfter: number = 0

  private holder: SceneObject | null = null
  private wanted = false

  onAwake() {
    current = this
    const area = this.getSceneObject().getParent()
    if (!area) {
      print("Restarter: needs a parent to restart")
      return
    }
    // The clean copy, switched off so none of its scripts run until a restart.
    const holder = global.scene.createSceneObject("RestartCopy")
    holder.enabled = false
    const copy = holder.copyWholeHierarchy(area)
    copy.name = area.name
    this.holder = holder
    this.createEvent("LateUpdateEvent").bind(() => {
      if (this.wanted) this.doRestart()
    })
    if (this.testRestartAfter > 0) {
      const t = this.createEvent("DelayedCallbackEvent")
      t.bind(() => this.requestRestart())
      t.reset(this.testRestartAfter)
    }
  }

  requestRestart() {
    this.wanted = true
  }

  private doRestart() {
    this.wanted = false
    const holder = this.holder
    const area = this.getSceneObject().getParent()
    if (!holder || isNull(holder) || holder.getChildrenCount() === 0 || !area) return
    print("Restarter: starting over")
    const fresh = holder.getChild(0)
    this.holder = null
    clearBusForRestart()
    area.destroy()
    fresh.setParent(null)
    holder.destroy()
  }
}
