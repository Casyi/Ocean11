"""Thin an ML Sharp Gaussian splat for SPECS and pack it into the compact MSP1 format.

Thinning follows sharp_to_specs.py from the proof of concept: drop nearly invisible splats,
keep the ones inside the photo's frame, cut off far haze, pick `count` splats weighted by how
much each one shows, enlarge them so the thinner cloud still covers the picture, then convert
to Lens Studio axes (x right, y up, z towards the viewer) and centimetres.

MSP1 ("memory splat, version 1"), little-endian, 48 + 17 * N bytes:

    offset          type          content
    0               char[4]       "MSP1"
    4               uint32        N, number of splats
    8               float32[3]    position minimum (cm)
    20              float32[3]    position maximum (cm)
    32              float32       log scale minimum (natural log of cm)
    36              float32       log scale maximum
    40              uint32        flags (0)
    44              uint32        reserved (0)
    48              uint16[3N]    positions, x y z per splat, 0..65535 between minimum and maximum
    48 + 6N         uint8[3N]     scales, log-quantised between log scale minimum and maximum
    48 + 9N         int8[4N]      rotations, quaternion w x y z, times 127
    48 + 13N        uint8[4N]     colour r g b and opacity, 0..255

The Lens decodes it into the four Float32Arrays of GaussianSplattingAsset.createFromBuffers:
positions and scales in cm, rotations w x y z, colours r g b a from 0 to 1.
"""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass

import numpy as np
from plyfile import PlyData

FIELDS = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
          "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
SH_C0 = 0.28209479177387814
MAGIC = b"MSP1"
HEADER = struct.Struct("<4sI3f3f2fII")  # 48 bytes


@dataclass
class ThinSettings:
    count: int = 50_000
    min_alpha: float = 0.03
    max_scale_m: float = 0.25
    max_depth_m: float = 30.0  # 0 keeps everything; cuts the haze a pale sky turns into
    drop_sky: bool = False
    sky_bright: float = 0.80
    sky_sat: float = 0.18
    grow: float = 0.85  # how much kept splats are enlarged to cover the dropped ones (x sqrt(visible/count))
    seed: int = 1


@dataclass
class Splats:
    """Splats in Lens axes: positions and scales in cm, rotation w x y z, colour and opacity 0..1."""
    positions: np.ndarray  # (N, 3) float32
    scales: np.ndarray     # (N, 3) float32, linear
    rotations: np.ndarray  # (N, 4) float32, w x y z
    colors: np.ndarray     # (N, 4) float32, r g b a

    @property
    def count(self) -> int:
        return len(self.positions)


