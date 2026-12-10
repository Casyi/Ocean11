// TestAreaMenu.ts
// A test menu for the shared Lens. Each team area lives in its own prefab. Picking an area
// destroys whatever is running and spawns a fresh copy of that area's prefab, lined up with
// where the wearer stands and looks, so every test starts clean and never touches another area.
// "All together" spawns every area at once: that is where the merged experience is tested.
//
// Scene: TestMenu (this script) with children MenuPanel, MenuButton and ActiveArea.
// For the judges: switch Test Mode off. The menu disappears and all areas start together
// (or only Start Area, if it is set).
// To add your area: make one prefab whose root holds everything of your area, authored for a
// wearer at the origin looking down -Z, then put it in your slot of Area Prefabs.

import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {FlexLayout} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexLayout"
import {FlexItem} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexItem"
import {FlexAlign, FlexDirection, FlexJustify} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexTypes"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {ThemeService} from "UIKit.lspkg/Scripts/Themes/ThemeService"
import {System3} from "UIKit.lspkg/Scripts/Themes/System-3.0/System3"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"

type ButtonStyle = "Primary" | "Secondary" | "Ghost"

type MenuEntry = {
  name: string
  label: string
  style: ButtonStyle
  enabled: boolean
  onTap: () => void
}

const ALL_TOGETHER = -2
const NOTHING = -1

@component
export class TestAreaMenu extends BaseScriptComponent {
  @ui.group_start("Areas")
  @input
  @hint("Button label per area, in the same order as Area Prefabs")
  areaNames: string[] = ["A  Dove", "B  Behaviour", "C  Capture", "D  Memories", "E  Onboarding"]

  @input
  @allowUndefined
  @hint("One prefab per area. Each pick spawns a fresh copy. Leave a slot empty until that area has a prefab.")
  areaPrefabs: ObjectPrefab[] = []
  @ui.group_end

  @ui.group_start("Mode")
  @input
  @hint("ON: show the test menu. OFF (for the judges): no menu; all areas start together, or only Start Area if set.")
  testMode: boolean = true

  @input
  @hint("Area number started at launch, counted from 0 (A = 0). -1: test mode waits for a pick, judge mode starts all areas.")
  startArea: number = -1

  @input
  @hint("Turn each spawned area to match where the wearer stands and looks (turn around the vertical axis only)")
  alignToWearer: boolean = true

  @input
  @allowUndefined
  @hint("Objects switched off while the Lens runs, such as leftover samples. The scene file is not changed.")
  hideAtRuntime: SceneObject[] = []
  @ui.group_end

  @ui.group_start("Scene")
  @input
  @allowUndefined
  @hint("The main camera. Found automatically when empty.")
  cameraObject: SceneObject

  @input
  @hint("Host for the menu panel (child MenuPanel)")
  panelRoot: SceneObject

  @input
  @hint("Host for the small button that reopens the menu (child MenuButton)")
  reopenRoot: SceneObject

  @input
  @hint("Spawned areas are parented here (child ActiveArea)")
  areaParent: SceneObject
  @ui.group_end

  @ui.group_start("Layout")
  @input
  @hint("Distance of the menu panel from the eyes, cm. Close enough to pinch the buttons directly.")
  panelDistance: number = 50

  @input
  @hint("Distance of the reopen button from the eyes, cm. It sits low on the left of the view.")
  reopenDistance: number = 50
  @ui.group_end

  private static readonly PANEL_WIDTH = 26
  private static readonly ROW_HEIGHT = 2.8
  private static readonly ROW_GAP = 0.5
  private static readonly COL_GAP = 0.8
  private static readonly TITLE_HEIGHT = 2.4
  private static readonly PADDING = 1.2
  private static readonly LAYER_Z = 0.15
  private static readonly REOPEN_SIZE = new vec3(11, 3, 1)
  private static readonly REOPEN_ANGLE_DEG = 35

  private camT: Transform | null = null
  private activeInstances: SceneObject[] = []
  private activeIndex = NOTHING
  private titleLabel: ElementContent | null = null
  private reopenGliding = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  // ---- Public API: other scripts (for example E's demo mode) may call these ----

