// MemoryLoopTester.ts
// Test button for the Memories area: takes a photo (on SPECS) or uses the test photo (in the
// Preview), sends it to the memories server, waits, and shows the returned memory on MemoryGrab.
// The button's label follows each step. If anything fails, the current memory stays.
// Area C's capture flow can do the same with MemoryClient and MemoryHandle.showMemory().

import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {ElementContent} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {MemoryClient, MemoryUpdate} from "./MemoryClient"
import {MemoryHandle} from "./MemoryHandle"
import {MemoryPhoto} from "./MemoryPhoto"

@component
export class MemoryLoopTester extends BaseScriptComponent {
  @input
  @hint("The MemoryHandle on MemoryGrab, which shows the new memory")
  handle: MemoryHandle

  @input
  @hint("Host object for the button, placed where the wearer can reach it")
  buttonRoot: SceneObject

  @input
  @allowUndefined
  @hint("Photo sent when there is no camera (the Lens Studio Preview)")
  testPhoto: Texture

  @input
  @hint("Horizontal field of view of the test photo, in degrees")
  testPhotoFovDeg: number = 44.8

  private client: MemoryClient
  private photo = new MemoryPhoto()
  private label: ElementContent | null = null
  private busy = false

  onAwake(): void {
    this.client = new MemoryClient(this)
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnDestroyEvent").bind(() => this.photo.stop())
  }

  private onStart(): void {
    if (!this.buttonRoot) {
      print("MemoryLoopTester: wire Button Root.")
      return
    }
    const button = this.buttonRoot.createComponent(Button.getTypeName()) as Button
    button.setVariant({theme: "System3", shape: "Capsule", style: "Primary"})
    button.size = new vec3(14, 3.4, 1)
    button.initialize()
    this.label = addContentToElement(this.buttonRoot, {text: "Make a memory", textSize: 36})
    button.onTriggerUp.add(() => this.makeMemory())
    if (!this.client.isConfigured) {
      this.setLabel("Server not set up")
    } else {
      this.photo.prepare()
    }
  }

  private async makeMemory(): Promise<void> {
    if (this.busy) return
    if (!this.client.isConfigured) {
      print("MemoryLoopTester: create Assets/Local/memory-server.json first (see MemoriesServer/README.md).")
      return
    }
    this.busy = true
    try {
      this.setLabel("Taking photo...")
      let texture: Texture | null = null
      let fov: number | null = null
      const shot = await this.photo.capture()
      if (shot) {
        texture = shot.texture
        fov = shot.fovDeg
        print(`MemoryLoopTester: photo ${shot.width}x${shot.height}, field of view ${fov ? fov.toFixed(1) : "unknown"} degrees`)
      } else if (this.testPhoto) {
        texture = this.testPhoto
        fov = this.testPhotoFovDeg
        print("MemoryLoopTester: no camera here, sending the test photo.")
      }
      if (!texture) throw new Error("no photo")
      const result = await this.client.makeMemory(texture, fov, (u) => this.setLabel(this.describe(u)))
      this.handle.showMemory(result.asset, result.bounds)
      print(`MemoryLoopTester: memory ready, ${result.splats} splats, ${result.seconds.toFixed(1)}s from photo to memory.`)
      this.setLabel("Make another")
    } catch (e) {
      print("MemoryLoopTester: failed, keeping the current memory: " + e)
      this.setLabel("Failed, try again")
    }
    this.busy = false
  }

  private describe(u: MemoryUpdate): string {
    const eta = u.etaSeconds ? ` ~${Math.max(1, Math.round(u.etaSeconds))}s` : ""
    switch (u.status) {
      case "encoding":
        return "Preparing photo..."
      case "uploading":
        return "Sending..."
      case "queued":
        return "Waiting" + eta
      case "working":
        return "Converting" + eta
      case "downloading":
        return "Receiving..."
      case "decoding":
        return "Building..."
      case "done":
        return "Done"
      default:
        return "Failed"
    }
  }

  private setLabel(text: string): void {
    if (this.label) this.label.text = text
  }
}
