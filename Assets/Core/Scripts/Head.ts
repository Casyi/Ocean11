// Head.ts
// Shared: the wearer's head (the scene's main camera) and "in front of the user" maths.
// Plain module, no component: import { Head } from "../../Core/Scripts/Head" and call it.
// The camera is found once (a perspective camera with DeviceTracking, else the first
// perspective camera) and cached for the rest of the Lens run.

let cachedObject: SceneObject | null = null

function findCameraObject(): SceneObject | null {
  let fallback: SceneObject | null = null
  const visit = (obj: SceneObject): SceneObject | null => {
    const cam = obj.getComponent("Component.Camera") as Camera
    if (cam && cam.type === Camera.Type.Perspective) {
      if (obj.getComponent("Component.DeviceTracking")) return obj
      if (fallback === null) fallback = obj
    }
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const found = visit(obj.getChild(i))
      if (found) return found
    }
    return null
  }
  for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
    const found = visit(global.scene.getRootObject(i))
    if (found) return found
  }
  return fallback
}

export const Head = {
  /** The main camera's object. Null only if the scene has no perspective camera. */
  object(): SceneObject | null {
    if (cachedObject && isNull(cachedObject)) cachedObject = null
    if (!cachedObject) cachedObject = findCameraObject()
    return cachedObject
  },

  camera(): Camera | null {
    const o = Head.object()
    return o ? (o.getComponent("Component.Camera") as Camera) : null
  },

  transform(): Transform | null {
    const o = Head.object()
    return o ? o.getTransform() : null
  },

  position(): vec3 {
    const t = Head.transform()
    return t ? t.getWorldPosition() : vec3.zero()
  },

  /** Where the wearer looks (camera looks down its -Z). */
  forward(): vec3 {
    const t = Head.transform()
    return t ? t.forward.uniformScale(-1) : new vec3(0, 0, -1)
  },

  /** True when the point is within `degrees` of where the wearer looks (so it is in view). */
  sees(point: vec3, degrees: number): boolean {
    const to = point.sub(Head.position())
    if (to.length < 1) return true
    const cos = to.normalize().dot(Head.forward())
    return cos >= Math.cos(degrees * Math.PI / 180)
  },

  /** Look direction flattened onto the floor plane, normalized. */
  flatForward(): vec3 {
    const f = Head.forward()
    const flat = new vec3(f.x, 0, f.z)
    return flat.length < 0.001 ? new vec3(0, 0, -1) : flat.normalize()
  },

  /** Right of the flat look direction. */
  flatRight(): vec3 {
    const f = Head.flatForward()
    return new vec3(-f.z, 0, f.x)
  },

  /** A point `dist` cm ahead along the flat look direction, `up` cm above eye height, `right` cm to the right. */
  inFront(dist: number, up: number = 0, right: number = 0): vec3 {
    return Head.position()
      .add(Head.flatForward().uniformScale(dist))
      .add(new vec3(0, up, 0))
      .add(Head.flatRight().uniformScale(right))
  },

  /** Rotation that makes an object's +Z face the wearer, staying upright. */
  faceUser(from: vec3): quat {
    const to = Head.position().sub(from)
    const flat = new vec3(to.x, 0, to.z)
    return quat.lookAt(flat.length < 0.001 ? new vec3(0, 0, 1) : flat.normalize(), vec3.up())
  },

  /** Flat distance (cm, ignoring height) from the wearer to a point. */
  flatDistanceTo(p: vec3): number {
    const h = Head.position()
    const dx = p.x - h.x
    const dz = p.z - h.z
    return Math.sqrt(dx * dx + dz * dz)
  },
}
