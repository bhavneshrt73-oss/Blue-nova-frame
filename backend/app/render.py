"""Timeline -> ffmpeg filtergraph compiler and render runner.

The renderer compiles the project's tracks and clips into a single
``-filter_complex`` graph: video clips are trimmed, retimed, fitted to the
canvas and overlaid at their timeline offsets on a black base; text clips are
burned in with drawtext; every audible clip is trimmed, retimed, delayed to its
offset and summed into one stereo mix.
"""

import json
import os
import re
import shutil
import subprocess
import threading
from datetime import datetime

from .db import SessionLocal
from .media import EXPORT_DIR
from .models import Asset, Clip, Project, RenderJob, Track

FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_FALLBACKS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]


def _font_path() -> str:
    for candidate in FONT_FALLBACKS:
        if os.path.exists(candidate):
            return candidate
    return FONT_FALLBACKS[0]


def _atempo_chain(speed: float) -> list[str]:
    """atempo only accepts 0.5-2.0, so long retimes are chained."""
    speed = max(0.05, float(speed or 1.0))
    filters: list[str] = []
    value = speed
    while value > 2.0:
        filters.append("atempo=2.0")
        value /= 2.0
    while value < 0.5:
        filters.append("atempo=0.5")
        value *= 2.0
    if abs(value - 1.0) > 1e-6:
        filters.append(f"atempo={value:.6f}")
    return filters


def _hex_to_ff(color: str | None, fallback: str = "#ffffff") -> str:
    raw = (color or fallback).strip()
    if raw.startswith("#"):
        raw = raw[1:]
    if not re.fullmatch(r"[0-9a-fA-F]{6}", raw):
        raw = fallback.lstrip("#")
    return f"0x{raw.upper()}"


def timeline_duration(clips: list[Clip]) -> float:
    return max([c.start + c.duration for c in clips] + [1.0])


def build_filtergraph(project: Project, tracks: list[Track], workdir: str):
    """Return (input_args, filtergraph, total_duration)."""
    width = int(project.width or 1280)
    height = int(project.height or 720)
    fps = float(project.fps or 30.0)
    fps_arg = f"{fps:g}"

    all_clips = [c for t in tracks for c in t.clips]
    total = timeline_duration(all_clips)

    inputs: list[list[str]] = [
        ["-f", "lavfi", "-i", f"color=c=black:s={width}x{height}:r={fps_arg}:d={total:.3f}"]
    ]
    next_input = 1
    graph: list[str] = []
    video_chain = "0:v"
    audio_labels: list[str] = []
    text_files: dict[str, str] = {}

    def add_input(args: list[str]) -> int:
        nonlocal next_input
        inputs.append(args)
        idx = next_input
        next_input += 1
        return idx

    video_tracks = sorted([t for t in tracks if t.kind == "video"], key=lambda t: t.position or 0)
    text_tracks = sorted([t for t in tracks if t.kind == "text"], key=lambda t: t.position or 0)
    audio_tracks = [t for t in tracks if t.kind == "audio"]

    # --- video / image clips, painted bottom track first -------------------
    for track in video_tracks:
        for clip in sorted(track.clips, key=lambda c: c.start):
            if clip.kind == "text" or not clip.asset:
                continue
            asset: Asset = clip.asset
            speed = max(0.05, float(clip.speed or 1.0))
            source_span = max(0.05, float(clip.duration) * speed)
            in_point = max(0.0, float(clip.in_point or 0.0))

            if asset.kind == "image":
                idx = add_input(
                    ["-loop", "1", "-framerate", fps_arg, "-t", f"{source_span:.3f}", "-i", asset.path]
                )
            else:
                idx = add_input(["-i", asset.path])

            clip_filters = [
                f"trim=start={in_point:.3f}:end={in_point + source_span:.3f}",
                "setpts=PTS-STARTPTS" if asset.kind == "image" else f"setpts=(PTS-STARTPTS)/{speed:.6f}",
                f"fps={fps_arg}",
                f"scale={width}:{height}:force_original_aspect_ratio=decrease",
                f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black",
                "setsar=1",
                f"setpts=PTS+{float(clip.start):.3f}/TB",
            ]
            graph.append(f"[{idx}:v]{','.join(clip_filters)}[vc{clip.id}]")
            graph.append(
                f"[{video_chain}][vc{clip.id}]overlay=eof_action=pass:repeatlast=0:"
                f"enable='between(t,{float(clip.start):.3f},{float(clip.start) + float(clip.duration):.3f})'"
                f"[vo{clip.id}]"
            )
            video_chain = f"vo{clip.id}"

            if asset.kind == "video" and asset.has_audio and float(clip.volume or 0) > 0:
                audio_labels.append(
                    _audio_chain(
                        graph,
                        src=f"{idx}:a",
                        clip=clip,
                        speed=speed,
                        source_span=source_span,
                        in_point=in_point,
                        label=f"av{clip.id}",
                    )
                )

    # --- burned-in text ---------------------------------------------------
    for track in text_tracks:
        for clip in sorted(track.clips, key=lambda c: c.start):
            style = clip.style or {}
            text_path = os.path.join(workdir, f"text_{clip.id}.txt")
            with open(text_path, "w", encoding="utf-8") as handle:
                handle.write(clip.text or "")
            text_files[clip.id] = text_path

            size = int(style.get("font_size") or 64)
            color = _hex_to_ff(style.get("color"))
            fx = float(style.get("x", 0.5))
            fy = float(style.get("y", 0.82))
            draw = (
                f"drawtext=textfile='{text_path}':fontfile='{_font_path()}':"
                f"fontsize={size}:fontcolor={color}:"
                f"x=w*{fx:.4f}-text_w/2:y=h*{fy:.4f}-text_h/2:"
                f"shadowx=0:shadowy=2:shadowcolor=black@0.75:"
                f"enable='between(t,{float(clip.start):.3f},{float(clip.start) + float(clip.duration):.3f})'"
            )
            graph.append(f"[{video_chain}]{draw}[tx{clip.id}]")
            video_chain = f"tx{clip.id}"

    # --- audio-only clips -------------------------------------------------
    for track in audio_tracks:
        for clip in sorted(track.clips, key=lambda c: c.start):
            if not clip.asset or float(clip.volume or 0) <= 0:
                continue
            speed = max(0.05, float(clip.speed or 1.0))
            source_span = max(0.05, float(clip.duration) * speed)
            in_point = max(0.0, float(clip.in_point or 0.0))
            idx = add_input(["-i", clip.asset.path])
            audio_labels.append(
                _audio_chain(
                    graph,
                    src=f"{idx}:a",
                    clip=clip,
                    speed=speed,
                    source_span=source_span,
                    in_point=in_point,
                    label=f"aa{clip.id}",
                )
            )

    graph.append(f"[{video_chain}]format=yuv420p[vout]")

    if audio_labels:
        joined = "".join(f"[{label}]" for label in audio_labels)
        graph.append(
            f"{joined}amix=inputs={len(audio_labels)}:duration=longest:dropout_transition=0:"
            f"normalize=0,alimiter=limit=0.95,apad,atrim=0:{total:.3f}[aout]"
        )
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{total:.3f}[aout]")

    return inputs, ";".join(graph), total


