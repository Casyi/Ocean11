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
import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {SCENE_NAMES} from "./DovePetSceneContracts"

export type DovePetIconName = "egg" | "touch_app" | "none"
export type DovePetElementName = "grass" | "fire" | "water"

const ELEMENTS: DovePetElementName[] = ["grass", "fire", "water"]

/**
 * DovePetUI — passive UIKit view for the dove-pet flow.
 * Owns three scene-authored roots (PromptPanelUIRoot, EggLabelsUIRoot, RestartButtonUIRoot).
 * Under each root it builds ONE toggle host carrying both backing and content, so show/hide
 * flips a single node (never the script's own SceneObject).
 */
@component
export class DovePetUI extends BaseScriptComponent {
  @ui.group_start("Scene Roots")
  @input
  @allowUndefined
  @hint("PromptPanelUIRoot (falls back to a scene search by name)")
  promptPanelRoot: SceneObject

  @input
  @allowUndefined
  @hint("EggLabelsUIRoot (falls back to a scene search by name)")
  eggLabelsRoot: SceneObject

  @input
  @allowUndefined
  @hint("RestartButtonUIRoot (falls back to a scene search by name)")
  restartButtonRoot: SceneObject
  @ui.group_end
  @ui.group_start("Icons")
  @input
  @allowUndefined
  @hint("Egg icon (Assets/Icons/egg.png); loaded by path when unset")
  eggIcon: Texture

  @input
  @allowUndefined
  @hint("Pinch hint icon (Assets/Icons/touch_app.png); loaded by path when unset")
  touchAppIcon: Texture

  @input
  @allowUndefined
  @hint("Start Over icon (Assets/Icons/replay.png); loaded by path when unset")
  replayIcon: Texture
  @ui.group_end
  @ui.group_start("Text")
  @input
  @hint("Prompt title font size (UIKit font scale, not cm)")
  titleTextSize: number = 56

  @input
  @hint("Prompt hint font size (UIKit font scale, not cm)")
  hintTextSize: number = 38

  @input
  @hint("Egg chip label font size (UIKit font scale, not cm)")
  chipTextSize: number = 34

  @input
  @hint("Labels for the three egg chips: grass, fire, water")
  chipLabels: string[] = ["Grass", "Fire", "Water"]

  @input
  restartLabel: string = "Start Over"
  @ui.group_end
  @ui.group_start("Colors")
  @input
  @widget(new ColorWidget())
  panelColor: vec4 = new vec4(0.09, 0.11, 0.13, 0.92)

  @input
  @widget(new ColorWidget())
  panelBorderColor: vec4 = new vec4(0.62, 0.88, 0.9, 1)

  @input
  @widget(new ColorWidget())
  titleColor: vec4 = new vec4(1.0, 0.96, 0.86, 1)

  @input
  @widget(new ColorWidget())
  hintColor: vec4 = new vec4(0.82, 0.93, 0.92, 1)

  @input
  @widget(new ColorWidget())
  grassColor: vec4 = new vec4(0.42, 0.8, 0.38, 1)

  @input
  @widget(new ColorWidget())
  fireColor: vec4 = new vec4(1.0, 0.45, 0.25, 1)

  @input
  @widget(new ColorWidget())
  waterColor: vec4 = new vec4(0.3, 0.78, 0.95, 1)
  @ui.group_end

  // ---- Public events ----
  private restartEvent = new Event<void>()
  /** Fires when the user triggers the "Start Over" button. */
  public readonly onRestart: PublicApi<void> = this.restartEvent

  // ---- Panel dimensions (cm, from the spatial plan) ----
  private static readonly PROMPT_SIZE = new vec2(30, 9)
  private static readonly CHIP_ROW_SIZE = new vec2(32, 3)
  private static readonly CHIP_SIZE = new vec2(8, 3)
  private static readonly RESTART_SIZE = new vec3(15, 4.5, 1)
  private static readonly LAYER_Z = 0.15

