// Puts one font on every Text in the Lens: the scene's texts and the ones scripts and UIKit make
// while it runs (prompts, labels, buttons). Checks twice a second for new texts.

@component
export class FontEverywhere extends BaseScriptComponent {
  @input
  @hint("The font for every text (Playwrite BE WAL)")
  font: Font

  @input
  @hint("Seconds between checks for new texts")
  everySeconds: number = 0.5

  private wait = 0
  private changed = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      this.apply()
      print("[FontEverywhere] ready, " + this.changed + " texts so far")
    })
    this.createEvent("UpdateEvent").bind(() => {
      this.wait -= getDeltaTime()
      if (this.wait > 0) return
      this.wait = Math.max(0.1, this.everySeconds || 0.5)
      this.apply()
    })
  }

  private apply(): void {
    if (!this.font) return
    const n = global.scene.getRootObjectsCount()
    for (let i = 0; i < n; i++) this.visit(global.scene.getRootObject(i))
  }

  private visit(o: SceneObject): void {
    const texts = o.getComponents("Component.Text") as Text[]
    for (const t of texts) {
      if (t.font !== this.font) {
        t.font = this.font
        this.changed++
      }
    }
    const c = o.getChildrenCount()
    for (let i = 0; i < c; i++) this.visit(o.getChild(i))
  }
}
