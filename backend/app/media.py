"""Media inspection and derivative generation built on ffmpeg/ffprobe."""

import array
import json
import os
import subprocess

from .db import DATA_DIR

MEDIA_DIR = os.path.join(DATA_DIR, "media")
THUMB_DIR = os.path.join(DATA_DIR, "thumbs")
EXPORT_DIR = os.path.join(DATA_DIR, "exports")

for _dir in (MEDIA_DIR, THUMB_DIR, EXPORT_DIR):
    os.makedirs(_dir, exist_ok=True)

VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".mts"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}


def kind_for_extension(ext: str) -> str:
    ext = ext.lower()
    if ext in VIDEO_EXT:
        return "video"
    if ext in AUDIO_EXT:
        return "audio"
    if ext in IMAGE_EXT:
        return "image"
    raise ValueError(f"Unsupported file type: {ext or 'unknown'}")


def _run(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(args, capture_output=True)


def _parse_fps(value: str | None) -> float:
    if not value or value in ("0/0", "N/A"):
        return 0.0
    try:
        if "/" in value:
            num, den = value.split("/", 1)
            den_f = float(den)
            return round(float(num) / den_f, 3) if den_f else 0.0
        return round(float(value), 3)
    except (ValueError, ZeroDivisionError):
        return 0.0


def probe(path: str) -> dict:
    """Return duration/geometry/codec facts for a media file."""
    proc = _run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]
    )
    if proc.returncode != 0:
        raise ValueError(proc.stderr.decode("utf-8", "ignore").strip() or "ffprobe failed")
    data = json.loads(proc.stdout or b"{}")
    streams = data.get("streams") or []
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = 0.0
    try:
        duration = float(data.get("format", {}).get("duration") or 0.0)
    except (TypeError, ValueError):
        duration = 0.0
    if not duration and video:
        try:
            duration = float(video.get("duration") or 0.0)
        except (TypeError, ValueError):
            duration = 0.0

    return {
        "duration": duration,
        "width": int(video.get("width") or 0) if video else 0,
        "height": int(video.get("height") or 0) if video else 0,
        "fps": _parse_fps(video.get("r_frame_rate") if video else None),
        "has_audio": bool(audio),
    }


def make_thumbnail(path: str, kind: str, asset_id: str) -> str | None:
    if kind == "audio":
        return None
    dest = os.path.join(THUMB_DIR, f"{asset_id}.jpg")
    args = ["ffmpeg", "-v", "error", "-y"]
    if kind == "video":
        args += ["-ss", "0.5"]
    args += ["-i", path, "-frames:v", "1", "-vf", "scale=480:-2", dest]
    proc = _run(args)
    return dest if proc.returncode == 0 and os.path.exists(dest) else None


def make_waveform(path: str, buckets: int = 600) -> list[float] | None:
    """Downsample the audio track to normalized peaks for timeline drawing."""
    proc = _run(
        ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "4000", "-f", "s16le", "-"]
    )
    raw = proc.stdout or b""
    if proc.returncode != 0 or len(raw) < 2:
        return None
    samples = array.array("h")
    samples.frombytes(raw[: len(raw) // 2 * 2])
    if not samples:
        return None
    step = max(1, len(samples) // buckets)
    peaks: list[float] = []
    for i in range(buckets):
        chunk = samples[i * step : (i + 1) * step]
        if not chunk:
            peaks.append(0.0)
            continue
        peak = max(abs(min(chunk)), abs(max(chunk))) / 32768.0
        peaks.append(round(peak, 3))
    return peaks


def ffprobe_summary(path: str) -> dict:
    """Lightweight stream summary used to verify rendered output."""
    proc = _run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", path])
    if proc.returncode != 0:
        return {}
    data = json.loads(proc.stdout or b"{}")
    streams = data.get("streams") or []
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    return {
        "has_video": bool(video),
        "has_audio": bool(audio),
        "width": int(video.get("width") or 0) if video else 0,
        "height": int(video.get("height") or 0) if video else 0,
    }