  // ---- Generated hosts / content ----
  private promptHost: SceneObject | null = null
  private eggLabelsHost: SceneObject | null = null
  private restartHost: SceneObject | null = null
  private titleContent: ElementContent | null = null
  private hintContent: ElementContent | null = null
  private chipRowLayout: FlexLayout | null = null
  private chipPlates: Partial<Record<DovePetElementName, RoundedRectangle>> = {}
  private chipContents: Partial<Record<DovePetElementName, ElementContent>> = {}
  private restartButton: Button | null = null
  private built = false

  // ---- Cached state (setters may run before build) ----
  private cachedTitle = "Pick an egg"
  private cachedHint = "Choose grass, fire or water"
  private cachedIcon: DovePetIconName = "egg"
  private cachedHighlight: DovePetElementName | null = null
  private promptVisible = true
  private eggLabelsVisible = true
  private restartVisible = false

  onAwake(): void {
    ThemeService.getInstance().setTheme(System3)
    this.resolveIcons()
    this.resolveRoots()
    this.build()
  }

  // =====================================================================
  // Public API (ui_api contract — signatures fixed)
  // =====================================================================

  public setPrompt(title: string, hint: string, iconName: "egg" | "touch_app" | "none"): void {
    this.cachedTitle = title ?? ""
    this.cachedHint = hint ?? ""
    this.cachedIcon = iconName ?? "none"
    this.applyPrompt()
  }

  public showEggLabels(): void {
    this.eggLabelsVisible = true
    this.applyVisibility()
    if (this.chipRowLayout) {
      this.chipRowLayout.forceLayout()
    }
  }

  public hideEggLabels(): void {
    this.eggLabelsVisible = false
    this.applyVisibility()
  }

  public setEggLabelHighlighted(element: "grass" | "fire" | "water" | null): void {
    this.cachedHighlight = element
    this.applyHighlight()
  }

  public showRestartButton(): void {
    this.restartVisible = true
    this.applyVisibility()
  }

  public hideRestartButton(): void {
    this.restartVisible = false
    this.applyVisibility()
  }

  public showPromptPanel(): void {
    this.promptVisible = true
    this.applyVisibility()
  }

  public hidePromptPanel(): void {
    this.promptVisible = false
    this.applyVisibility()
  }

  // ---- Additive helpers (not in the declared contract; safe to use) ----

  /** True once all three surfaces were built. */
  public isReady(): boolean {
    return this.built
  }

  /** Convenience: hide every surface at once. */
  public hideAll(): void {
    this.promptVisible = false
    this.eggLabelsVisible = false
    this.restartVisible = false
    this.applyVisibility()
  }

  // =====================================================================
  // Build
  // =====================================================================

  private build(): void {
    if (this.promptPanelRoot) {
      this.buildPromptPanel(this.promptPanelRoot)
    } else {
      print("DovePetUI: PromptPanelUIRoot not found. Check scene wiring.")
    }
    if (this.eggLabelsRoot) {
      this.buildEggLabels(this.eggLabelsRoot)
    } else {
      print("DovePetUI: EggLabelsUIRoot not found. Check scene wiring.")
    }
    if (this.restartButtonRoot) {
      this.buildRestartButton(this.restartButtonRoot)
    } else {
      print("DovePetUI: RestartButtonUIRoot not found. Check scene wiring.")
    }
    this.built = !!(this.promptHost && this.eggLabelsHost && this.restartHost)
    // Apply initial state last, after every widget exists.
    this.applyPrompt()
    this.applyHighlight()
    this.applyVisibility()
  }

