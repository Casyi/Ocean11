"""Send a photo to the memories server, wait for the memory and check it, like the Lens will.

    python test_client.py photo.jpg [--url https://...trycloudflare.com] [--fov-deg 64] [--save-ply out.ply]

Reads the access key from MEMORY_SERVER_KEY or local/server-key.txt. --save-ply writes the decoded
memory as a standard splat .ply in Lens axes, so it can be imported into Lens Studio (flipXY off)
and compared with the original.
"""

from __future__ import annotations

import argparse
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

from splat_pack import SH_C0, unpack

BASE = Path(__file__).resolve().parent


def key() -> str | None:
    env = os.environ.get("MEMORY_SERVER_KEY", "").strip()
    if env:
        return env
    f = BASE / "local" / "server-key.txt"
    return f.read_text(encoding="utf-8").strip() if f.exists() else None


def call(method: str, url: str, body: bytes | None = None, ctype: str | None = None):
    req = urllib.request.Request(url, data=body, method=method)
    k = key()
    if k:
        req.add_header("X-Memory-Key", k)
    if ctype:
        req.add_header("Content-Type", ctype)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def save_ply(path: str, s) -> None:
    from plyfile import PlyData, PlyElement
    fields = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
              "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
    arr = np.empty(s.count, dtype=[(k, "f4") for k in fields])
    arr["x"], arr["y"], arr["z"] = s.positions[:, 0], s.positions[:, 1], s.positions[:, 2]
    dc = (s.colors[:, :3] - 0.5) / SH_C0
    arr["f_dc_0"], arr["f_dc_1"], arr["f_dc_2"] = dc[:, 0], dc[:, 1], dc[:, 2]
    a = np.clip(s.colors[:, 3], 1e-4, 1 - 1e-4)
    arr["opacity"] = np.log(a / (1 - a))
    ls = np.log(s.scales)
    arr["scale_0"], arr["scale_1"], arr["scale_2"] = ls[:, 0], ls[:, 1], ls[:, 2]
    for i in range(4):
        arr[f"rot_{i}"] = s.rotations[:, i]
    PlyData([PlyElement.describe(arr, "vertex")], text=False).write(path)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("photo")
    ap.add_argument("--url", default="http://127.0.0.1:8787")
    ap.add_argument("--fov-deg", type=float, default=None)
    ap.add_argument("--save-ply", default=None)
    a = ap.parse_args()
    base = a.url.rstrip("/")

    status, body, _ = call("GET", base + "/health")
    print("health:", status, body.decode())

    photo = Path(a.photo).read_bytes()
    query = f"?fov_deg={a.fov_deg}" if a.fov_deg else ""
    t0 = time.time()
    status, body, _ = call("POST", base + "/memories" + query, photo, "image/jpeg")
    print("upload:", status, body.decode())
    if status != 202:
        return
    job = json.loads(body)

    while True:
        time.sleep(2)
        status, body, _ = call("GET", f"{base}/memories/{job['id']}")
        info = json.loads(body)
        if info["status"] in ("done", "failed"):
            print("status:", info)
            break
    if info["status"] != "done":
        return

    status, data, headers = call("GET", f"{base}/memories/{job['id']}/splat")
    total = time.time() - t0
    s = unpack(data)
    print(f"download: {status}, {len(data) / 1024:.0f} KB, {s.count} splats, {total:.1f}s from upload to memory")
    size = s.positions.max(0) - s.positions.min(0)
    lo, hi = np.percentile(s.positions, 2, 0), np.percentile(s.positions, 98, 0)
    print("bounds (cm, 2-98%):", (hi - lo).round(0), "full:", size.round(0))
    print("median splat size (cm):", np.median(s.scales).round(2), "opacity median:", np.median(s.colors[:, 3]).round(2))
    if a.save_ply:
        save_ply(a.save_ply, s)
        print("saved", a.save_ply)


if __name__ == "__main__":
    main()
