// Prompts.ts
// Shared: the one on-screen prompt of the Lens (a title and a hint line on a panel that follows
// the wearer's view, low and a little ahead). Every system writes to it; nothing else draws text
// for the wearer. (Panel look from A's DovePetUI, head-follow from C's hint.)
//
//   Prompts.show(title, hint)            the current step's prompt; stays until replaced
//   Prompts.flash(title, hint, seconds)  a short message; the step's prompt comes back after it
//   Prompts.hide()                       no prompt
//   Prompts.panelObject()                the panel (C keeps it out of photos)
//
// One PromptPanel component in the scene (on Core) draws it. Calls before it wakes are kept.

import { addContentToElement } from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import { ElementContent, TextAlignment } from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import { FlexLayout } from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexLayout"
import { FlexItem } from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexItem"
import { FlexAlign, FlexDirection, FlexJustify } from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexTypes"
import { RoundedRectangle } from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import { ThemeService } from "UIKit.lspkg/Scripts/Themes/ThemeService"
import { System3 } from "UIKit.lspkg/Scripts/Themes/System-3.0/System3"
import { CanvasController } from "UIKit.lspkg/Scripts/Utility/CanvasController"
import { createChildSceneObjectWithParentLayer } from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import { Head } from "./Head"

interface PromptText {
  title: string
  hint: string
}

let panel: PromptPanel | null = null
let step: PromptText | null = null // the current step's prompt
let flashText: PromptText | null = null
let flashUntil = 0

function refresh(): void {
  if (!panel || isNull(panel)) return
  const t = flashText && getTime() < flashUntil ? flashText : step
  panel.render(t)
}

export const Prompts = {
  show(title: string, hint: string = ""): void {
    step = { title: title || "", hint: hint || "" }
    refresh()
  },
  flash(title: string, hint: string = "", seconds: number = 3): void {
    flashText = { title: title || "", hint: hint || "" }
    flashUntil = getTime() + Math.max(0.5, seconds)
    refresh()
  },
  hide(): void {
    step = null
    flashText = null
    refresh()
  },
  /** The step's prompt now (not a flash), or null. */
  current(): PromptText | null {
    return step
  },
  panelObject(): SceneObject | null {
    return panel && !isNull(panel) ? panel.hostObject() : null
  },
}

@component
export class PromptPanel extends BaseScriptComponent {
  @input
  @hint("How far ahead of the eyes the panel floats (cm)")
  distance: number = 60

  @input
  @hint("How far below eye height (cm); negative = above. Above the eyes keeps the egg, the hatch and the chick (all low) in clear view.")
  below: number = -10

  @input
  @hint("Draw the panel behind the text (off: just the text, nothing blocks the view)")
  showPlate: boolean = false

  @input
  @hint("Seconds the panel takes to catch up when the wearer turns (lazy follow)")
  followSeconds: number = 0.6

  @input
  @hint("Title font size (UIKit font scale, not cm)")
  titleTextSize: number = 56

  @input
  @hint("Hint font size (UIKit font scale, not cm)")
  hintTextSize: number = 38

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

  private static readonly SIZE = new vec2(30, 9)
  private static readonly LAYER_Z = 0.15

  private host: SceneObject | null = null
  private titleContent: ElementContent | null = null
  private hintContent: ElementContent | null = null
  private placed = false
  private shownFlash = false

  onAwake(): void {
    panel = this
    ThemeService.getInstance().setTheme(System3)
    this.build()
    refresh()
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  onDestroy(): void {
    if (panel === this) panel = null
  }

  hostObject(): SceneObject | null {
    return this.host
  }

  render(t: PromptText | null): void {
    if (!this.host) return
    const on = t !== null && (t.title.length > 0 || t.hint.length > 0)
    this.host.enabled = on
    if (!on) return
    if (this.titleContent) this.titleContent.text = t!.title
    if (this.hintContent) this.hintContent.text = t!.hint
  }

  private onUpdate(): void {
    // A flash ends by itself: put the step's prompt back.
    const flashing = flashText !== null && getTime() < flashUntil
    if (this.shownFlash && !flashing) {
      flashText = null
      refresh()
    }
    this.shownFlash = flashing
    if (!this.host || !this.host.enabled) return
    const target = Head.inFront(this.distance, -this.below)
    const tr = this.host.getTransform()
    if (!this.placed) {
      tr.setWorldPosition(target)
      this.placed = true
    } else {
      const k = 1 - Math.exp(-getDeltaTime() / Math.max(0.05, this.followSeconds))
      tr.setWorldPosition(vec3.lerp(tr.getWorldPosition(), target, k))
    }
    tr.setWorldRotation(Head.faceUser(tr.getWorldPosition()))
  }

  private build(): void {
    const size = PromptPanel.SIZE
    const host = createChildSceneObjectWithParentLayer("PromptPanel", this.getSceneObject())
    this.host = host
    new CanvasController(host).ensure(size)

    if (this.showPlate) {
      const plate = host.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
      plate.size = size
      plate.cornerRadius = 2
      plate.backgroundColor = this.panelColor
      plate.border = true
      plate.borderSize = 0.15
      plate.borderColor = this.panelBorderColor
    }

    const content = createChildSceneObjectWithParentLayer("PromptContent", host)
    content.getTransform().setLocalPosition(new vec3(0, 0, PromptPanel.LAYER_Z))
    const col = content.createComponent(FlexLayout.getTypeName()) as FlexLayout
    col.direction = FlexDirection.Column
    col.width = size.x - 3
    col.height = size.y - 2
    col.justifyContent = FlexJustify.Center
    col.alignItems = FlexAlign.Center
    col.rowGap = 0.5

    const innerW = size.x - 3
    this.titleContent = this.label(content, "Title", innerW, 3.4, this.titleTextSize, this.titleColor)
    this.hintContent = this.label(content, "Hint", innerW, 2.6, this.hintTextSize, this.hintColor)
    col.refreshChildren()
    host.enabled = false
  }

  private label(parent: SceneObject, name: string, width: number, height: number, textSize: number, color: vec4): ElementContent {
    const obj = createChildSceneObjectWithParentLayer(name, parent)
    const item = obj.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = width
    item.overrideHeight = height
    item.flexShrink = 0
    const content = addContentToElement(obj, {
      text: "",
      textAlignment: TextAlignment.Center,
      textSize: textSize,
      sizeOverride: new vec2(width, height),
    })
    content.useTextColorOverride = true
    content.textColorOverride = color
    return content
  }
}
