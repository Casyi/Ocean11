// LocalSnapToken.ts
// Loads the Snap token for Remote Service Gateway from a local file that git ignores, so the
// token never lands in the repository (Snap: "Do not include tokens when ... committing code").
// On the machine that sends the Lens to SPECS, create Assets/Local/rsg-token.json containing
//   {"snapToken": "<token from Window > Remote Service Gateway Token>"}
// Sits on the RemoteServiceGatewayCredentials object, after that component, so it runs after
// the credentials copied their placeholder text and before any area starts spatializing.

import {AvaliableApiTypes, RemoteServiceGatewayCredentials} from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials"

@component
export class LocalSnapToken extends BaseScriptComponent {
  onAwake(): void {
    let asset: JsonAsset | null = null
    try {
      asset = requireAsset("../../Local/rsg-token.json") as JsonAsset
    } catch (e) {
      asset = null
    }
    if (!asset) {
      print("LocalSnapToken: no Assets/Local/rsg-token.json, so Spatial Image stays flat (setup: MemoriesServer/README.md).")
      return
    }
    try {
      const data = JSON.parse(asset.getString())
      const token = data && typeof data.snapToken === "string" ? data.snapToken.trim() : ""
      if (token.length === 0) {
        print("LocalSnapToken: rsg-token.json has no snapToken (a placeholder), so Spatial Image stays flat.")
        return
      }
      RemoteServiceGatewayCredentials.setApiToken(AvaliableApiTypes.Snap, token)
      print(`LocalSnapToken: Snap token loaded (${token.length} characters).`)
    } catch (e) {
      print("LocalSnapToken: could not read rsg-token.json.")
    }
  }
}