def thin_ply(src_path: str, settings: ThinSettings) -> tuple[Splats, dict]:
    """Read an ML Sharp .ply and return thinned splats in Lens axes, plus a small report."""
    ply = PlyData.read(src_path)
    v = ply["vertex"].data
    d = {k: np.asarray(v[k], dtype=np.float32) for k in FIELDS}
    n0 = len(d["x"])

    alpha = 1.0 / (1.0 + np.exp(-d["opacity"]))
    keep = alpha >= settings.min_alpha

    names = [e.name for e in ply.elements]
    if "intrinsic" in names and "image_size" in names:
        k_mat = np.asarray(ply["intrinsic"].data["intrinsic"], dtype=np.float64).reshape(3, 3)
        w, h = [int(x) for x in ply["image_size"].data["image_size"]]
        z = np.maximum(d["z"], 1e-4)
        u = k_mat[0, 0] * d["x"] / z + k_mat[0, 2]
        vv = k_mat[1, 1] * d["y"] / z + k_mat[1, 2]
        keep &= (u >= 0) & (u < w) & (vv >= 0) & (vv < h) & (d["z"] > 0)

    if settings.max_depth_m > 0:
        keep &= ~(d["z"] > settings.max_depth_m)

    if settings.drop_sky:
        rgb = np.clip(0.5 + SH_C0 * np.stack([d["f_dc_0"], d["f_dc_1"], d["f_dc_2"]], 1), 0, 1)
        mx, mn = rgb.max(1), rgb.min(1)
        sat = (mx - mn) / np.maximum(mx, 1e-4)
        keep &= ~((mx > settings.sky_bright) & (sat < settings.sky_sat))

    idx = np.nonzero(keep)[0]
    n1 = len(idx)
    if n1 == 0:
        raise ValueError("no visible splats left after filtering")
    s = np.exp(np.stack([d["scale_0"], d["scale_1"], d["scale_2"]], 1)[idx])
    s_sorted = np.sort(s, axis=1)
    weight = alpha[idx] * s_sorted[:, 1] * s_sorted[:, 2]
    weight = weight / weight.sum()

    count = min(settings.count, n1)
    rng = np.random.default_rng(settings.seed)
    pick = rng.choice(n1, size=count, replace=False, p=weight) if count < n1 else np.arange(n1)
    sel = idx[pick]
    grow = math.sqrt(n1 / count) * settings.grow

    # Lens axes: 180 degrees about X, (x, y, z) -> (x, -y, -z), quaternion q -> qx * q, metres -> cm.
    pos = np.stack([d["x"][sel], -d["y"][sel], -d["z"][sel]], 1) * 100.0
    scl = np.minimum(np.exp(np.stack([d["scale_0"][sel], d["scale_1"][sel], d["scale_2"][sel]], 1)) * grow,
                     settings.max_scale_m) * 100.0
    w0, x0, y0, z0 = d["rot_0"][sel], d["rot_1"][sel], d["rot_2"][sel], d["rot_3"][sel]
    rot = np.stack([-x0, w0, -z0, y0], 1)
    rot = rot / np.maximum(np.linalg.norm(rot, axis=1, keepdims=True), 1e-8)
    rgb = np.clip(0.5 + SH_C0 * np.stack([d["f_dc_0"][sel], d["f_dc_1"][sel], d["f_dc_2"][sel]], 1), 0, 1)
    col = np.concatenate([rgb, alpha[sel][:, None]], 1)

    splats = Splats(pos.astype(np.float32), scl.astype(np.float32), rot.astype(np.float32), col.astype(np.float32))
    report = {"splats_in": int(n0), "visible": int(n1), "kept": int(count), "grow": round(grow, 2)}
    return splats, report


def pack(splats: Splats) -> bytes:
    """Pack splats into MSP1 bytes."""
    n = splats.count
    pmin = splats.positions.min(0)
    pmax = splats.positions.max(0)
    span = np.maximum(pmax - pmin, 1e-6)
    pq = np.clip(np.round((splats.positions - pmin) / span * 65535.0), 0, 65535).astype("<u2")

    log_s = np.log(np.maximum(splats.scales, 1e-6))
    lmin, lmax = float(log_s.min()), float(log_s.max())
    lspan = max(lmax - lmin, 1e-6)
    sq = np.clip(np.round((log_s - lmin) / lspan * 255.0), 0, 255).astype(np.uint8)

    rq = np.clip(np.round(splats.rotations * 127.0), -127, 127).astype(np.int8)
    cq = np.clip(np.round(splats.colors * 255.0), 0, 255).astype(np.uint8)

    header = HEADER.pack(MAGIC, n, *pmin.tolist(), *pmax.tolist(), lmin, lmax, 0, 0)
    return b"".join([header, pq.tobytes(), sq.tobytes(), rq.tobytes(), cq.tobytes()])


def unpack(data: bytes) -> Splats:
    """Decode MSP1 bytes the same way the Lens does (used to test the format)."""
    magic, n, *rest = HEADER.unpack_from(data, 0)
    if magic != MAGIC:
        raise ValueError("not an MSP1 file")
    pmin = np.array(rest[0:3], np.float32)
    pmax = np.array(rest[3:6], np.float32)
    lmin, lmax = rest[6], rest[7]
    o = HEADER.size
    pq = np.frombuffer(data, "<u2", 3 * n, o).reshape(n, 3)
    o += 6 * n
    sq = np.frombuffer(data, np.uint8, 3 * n, o).reshape(n, 3)
    o += 3 * n
    rq = np.frombuffer(data, np.int8, 4 * n, o).reshape(n, 4)
    o += 4 * n
    cq = np.frombuffer(data, np.uint8, 4 * n, o).reshape(n, 4)
    pos = pmin + pq.astype(np.float32) / 65535.0 * (pmax - pmin)
    scl = np.exp(lmin + sq.astype(np.float32) / 255.0 * (lmax - lmin))
    rot = rq.astype(np.float32) / 127.0
    rot = rot / np.maximum(np.linalg.norm(rot, axis=1, keepdims=True), 1e-8)
    col = cq.astype(np.float32) / 255.0
    return Splats(pos.astype(np.float32), scl.astype(np.float32), rot.astype(np.float32), col)