  private buildPromptPanel(root: SceneObject): void {
    const size = DovePetUI.PROMPT_SIZE
    const host = createChildSceneObjectWithParentLayer("PromptPanel", root)
    this.promptHost = host
    new CanvasController(host).ensure(size)

    // Backing plate (layer 0).
    const plate = host.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    plate.size = size
    plate.cornerRadius = 2
    plate.backgroundColor = this.panelColor
    plate.border = true
    plate.borderSize = 0.15
    plate.borderColor = this.panelBorderColor

    // Content layer, lifted once in +Z (Flex writes only x/y).
    const content = createChildSceneObjectWithParentLayer("PromptContent", host)
    content.getTransform().setLocalPosition(new vec3(0, 0, DovePetUI.LAYER_Z))
    const col = content.createComponent(FlexLayout.getTypeName()) as FlexLayout
    col.direction = FlexDirection.Column
    col.width = size.x - 3
    col.height = size.y - 2
    col.justifyContent = FlexJustify.Center
    col.alignItems = FlexAlign.Center
    col.rowGap = 0.5

    const innerW = size.x - 3
    this.titleContent = this.createLabel(content, "Title", innerW, 3.4, this.titleTextSize, this.titleColor)
    this.titleContent.leadingIconSize = 2.8
    this.titleContent.spacing = 0.8
    this.hintContent = this.createLabel(content, "Hint", innerW, 2.6, this.hintTextSize, this.hintColor)
    col.refreshChildren()
  }

  private buildEggLabels(root: SceneObject): void {
    const rowSize = DovePetUI.CHIP_ROW_SIZE
    const host = createChildSceneObjectWithParentLayer("EggLabels", root)
    this.eggLabelsHost = host
    new CanvasController(host).ensure(new vec2(34, 3))

    const row = createChildSceneObjectWithParentLayer("ChipRow", host)
    const layout = row.createComponent(FlexLayout.getTypeName()) as FlexLayout
    layout.direction = FlexDirection.Row
    layout.width = rowSize.x
    layout.height = rowSize.y
    // 3 chips of 8 cm across 32 cm with SpaceBetween → centers at x = -12 / 0 / +12 (under the eggs).
    layout.justifyContent = FlexJustify.SpaceBetween
    layout.alignItems = FlexAlign.Center
    this.chipRowLayout = layout

    const chipSize = DovePetUI.CHIP_SIZE
    ELEMENTS.forEach((el, i) => {
      const chip = createChildSceneObjectWithParentLayer(`Chip_${el}`, row)
      const item = chip.createComponent(FlexItem.getTypeName()) as FlexItem
      item.overrideWidth = chipSize.x
      item.overrideHeight = chipSize.y
      item.flexShrink = 0

      const plate = chip.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
      plate.size = chipSize
      plate.cornerRadius = chipSize.y / 2
      plate.backgroundColor = this.panelColor
      plate.border = true
      plate.borderSize = 0.15
      plate.borderColor = this.elementColor(el)
      this.chipPlates[el] = plate

      // Label layer, lifted once in +Z above the chip plate.
      const labelObj = createChildSceneObjectWithParentLayer("Label", chip)
      labelObj.getTransform().setLocalPosition(new vec3(0, 0, DovePetUI.LAYER_Z))
      const label = addContentToElement(labelObj, {
        text: this.chipLabels[i] ?? el,
        textAlignment: TextAlignment.Center,
        textSize: this.chipTextSize,
        sizeOverride: new vec2(chipSize.x - 0.8, chipSize.y - 0.4)
      })
      label.useTextColorOverride = true
      label.textColorOverride = this.titleColor
      this.chipContents[el] = label
    })
    layout.refreshChildren()
  }

  private buildRestartButton(root: SceneObject): void {
    const host = createChildSceneObjectWithParentLayer("RestartButton", root)
    this.restartHost = host
    const button = host.createComponent(Button.getTypeName()) as Button
    button.setVariant({theme: "System3", shape: "Capsule", style: "Secondary"})
    button.size = DovePetUI.RESTART_SIZE
    button.initialize()
    const content = addContentToElement(host, {
      text: this.restartLabel,
      leadingIcon: this.replayIcon ?? undefined,
      textSize: 40
    })
    content.leadingIconSize = 2.2
    button.onTriggerUp.add(() => {
      if (!this.restartVisible) return
      this.restartEvent.invoke()
    })
    this.restartButton = button
  }

