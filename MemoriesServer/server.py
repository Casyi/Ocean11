"""Memories server: turns a photo from the glasses into a Gaussian splat memory.

Runs on the laptop next to Apple ML Sharp, which stays loaded on the graphics card between photos.
The glasses reach it over https through a Cloudflare tunnel (see run_server.ps1).

    POST /memories              upload a photo (JPEG or PNG bytes, or JSON {"image": base64}).
                                Optional query: fov_deg (horizontal field of view of the photo) or
                                focal_px. Answers 202 {"id", "status", "position", "eta_seconds"}.
    GET  /memories/<id>         {"id", "status": queued | working | done | failed, ...}
    GET  /memories/<id>/splat   the finished memory in MSP1 format (see splat_pack.py)
    GET  /health                {"ok", "ready", "queue"}, no key needed
    GET  /stats                 counts of photos received, converted and failed

Every request except /health needs the header X-Memory-Key. The key is read from the environment
variable MEMORY_SERVER_KEY or from local/server-key.txt, which is created on first start; git
ignores local/. Photos and the raw 66 MB splats are deleted as soon as a memory is made, and
finished memories after an hour.

Run with the Python that has ML Sharp installed, for example:
    <ml-sharp>/.venv/Scripts/python.exe server.py --checkpoint <ml-sharp>/models/sharp_2572gikvuh.pt
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import io
import json
import math
import queue
import secrets
import shutil
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image

from splat_pack import ThinSettings, pack, thin_ply

BASE = Path(__file__).resolve().parent
LOCAL = BASE / "local"
JOBS_DIR = LOCAL / "jobs"
STATS_FILE = LOCAL / "stats.jsonl"
KEY_FILE = LOCAL / "server-key.txt"
KEEP_DONE_SECONDS = 3600
STATS_LOCK = threading.Lock()


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def record(event: str, **fields) -> None:
    """Append one line to local/stats.jsonl: the usage count of the memories server."""
    line = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "event": event, **fields}
    with STATS_LOCK, STATS_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(line) + "\n")


@dataclass
class Job:
    id: str
    image_ext: str
    fov_deg: float | None
    focal_px: float | None
    status: str = "queued"
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    error: str | None = None
    report: dict = field(default_factory=dict)
    size_bytes: int = 0

    @property
    def folder(self) -> Path:
        return JOBS_DIR / self.id

    def public(self, eta: float | None = None) -> dict:
        out = {"id": self.id, "status": self.status}
        if self.status in ("queued", "working") and eta is not None:
            out["eta_seconds"] = round(eta)
        if self.status == "done":
            out["seconds"] = round(self.finished - self.created, 1)
            out["splats"] = self.report.get("kept")
            out["bytes"] = self.size_bytes
        if self.status == "failed":
            out["error"] = self.error
        return out


class Converter:
    """Holds ML Sharp on the graphics card and turns one photo into one MSP1 memory."""

    def __init__(self, checkpoint: str | None, settings: ThinSettings):
        import torch
        from sharp.cli.predict import predict_image  # loads the renderer too: do it now, not on the first photo
        from sharp.models import PredictorParams, create_predictor
        from sharp.utils import io as sharp_io
        from sharp.utils.gaussians import save_ply

        self.torch = torch
        self.predict_image = predict_image
        self.load_rgb = sharp_io.load_rgb
        self.save_ply = save_ply
        self.settings = settings
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        t0 = time.time()
        if checkpoint:
            state = torch.load(checkpoint, weights_only=True)
        else:
            from sharp.cli.predict import DEFAULT_MODEL_URL
            state = torch.hub.load_state_dict_from_url(DEFAULT_MODEL_URL, progress=True)
        self.predictor = create_predictor(PredictorParams())
        self.predictor.load_state_dict(state)
        self.predictor.eval()
        self.predictor.to(self.device)
        log(f"ML Sharp loaded on {self.device} in {time.time() - t0:.1f}s")

    def convert(self, job: Job) -> bytes:
        photo = job.folder / f"photo{job.image_ext}"
        raw = job.folder / "raw.ply"
        t0 = time.time()
        image, _, f_px = self.load_rgb(photo)
        height, width = image.shape[:2]
        if job.focal_px:
            f_px = job.focal_px
        elif job.fov_deg:
            f_px = (width / 2.0) / math.tan(math.radians(job.fov_deg) / 2.0)
        gaussians = self.predict_image(self.predictor, image, f_px, self.torch.device(self.device))
        self.save_ply(gaussians, f_px, (height, width), raw)
        t1 = time.time()
        splats, report = thin_ply(str(raw), self.settings)
        data = pack(splats)
        t2 = time.time()
        job.report = {**report, "photo": f"{width}x{height}", "focal_px": round(float(f_px), 1),
                      "model_s": round(t1 - t0, 1), "thin_s": round(t2 - t1, 1)}
        # The photo and the raw splats are no longer needed: keep only the memory itself.
        photo.unlink(missing_ok=True)
        raw.unlink(missing_ok=True)
        return data


class Server:
    def __init__(self, converter: Converter, key: str | None, max_upload: int, max_queue: int):
        self.converter = converter
        self.key = key
        self.max_upload = max_upload
        self.max_queue = max_queue
        self.jobs: dict[str, Job] = {}
        self.lock = threading.Lock()
        self.queue: queue.Queue[str] = queue.Queue()
        self.recent_seconds: list[float] = []
        threading.Thread(target=self.worker, daemon=True).start()

    # ---- jobs ----

    def eta(self, job: Job) -> float:
        avg = sum(self.recent_seconds) / len(self.recent_seconds) if self.recent_seconds else 60.0
        if job.status == "working":
            return max(5.0, avg - (time.time() - (job.started or time.time())))
        ahead = sum(1 for j in self.jobs.values() if j.status == "queued" and j.created < job.created)
        working = any(j.status == "working" for j in self.jobs.values())
        return avg * (ahead + 1 + (1 if working else 0))

    def submit(self, image_bytes: bytes, ext: str, fov_deg: float | None, focal_px: float | None) -> Job:
        with self.lock:
            waiting = sum(1 for j in self.jobs.values() if j.status in ("queued", "working"))
            if waiting >= self.max_queue:
                raise OverflowError("queue full")
            job = Job(id=uuid.uuid4().hex[:12], image_ext=ext, fov_deg=fov_deg, focal_px=focal_px)
            job.folder.mkdir(parents=True, exist_ok=True)
            (job.folder / f"photo{ext}").write_bytes(image_bytes)
            self.jobs[job.id] = job
        self.queue.put(job.id)
        record("received", id=job.id, bytes=len(image_bytes))
        log(f"job {job.id}: photo received ({len(image_bytes) // 1024} KB)")
        return job

    def worker(self) -> None:
        while True:
            job_id = self.queue.get()
            job = self.jobs.get(job_id)
            if job is None:
                continue
            job.status = "working"
            job.started = time.time()
            try:
                data = self.converter.convert(job)
                (job.folder / "memory.mspl").write_bytes(data)
                job.size_bytes = len(data)
                job.finished = time.time()
                job.status = "done"
                seconds = job.finished - job.started
                self.recent_seconds = (self.recent_seconds + [seconds])[-5:]
                record("done", id=job.id, seconds=round(job.finished - job.created, 1),
                       bytes=len(data), splats=job.report.get("kept"))
                log(f"job {job.id}: done in {job.finished - job.created:.1f}s, "
                    f"{job.report.get('kept')} splats, {len(data) // 1024} KB, {job.report}")
            except Exception as exc:  # the Lens shows its fallback memory when this happens
                job.finished = time.time()
                job.status = "failed"
                job.error = type(exc).__name__
                record("failed", id=job.id, error=job.error)
                log(f"job {job.id}: failed: {exc!r}")
                for name in ("raw.ply",):
                    (job.folder / name).unlink(missing_ok=True)
                for p in job.folder.glob("photo.*"):
                    p.unlink(missing_ok=True)
            self.cleanup()

    def cleanup(self) -> None:
        now = time.time()
        with self.lock:
            for job_id, job in list(self.jobs.items()):
                if job.finished and now - job.finished > KEEP_DONE_SECONDS:
                    shutil.rmtree(job.folder, ignore_errors=True)
                    del self.jobs[job_id]

    def stats(self) -> dict:
        counts = {"received": 0, "done": 0, "failed": 0}
        per_day: dict[str, dict[str, int]] = {}
        seconds: list[float] = []
        if STATS_FILE.exists():
            for line in STATS_FILE.read_text(encoding="utf-8").splitlines():
                try:
                    e = json.loads(line)
                except json.JSONDecodeError:
                    continue
                ev = e.get("event")
                if ev not in counts:
                    continue
                counts[ev] += 1
                day = per_day.setdefault(e["time"][:10], {"received": 0, "done": 0, "failed": 0})
                day[ev] += 1
                if ev == "done" and "seconds" in e:
                    seconds.append(float(e["seconds"]))
        avg = round(sum(seconds) / len(seconds), 1) if seconds else None
        return {**counts, "average_seconds": avg, "per_day": per_day}


def make_handler(server: Server):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # keep the console to our own lines
            pass

        def send_json(self, code: int, body: dict) -> None:
            data = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def authorised(self) -> bool:
            if server.key is None:
                return True
            given = self.headers.get("X-Memory-Key", "")
            if given and hmac.compare_digest(given.encode(), server.key.encode()):
                return True
            self.send_json(401, {"error": "missing or wrong X-Memory-Key"})
            return False

        def do_GET(self):
            url = urlparse(self.path)
            parts = [p for p in url.path.split("/") if p]
            if parts == ["health"]:
                ready = server.converter is not None
                waiting = sum(1 for j in server.jobs.values() if j.status in ("queued", "working"))
                return self.send_json(200, {"ok": True, "ready": ready, "queue": waiting})
            if not self.authorised():
                return
            if parts == ["stats"]:
                return self.send_json(200, server.stats())
            if len(parts) >= 2 and parts[0] == "memories":
                job = server.jobs.get(parts[1])
                if job is None:
                    return self.send_json(404, {"error": "unknown id"})
                if len(parts) == 2:
                    return self.send_json(200, job.public(server.eta(job)))
                if len(parts) == 3 and parts[2] == "splat":
                    if job.status != "done":
                        return self.send_json(409, job.public(server.eta(job)))
                    data = (job.folder / "memory.mspl").read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("X-Splat-Count", str(job.report.get("kept", 0)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
            self.send_json(404, {"error": "not found"})

        def do_POST(self):
            url = urlparse(self.path)
            if url.path.rstrip("/") != "/memories":
                return self.send_json(404, {"error": "not found"})
            if not self.authorised():
                return
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0:
                return self.send_json(400, {"error": "empty body"})
            if length > server.max_upload:
                return self.send_json(413, {"error": f"photo larger than {server.max_upload // (1024 * 1024)} MB"})
            body = self.rfile.read(length)
            query = parse_qs(url.query)
            fov = _num(query.get("fov_deg", [None])[0])
            focal = _num(query.get("focal_px", [None])[0])
            ctype = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
            try:
                if ctype == "application/json":
                    payload = json.loads(body.decode("utf-8"))
                    fov = _num(payload.get("fov_deg")) or fov
                    focal = _num(payload.get("focal_px")) or focal
                    image_bytes = base64.b64decode(payload["image"], validate=False)
                elif ctype == "text/plain":
                    image_bytes = base64.b64decode(body, validate=False)
                else:
                    image_bytes = body
                with Image.open(io.BytesIO(image_bytes)) as im:
                    fmt = (im.format or "").upper()
                    im.verify()
            except (KeyError, ValueError, binascii.Error, OSError):
                return self.send_json(400, {"error": "body is not a JPEG or PNG photo"})
            if fmt not in ("JPEG", "PNG"):
                return self.send_json(400, {"error": "send a JPEG or PNG photo"})
            try:
                job = server.submit(image_bytes, ".jpg" if fmt == "JPEG" else ".png", fov, focal)
            except OverflowError:
                return self.send_json(503, {"error": "busy, try again in a minute"})
            position = sum(1 for j in server.jobs.values() if j.status == "queued" and j.created <= job.created)
            self.send_json(202, {**job.public(server.eta(job)), "position": position})

    return Handler


def _num(value) -> float | None:
    try:
        v = float(value)
        return v if math.isfinite(v) and v > 0 else None
    except (TypeError, ValueError):
        return None


def load_key(no_key: bool) -> str | None:
    import os
    if no_key:
        return None
    env = os.environ.get("MEMORY_SERVER_KEY", "").strip()
    if env:
        return env
    if KEY_FILE.exists():
        key = KEY_FILE.read_text(encoding="utf-8").strip()
        if key:
            return key
    key = secrets.token_urlsafe(24)
    KEY_FILE.write_text(key + "\n", encoding="utf-8")
    log(f"created a new access key in {KEY_FILE}")
    return key


def main() -> None:
    ap = argparse.ArgumentParser(description="Memories server: photo in, Gaussian splat memory out.")
    ap.add_argument("--host", default="127.0.0.1", help="the tunnel connects here; keep it local")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--checkpoint", default=None, help="ML Sharp .pt file; downloads it (2.8 GB) when left out")
    ap.add_argument("--count", type=int, default=100_000, help="splats per memory: 100,000 is 1.70 MB in MSP1; 150,000 lagged on SPECS")
    ap.add_argument("--grow", type=float, default=0.65,
                    help="how much kept splats grow to cover dropped ones; lower is sharper but opens gaps from the side")
    ap.add_argument("--max-depth-m", type=float, default=30.0, help="drop splats farther than this (0 keeps all)")
    ap.add_argument("--drop-sky", action="store_true", help="remove bright colourless sky splats")
    ap.add_argument("--max-upload-mb", type=float, default=12.0)
    ap.add_argument("--max-queue", type=int, default=6)
    ap.add_argument("--no-key", action="store_true", help="accept requests without X-Memory-Key (local tests only)")
    a = ap.parse_args()

    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    key = load_key(a.no_key)
    settings = ThinSettings(count=a.count, grow=a.grow, max_depth_m=a.max_depth_m, drop_sky=a.drop_sky)
    converter = Converter(a.checkpoint, settings)
    server = Server(converter, key, int(a.max_upload_mb * 1024 * 1024), a.max_queue)
    httpd = ThreadingHTTPServer((a.host, a.port), make_handler(server))
    log(f"memories server listening on http://{a.host}:{a.port}")
    log("access key: " + ("not required (--no-key)" if key is None else f"required, {len(key)} characters, in {KEY_FILE if KEY_FILE.exists() else 'MEMORY_SERVER_KEY'}"))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        log("stopping")


if __name__ == "__main__":
    sys.exit(main())
