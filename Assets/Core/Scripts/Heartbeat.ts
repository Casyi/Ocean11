// Heartbeat.ts
// Diagnostics for the glasses: every few seconds one log line with the number of scene objects,
// the slowest frame since the last line and the frames per second. When the Lens stops or the
// glasses freeze, the last lines show what was growing (objects) or slowing down (frames).

@component
export class Heartbeat extends BaseScriptComponent {
  @input
  @hint("Seconds between log lines")
  everySeconds: number = 10

  private last = 0
  private frames = 0
  private worst = 0

  onAwake() {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onUpdate() {
    const dt = getDeltaTime()
    this.frames++
    if (dt > this.worst) this.worst = dt
    const now = getTime()
    if (now - this.last < Math.max(2, this.everySeconds)) return
    const span = now - this.last
    this.last = now
    let count = 0
    const walk = (o: SceneObject) => {
      count++
      for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) walk(global.scene.getRootObject(i))
    print(
      "Heartbeat: t=" + now.toFixed(0) + " s, " + count + " objects, " + (this.frames / span).toFixed(0) +
        " fps, slowest frame " + (this.worst * 1000).toFixed(0) + " ms"
    )
    this.frames = 0
    this.worst = 0
  }
}