  private createLabel(
    parent: SceneObject,
    name: string,
    width: number,
    height: number,
    textSize: number,
    color: vec4
  ): ElementContent {
    const obj = createChildSceneObjectWithParentLayer(name, parent)
    const item = obj.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = width
    item.overrideHeight = height
    item.flexShrink = 0
    const content = addContentToElement(obj, {
      text: "",
      textAlignment: TextAlignment.Center,
      textSize: textSize,
      sizeOverride: new vec2(width, height)
    })
    content.useTextColorOverride = true
    content.textColorOverride = color
    return content
  }

  // =====================================================================
  // Apply cached state
  // =====================================================================

  private applyPrompt(): void {
    if (this.titleContent) {
      this.titleContent.text = this.cachedTitle
      this.titleContent.leadingIcon = this.iconFor(this.cachedIcon)
    }
    if (this.hintContent) {
      this.hintContent.text = this.cachedHint
    }
  }

  private applyHighlight(): void {
    for (const el of ELEMENTS) {
      const plate = this.chipPlates[el]
      if (!plate) continue
      const on = this.cachedHighlight === el
      const c = this.elementColor(el)
      plate.backgroundColor = on ? new vec4(c.r, c.g, c.b, 0.9) : this.panelColor
      plate.borderSize = on ? 0.3 : 0.15
      plate.borderColor = on ? this.titleColor : c
    }
  }

  private applyVisibility(): void {
    if (this.promptHost) this.promptHost.enabled = this.promptVisible
    if (this.eggLabelsHost) this.eggLabelsHost.enabled = this.eggLabelsVisible
    if (this.restartHost) this.restartHost.enabled = this.restartVisible
  }

  // =====================================================================
  // Helpers
  // =====================================================================

  private elementColor(el: DovePetElementName): vec4 {
    switch (el) {
      case "grass":
        return this.grassColor
      case "fire":
        return this.fireColor
      default:
        return this.waterColor
    }
  }

  private iconFor(name: DovePetIconName): Texture | null {
    if (name === "egg") return this.eggIcon ?? null
    if (name === "touch_app") return this.touchAppIcon ?? null
    return null
  }

  private resolveIcons(): void {
    // Paths produced by /icon-selector (see .clad/steps/icon.json), relative to Assets/DovePet/Scripts/.
    if (!this.eggIcon) this.eggIcon = this.tryLoadTexture("../../Icons/egg.png")
    if (!this.touchAppIcon) this.touchAppIcon = this.tryLoadTexture("../../Icons/touch_app.png")
    if (!this.replayIcon) this.replayIcon = this.tryLoadTexture("../../Icons/replay.png")
  }

  private tryLoadTexture(path: string): Texture {
    try {
      return requireAsset(path) as Texture
    } catch (e) {
      print(`DovePetUI: icon not found at ${path}; using text only.`)
      return undefined
    }
  }

  private resolveRoots(): void {
    if (!this.promptPanelRoot) this.promptPanelRoot = this.findByName("PromptPanelUIRoot")
    if (!this.eggLabelsRoot) this.eggLabelsRoot = this.findByName("EggLabelsUIRoot")
    if (!this.restartButtonRoot) this.restartButtonRoot = this.findByName("RestartButtonUIRoot")
  }

  private findByName(name: string): SceneObject | null {
    const own = this.getSceneObject()
    if (own.name === name) return own
    // Search only this area's own tree (the area root, A_Dove), never the whole scene: other
    // areas run beside this one in "All together" and must not be picked up by name.
    let areaRoot = own
    while (areaRoot.name !== SCENE_NAMES.root && areaRoot.hasParent()) {
      areaRoot = areaRoot.getParent()
    }
    return this.searchTree(areaRoot, name)
  }

  private searchTree(obj: SceneObject, name: string): SceneObject | null {
    if (obj.name === name) return obj
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      const hit = this.searchTree(obj.getChild(i), name)
      if (hit) return hit
    }
    return null
  }
}