  /** Destroy what runs and start a fresh copy of one area (A = 0). */
  public startAreaByIndex(index: number): void {
    this.spawn(index)
  }

  /** Destroy what runs and start every area together. */
  public startAllTogether(): void {
    this.spawn(ALL_TOGETHER)
  }

  /** Restart whatever runs now from a fresh copy. */
  public restartCurrent(): void {
    if (this.activeIndex !== NOTHING) this.spawn(this.activeIndex)
  }

  // ---- Lifecycle ----

  private onStart(): void {
    for (const obj of this.hideAtRuntime ?? []) {
      if (obj && !isNull(obj)) obj.enabled = false
    }

    const cam = this.resolveCamera()
    if (!cam) {
      print("TestAreaMenu: no camera found. Wire Camera Object.")
      return
    }
    this.camT = cam.getTransform()

    if (!this.panelRoot || !this.reopenRoot || !this.areaParent) {
      print("TestAreaMenu: wire Panel Root, Reopen Root and Area Parent.")
      return
    }

    if (!this.testMode) {
      this.panelRoot.enabled = false
      this.reopenRoot.enabled = false
      this.spawn(this.startArea >= 0 ? this.startArea : ALL_TOGETHER)
      return
    }

    ThemeService.getInstance().setTheme(System3)
    this.buildPanel()
    this.buildReopenButton()

    if (this.startArea >= 0) {
      this.spawn(this.startArea)
      this.showMenu(false)
    } else {
      this.showMenu(true)
    }
  }

  private onUpdate(): void {
    if (!this.camT || !this.reopenRoot || !this.reopenRoot.enabled) return

    // Lazy follow: the button stays put while it is roughly in view, so the wearer can
    // look at it and pinch it. Once it drifts out of view, it glides back to the lower left.
    const t = this.reopenRoot.getTransform()
    const camPos = this.camT.getWorldPosition()
    const pos = t.getWorldPosition()
    const target = this.reopenTarget()
    const toButton = pos.sub(camPos)
    const dist = toButton.length
    const angleDeg = dist > 0.001 ? (toButton.normalize().angleTo(this.camT.back) * 180) / Math.PI : 180

    if (dist > this.reopenDistance * 2 || dist < this.reopenDistance * 0.4 || angleDeg > TestAreaMenu.REOPEN_ANGLE_DEG) {
      this.reopenGliding = true
    }
    if (this.reopenGliding) {
      const k = 1 - Math.exp(-getDeltaTime() * 6)
      const next = vec3.lerp(pos, target, k)
      t.setWorldPosition(next)
      if (next.distance(target) < 0.5) this.reopenGliding = false
    }
    const facing = camPos.sub(t.getWorldPosition())
    if (facing.length > 0.001) t.setWorldRotation(quat.lookAt(facing.normalize(), vec3.up()))
  }

  // ---- Spawning ----

  private spawn(index: number): void {
    this.clearActive()
    if (this.alignToWearer) this.alignAreaParent()

    const indices: number[] = []
    if (index === ALL_TOGETHER) {
      for (let i = 0; i < this.areaCount(); i++) indices.push(i)
    } else {
      indices.push(index)
    }

    let started = 0
    for (const i of indices) {
      const prefab = this.areaPrefabs[i]
      if (!prefab) {
        if (index !== ALL_TOGETHER) print(`TestAreaMenu: ${this.areaLabel(i)} has no prefab yet.`)
        continue
      }
      this.activeInstances.push(prefab.instantiate(this.areaParent))
      started++
    }

    this.activeIndex = index
    const name = index === ALL_TOGETHER ? "All together" : this.areaLabel(index)
    print(`TestAreaMenu: started ${name} (${started} prefab${started === 1 ? "" : "s"})`)
    if (this.titleLabel) this.titleLabel.text = `Running: ${name}`
  }

  private clearActive(): void {
    for (const obj of this.activeInstances) {
      if (obj && !isNull(obj)) obj.destroy()
    }
    this.activeInstances = []
    this.activeIndex = NOTHING
  }

