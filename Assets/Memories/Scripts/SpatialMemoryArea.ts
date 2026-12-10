// SpatialMemoryArea.ts
// Root of the Spatial Image test area. It shows the same cherry photo as the splat memory, turned
// into a 3D image by Snap's Spatial Image service through Remote Service Gateway, so the two can be
// compared. A prefab cannot point at the scene camera, so this hands it to the angle validator.
// Spatial Image only runs on SPECS and needs a Snap token (see LocalSnapToken.ts); without one the
// photo stays flat.

import {AvaliableApiTypes, RemoteServiceGatewayCredentials} from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials"
import {SpatialImageAngleValidator} from "SpatialImage.lspkg/Scripts/SpatialImageAngleValidator"

@component
export class SpatialMemoryArea extends BaseScriptComponent {
  @input
  @hint("The child object that holds the Spatial Image components")
  spatialImage: SceneObject

  onAwake(): void {
    const camera = this.findCamera()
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

  private findCamera(): SceneObject | null {
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const obj = global.scene.getRootObject(i)
      if (obj.getComponent("Component.Camera")) return obj
    }
    return null
  }
}