def _audio_chain(graph, *, src, clip, speed, source_span, in_point, label) -> str:
    volume = max(0.0, float(clip.volume if clip.volume is not None else 1.0))
    filters = [
        f"atrim=start={in_point:.3f}:end={in_point + source_span:.3f}",
        "asetpts=PTS-STARTPTS",
        *_atempo_chain(speed),
        f"volume={volume:.3f}",
        "aresample=48000",
        "aformat=sample_fmts=fltp:channel_layouts=stereo",
    ]
    delay_ms = max(0, int(round(float(clip.start) * 1000)))
    if delay_ms:
        filters.append(f"adelay={delay_ms}|{delay_ms}")
    graph.append(f"[{src}]{','.join(filters)}[{label}]")
    return label


def build_command(project, tracks, out_path, workdir) -> tuple[list[str], float]:
    inputs, graph, total = build_filtergraph(project, tracks, workdir)
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-progress", "pipe:1", "-nostats"]
    for args in inputs:
        cmd += args
    cmd += [
        "-filter_complex",
        graph,
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-t",
        f"{total:.3f}",
        "-r",
        f"{float(project.fps or 30):g}",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-y",
        out_path,
    ]
    return cmd, total


def start_render(job_id: str) -> None:
    thread = threading.Thread(target=_run_job, args=(job_id,), daemon=True)
    thread.start()


def _set(job_id: str, **fields) -> None:
    db = SessionLocal()
    try:
        job = db.get(RenderJob, job_id)
        if not job:
            return
        for key, value in fields.items():
            setattr(job, key, value)
        db.commit()
    finally:
        db.close()


def _run_job(job_id: str) -> None:
    db = SessionLocal()
    try:
        job = db.get(RenderJob, job_id)
        if not job:
            return
        project = db.get(Project, job.project_id)
        tracks = [t for t in project.tracks]
        out_path = os.path.join(EXPORT_DIR, f"{job_id}.mp4")
        workdir = os.path.join(EXPORT_DIR, f"work_{job_id}")
        os.makedirs(workdir, exist_ok=True)
        cmd, total = build_command(project, tracks, out_path, workdir)
        job.status = "running"
        job.progress = 0.0
        job.message = "Rendering"
        db.commit()
    finally:
        db.close()

    try:
        proc = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1
        )
        last_reported = -1.0
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if not line.startswith("out_time_us=") and not line.startswith("out_time_ms="):
                continue
            raw = line.split("=", 1)[1]
            if raw in ("N/A", ""):
                continue
            try:
                seconds = int(raw) / 1_000_000.0
            except ValueError:
                continue
            progress = max(0.0, min(0.99, seconds / total if total else 0.0))
            if progress - last_reported >= 0.02:
                last_reported = progress
                _set(job_id, progress=round(progress, 3), message=f"Rendering {int(progress * 100)}%")
        stderr = proc.stderr.read() if proc.stderr else ""
        code = proc.wait()

        if code != 0 or not os.path.exists(out_path):
            _set(
                job_id,
                status="failed",
                message="Render failed",
                error=(stderr or "ffmpeg exited with an error")[-1500:],
                finished_at=datetime.utcnow(),
            )
            return

        _set(
            job_id,
            status="done",
            progress=1.0,
            message="Ready",
            output_path=out_path,
            finished_at=datetime.utcnow(),
        )
    except Exception as exc:  # pragma: no cover - defensive
        _set(job_id, status="failed", message="Render failed", error=str(exc)[:1500])
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def dump_graph(project, tracks, workdir="/tmp") -> str:
    """Debug helper used by tests."""
    inputs, graph, _ = build_filtergraph(project, tracks, workdir)
    return json.dumps({"inputs": inputs, "graph": graph}, indent=2)