  private alignAreaParent(): void {
    if (!this.camT) return
    const t = this.areaParent.getTransform()
    t.setWorldPosition(this.camT.getWorldPosition())
    t.setWorldRotation(quat.lookAt(this.flatForward().uniformScale(-1), vec3.up()))
  }

  // ---- Menu ----

  private showMenu(open: boolean): void {
    if (open) this.placePanelInFront()
    this.panelRoot.enabled = open
    this.reopenRoot.enabled = !open
    if (!open) {
      this.reopenRoot.getTransform().setWorldPosition(this.reopenTarget())
      this.reopenGliding = false
    }
  }

  private buildPanel(): void {
    const entries: MenuEntry[] = []
    for (let i = 0; i < this.areaCount(); i++) {
      const hasPrefab = !!this.areaPrefabs[i]
      entries.push({
        name: `Area_${i}`,
        label: hasPrefab ? this.areaLabel(i) : `${this.areaLabel(i)} (empty)`,
        style: "Secondary",
        enabled: hasPrefab,
        onTap: () => this.pick(i)
      })
    }
    entries.push({name: "AllTogether", label: "All together", style: "Primary", enabled: true, onTap: () => this.pick(ALL_TOGETHER)})
    entries.push({
      name: "Restart",
      label: "Restart current",
      style: "Ghost",
      enabled: true,
      onTap: () => {
        this.restartCurrent()
        this.showMenu(false)
      }
    })
    entries.push({name: "Close", label: "Close menu", style: "Ghost", enabled: true, onTap: () => this.showMenu(false)})

    // Two buttons per row keeps the panel inside the view at panel distance.
    const rows = Math.ceil(entries.length / 2)
    const P = TestAreaMenu.PADDING
    const width = TestAreaMenu.PANEL_WIDTH
    const innerW = width - P * 2
    const cellW = (innerW - TestAreaMenu.COL_GAP) / 2
    const height =
      P * 2 + TestAreaMenu.TITLE_HEIGHT + rows * TestAreaMenu.ROW_HEIGHT + rows * TestAreaMenu.ROW_GAP
    const size = new vec2(width, height)

    const host = createChildSceneObjectWithParentLayer("MenuPanelHost", this.panelRoot)
    new CanvasController(host).ensure(size)

    const plate = host.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    plate.size = size
    plate.cornerRadius = 1.6
    plate.backgroundColor = new vec4(0.09, 0.11, 0.13, 0.92)
    plate.border = true
    plate.borderSize = 0.15
    plate.borderColor = new vec4(0.62, 0.88, 0.9, 1)

    // Content layer, lifted once in +Z above the backing (Flex writes only x and y).
    const content = createChildSceneObjectWithParentLayer("MenuContent", host)
    content.getTransform().setLocalPosition(new vec3(0, 0, TestAreaMenu.LAYER_Z))
    const col = content.createComponent(FlexLayout.getTypeName()) as FlexLayout
    col.direction = FlexDirection.Column
    col.width = innerW
    col.height = height - P * 2
    col.justifyContent = FlexJustify.Start
    col.alignItems = FlexAlign.Center
    col.rowGap = TestAreaMenu.ROW_GAP

    this.titleLabel = this.createLabel(content, "Title", innerW, TestAreaMenu.TITLE_HEIGHT, "Test areas")

    for (let r = 0; r < rows; r++) {
      const rowObj = createChildSceneObjectWithParentLayer(`Row_${r}`, content)
      const rowItem = rowObj.createComponent(FlexItem.getTypeName()) as FlexItem
      rowItem.overrideWidth = innerW
      rowItem.overrideHeight = TestAreaMenu.ROW_HEIGHT
      rowItem.flexShrink = 0
      const rowLayout = rowObj.createComponent(FlexLayout.getTypeName()) as FlexLayout
      rowLayout.direction = FlexDirection.Row
      rowLayout.width = innerW
      rowLayout.height = TestAreaMenu.ROW_HEIGHT
      rowLayout.justifyContent = FlexJustify.SpaceBetween
      rowLayout.alignItems = FlexAlign.Center
      for (let c = 0; c < 2; c++) {
        const entry = entries[r * 2 + c]
        if (entry) this.createCellButton(rowObj, entry, cellW)
      }
      rowLayout.refreshChildren()
    }

    col.refreshChildren()
  }

