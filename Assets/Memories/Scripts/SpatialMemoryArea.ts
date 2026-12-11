// SpatialMemoryArea.ts
// Root of the Spatial Image test area. It shows the same cherry photo as the splat memory, turned
// into a 3D image by Snap's Spatial Image service through Remote Service Gateway, so the two can be
// compared. A prefab cannot point at the scene camera, so this hands it to the angle validator.
// Spatial Image only runs on SPECS and needs a Snap token (see LocalSnapToken.ts); without one the
// photo stays flat.

import {AvaliableApiTypes, RemoteServiceGatewayCredentials} from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials"
import {SpatialImageAngleValidator} from "SpatialImage.lspkg/Scripts/SpatialImageAngleValidator"
import { Head } from "../../Core/Scripts/Head"

@component
export class SpatialMemoryArea extends BaseScriptComponent {
  /** The Spatial Image object to copy for the ending's pictures (null when there is none). */
  static template: SceneObject | null = null

  /** True when a Snap token is loaded, so Spatial Image can work (on SPECS only). */
  static hasToken(): boolean {
    const t = RemoteServiceGatewayCredentials.getApiToken(AvaliableApiTypes.Snap)
    return !!t && t.indexOf("INSERT") < 0 && t.trim().length > 0
  }

  @input
  @hint("The child object that holds the Spatial Image components")
  spatialImage: SceneObject

  onAwake(): void {
    SpatialMemoryArea.template = this.spatialImage || null
    const camera = Head.object()
    const validator = this.spatialImage
      ? (this.spatialImage.getComponent(SpatialImageAngleValidator.getTypeName()) as SpatialImageAngleValidator)
      : null
    if (validator && camera) {
      ;(validator as any).camera = camera
    } else {
      print("SpatialMemoryArea: camera or angle validator not found.")
    }

    const token = RemoteServiceGatewayCredentials.getApiToken(AvaliableApiTypes.Snap)
    if (!token || token.indexOf("INSERT") >= 0) {
      print("SpatialMemoryArea: no Snap token loaded, so the photo stays flat.")
    } else {
      print("SpatialMemoryArea: Snap token loaded, spatializing the photo.")
    }
  }

}