  private pick(index: number): void {
    this.spawn(index)
    this.showMenu(false)
  }

  private buildReopenButton(): void {
    const host = createChildSceneObjectWithParentLayer("MenuButtonHost", this.reopenRoot)
    const button = host.createComponent(Button.getTypeName()) as Button
    button.setVariant({theme: "System3", shape: "Capsule", style: "Secondary"})
    button.size = TestAreaMenu.REOPEN_SIZE
    button.initialize()
    addContentToElement(host, {text: "Test menu", textSize: 38})
    button.onTriggerUp.add(() => this.showMenu(true))
  }

  private createCellButton(parent: SceneObject, entry: MenuEntry, width: number): void {
    const cell = createChildSceneObjectWithParentLayer(entry.name, parent)
    const item = cell.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = width
    item.overrideHeight = TestAreaMenu.ROW_HEIGHT
    item.flexShrink = 0

    const obj = createChildSceneObjectWithParentLayer("Button", cell)
    const button = obj.createComponent(Button.getTypeName()) as Button
    button.setVariant({theme: "System3", shape: "Rectangle", style: entry.style})
    button.size = new vec3(width, TestAreaMenu.ROW_HEIGHT, 1)
    button.initialize()
    addContentToElement(obj, {text: entry.label, textAlignment: TextAlignment.Center, textSize: 30})
    button.onTriggerUp.add(() => entry.onTap())
    if (!entry.enabled) button.inactive = true
  }

  private createLabel(parent: SceneObject, name: string, width: number, height: number, text: string): ElementContent {
    const obj = createChildSceneObjectWithParentLayer(name, parent)
    const item = obj.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = width
    item.overrideHeight = height
    item.flexShrink = 0
    const content = addContentToElement(obj, {
      text: text,
      textAlignment: TextAlignment.Center,
      textSize: 44,
      sizeOverride: new vec2(width, height)
    })
    content.useTextColorOverride = true
    content.textColorOverride = new vec4(1.0, 0.96, 0.86, 1)
    return content
  }

  private placePanelInFront(): void {
    if (!this.camT) return
    const flat = this.flatForward()
    const pos = this.camT.getWorldPosition().add(flat.uniformScale(this.panelDistance)).add(new vec3(0, -3, 0))
    const t = this.panelRoot.getTransform()
    t.setWorldPosition(pos)
    t.setWorldRotation(quat.lookAt(flat.uniformScale(-1), vec3.up()))
  }

  // ---- Helpers ----

  private reopenTarget(): vec3 {
    const c = this.camT
    return c
      .getWorldPosition()
      .add(c.back.uniformScale(this.reopenDistance))
      .add(c.up.uniformScale(-this.reopenDistance * 0.18))
      .add(c.right.uniformScale(-this.reopenDistance * 0.22))
  }

  /** The direction the wearer looks, flattened onto the floor. */
  private flatForward(): vec3 {
    const b = this.camT ? this.camT.back : new vec3(0, 0, -1)
    const f = new vec3(b.x, 0, b.z)
    return f.length < 0.001 ? new vec3(0, 0, -1) : f.normalize()
  }

  private areaCount(): number {
    return Math.max(this.areaNames ? this.areaNames.length : 0, this.areaPrefabs ? this.areaPrefabs.length : 0)
  }

  private areaLabel(i: number): string {
    const n = this.areaNames ? this.areaNames[i] : undefined
    return n && n.length > 0 ? n : `Area ${i}`
  }

  private resolveCamera(): SceneObject | null {
    if (this.cameraObject && !isNull(this.cameraObject)) return this.cameraObject
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const obj = global.scene.getRootObject(i)
      if (obj.getComponent("Component.Camera")) return obj
    }
    return null
  }
}
