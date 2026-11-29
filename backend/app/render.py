"""Timeline -> ffmpeg filtergraph compiler and render runner.

The renderer compiles the project into one ``-filter_complex`` graph:

* every visual clip becomes an RGBA layer (trimmed, retimed, reversed, fitted,
  transformed, filtered, alpha-animated) overlaid on a canvas in track order;
* keyframed transform/opacity/volume values are compiled into ffmpeg
  expressions, so animation is evaluated per frame, not baked at one value;
* leading transitions animate alpha, a wipe mask or the layer position;
* non-normal track blend modes blend the clip layer with the base through an
  alpha mask so only the clip's own pixels are affected;
* text clips are burned in with drawtext and share the same alpha/transition
  rules;
* every audible clip is trimmed, retimed, reversed, faded, panned, delayed to
  its timeline offset and summed into one stereo mix.
"""

import json
import os
import re
import shutil
import subprocess
import threading
from datetime import datetime

from .db import SessionLocal
from .engine import (
    DEFAULT_TRANSFORM,
    equal_power_pan,
    evaluate_transform,
    has_solo,
    project_range,
    transition_settings,
)
from .media import EXPORT_DIR
from .models import Asset, Project, RenderJob

FONT_FALLBACKS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]

EFFECT_TYPES = (
    "brightness",
    "contrast",
    "saturation",
    "blur",
    "grayscale",
    "sepia",
    "invert",
    "hue",
    "vignette",
)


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


def _hex_to_ff(color: str | None, fallback: str = "#000000") -> str:
    raw = (color or fallback).strip()
    if raw.startswith("#"):
        raw = raw[1:]
    if not re.fullmatch(r"[0-9a-fA-F]{6}", raw):
        raw = fallback.lstrip("#")
    return f"0x{raw.upper()}"


def _fmt(value: float) -> str:
    return f"{float(value):.6f}"


def _ease_expr(u: str, easing: str | None) -> str:
    if easing == "ease-in":
        return f"(({u})*({u}))"
    if easing == "ease-out":
        return f"(1-(1-({u}))*(1-({u})))"
    if easing == "ease-in-out":
        return f"(({u})*({u})*(3-2*({u})))"
    return f"({u})"


def _keyframe_rows(keyframes: dict | None, prop: str) -> list[dict]:
    rows = (keyframes or {}).get(prop) or []
    cleaned = []
    for row in rows:
        try:
            cleaned.append(
                {
                    "time": float(row.get("time")),
                    "value": float(row.get("value")),
                    "interpolation": row.get("interpolation") or "linear",
                    "easing": row.get("easing") or "none",
                }
            )
        except (TypeError, ValueError):
            continue
    cleaned.sort(key=lambda item: item["time"])
    return cleaned


def _kf_expr(
    keyframes: dict | None,
    prop: str,
    default: float,
    offset: float,
    *,
    shift: float = 0.0,
    var: str = "t",
) -> str:
    """Compile one animated property into an ffmpeg expression.

    Keyframe times are clip-relative; ``offset`` is the clip-local time of the
    first frame of the stream, and ``shift`` places it on the main timeline.
    """
    rows = _keyframe_rows(keyframes, prop)
    if not rows:
        return _fmt(default)

    times = [row["time"] - offset + shift for row in rows]
    expr = _fmt(rows[-1]["value"])
    for index in range(len(rows) - 2, -1, -1):
        left, right = rows[index], rows[index + 1]
        t0, t1 = times[index], times[index + 1]
        if left["interpolation"] == "hold" or abs(t1 - t0) < 1e-9:
            segment = _fmt(left["value"])
        else:
            u = f"(({var}-({_fmt(t0)}))/({_fmt(t1)}-({_fmt(t0)})))"
            u = _ease_expr(u, left["easing"])
            segment = (
                f"({_fmt(left['value'])}+({_fmt(right['value'])}-"
                f"({_fmt(left['value'])}))*{u})"
            )
        expr = f"if(lt({var},{_fmt(t1)}),{segment},{expr})"
    first_t = times[0]
    return f"if(lt({var},{_fmt(first_t)}),{_fmt(rows[0]['value'])},{expr})"


def _transition_progress_expr(clip, var: str, offset: float = 0.0, shift: float = 0.0) -> str:
    settings = transition_settings(clip)
    kind = settings["type"]
    duration = float(settings["duration"])
    if kind == "none" or duration <= 1e-6:
        return "1"
    u = f"min(1,max(0,(({var}+{_fmt(offset)})-({_fmt(shift)}))/({_fmt(duration)})))"
    return _ease_expr(u, settings["easing"])


def _transform_base(clip) -> dict:
    return {**DEFAULT_TRANSFORM, **(clip.transform or {})}


def _alpha_expr(clip, track, offset: float) -> str | None:
    """Alpha multiplier for a visual clip, or None when nothing animates."""
    base = _transform_base(clip)
    rows = _keyframe_rows(clip.keyframes, "opacity")
    track_opacity = float(track.opacity if track.opacity is not None else 1.0)
    settings = transition_settings(clip)
    kind = settings["type"]
    duration = float(settings["duration"])

    needs = bool(rows) or abs(base["opacity"] - 1.0) > 1e-6 or track_opacity < 1.0
    if kind != "none" and duration > 0:
        needs = True
    if not needs:
        return None

    opacity = _kf_expr(clip.keyframes, "opacity", base["opacity"], offset, var="T")
    parts = [f"({opacity})"]
    if track_opacity < 1.0:
        parts.append(_fmt(track_opacity))

    if kind in ("dissolve", "fade") and duration > 0:
        progress = _transition_progress_expr(clip, "T", offset)
        parts.append(progress)
    elif kind == "wipeleft" and duration > 0:
        progress = _transition_progress_expr(clip, "T", offset)
        parts.append(f"if(lt(X,W*({progress})),1,0)")
    elif kind == "wiperight" and duration > 0:
        progress = _transition_progress_expr(clip, "T", offset)
        parts.append(f"if(gt(X,W*(1-({progress}))),1,0)")

    return f"min(1,max(0,{'*'.join(parts)}))"


def _effects_filters(effects: list | None) -> list[str]:
    filters: list[str] = []
    for effect in effects or []:
        if not isinstance(effect, dict) or not effect.get("enabled", True):
            continue
        kind = effect.get("type")
        params = effect.get("params") or {}
        value = params.get("value", 1.0)
        try:
            value = float(value)
        except (TypeError, ValueError):
            value = 1.0
        if kind == "brightness":
            filters.append(f"eq=brightness={max(-1.0, min(1.0, value - 1.0)):.4f}")
        elif kind == "contrast":
            filters.append(f"eq=contrast={max(0.0, min(4.0, value)):.4f}")
        elif kind == "saturation":
            filters.append(f"eq=saturation={max(0.0, min(4.0, value)):.4f}")
        elif kind == "blur":
            filters.append(f"gblur=sigma={max(0.0, min(60.0, value)):.3f}")
        elif kind == "grayscale":
            filters.append(f"hue=s={max(0.0, min(1.0, 1.0 - value)):.4f}")
        elif kind == "sepia":
            filters.append(
                "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131"
            )
        elif kind == "invert":
            filters.append("negate")
        elif kind == "hue":
            filters.append(f"hue=h={max(-180.0, min(180.0, value)):.2f}")
        elif kind == "vignette":
            filters.append("vignette=PI/5")
    return filters


def _segment(clip, range_in: float, total: float):
    """Visible part of a clip inside the export range."""
    start = float(clip.start) - range_in
    end = start + float(clip.duration)
    vis_start = max(0.0, start)
    vis_end = min(total, end)
    if vis_end - vis_start < 1e-3:
        return None
    offset = vis_start - start
    return vis_start, vis_end, offset, vis_end - vis_start


def _source_window(clip, offset: float, duration: float) -> tuple[float, float]:
    speed = max(0.05, float(clip.speed or 1.0))
    in_point = max(0.0, float(clip.in_point or 0.0))
    if getattr(clip, "reverse", False):
        start = in_point + (float(clip.duration) - offset - duration) * speed
        end = in_point + (float(clip.duration) - offset) * speed
        return max(0.0, start), max(0.0, end)
    start = in_point + offset * speed
    return start, start + duration * speed


def _transition_tail(clip, next_clip) -> float:
    if not next_clip:
        return 0.0
    settings = transition_settings(next_clip)
    if settings["type"] == "none" or float(settings["duration"]) <= 0:
        return 0.0
    if abs(float(next_clip.start) - (float(clip.start) + float(clip.duration))) > 0.05:
        return 0.0
    return min(float(settings["duration"]), float(next_clip.duration))


def build_filtergraph(project: Project, tracks: list, workdir: str):
    """Return (input_args, filtergraph, total_duration)."""
    width = int(project.width or 1280)
    height = int(project.height or 720)
    fps = float(project.fps or 30.0)
    fps_arg = f"{fps:g}"

    range_in, range_out, total = project_range(project, tracks)
    any_solo = has_solo(tracks)
    base_color = _hex_to_ff(project.background)

    inputs: list[list[str]] = [
        [
            "-f",
            "lavfi",
            "-i",
            f"color=c={base_color}:s={width}x{height}:r={fps_arg}:d={total:.3f}",
        ]
    ]
    next_input = 1
    graph: list[str] = []
    video_chain = "0:v"
    audio_labels: list[str] = []
    text_files: dict[str, str] = {}

    def add_input(args: list[str]) -> int:
        nonlocal next_input
        inputs.append(args)
        index = next_input
        next_input += 1
        return index

    visual_tracks = sorted(
        [t for t in tracks if t.kind in ("video", "text")],
        key=lambda t: (0 if t.kind == "video" else 1, t.position or 0),
    )

    for track in visual_tracks:
        if not track.visible or not track.enabled:
            continue
        clips = sorted([c for c in track.clips if c.enabled], key=lambda c: float(c.start))

        if track.kind == "text":
            for index, clip in enumerate(clips):
                segment = _segment(clip, range_in, total)
                if not segment:
                    continue
                vis_start, vis_end, offset, _duration = segment
                tail = _transition_tail(clip, clips[index + 1] if index + 1 < len(clips) else None)
                vis_end_ext = min(total, vis_end + tail)

                style = clip.style or {}
                text_path = os.path.join(workdir, f"text_{clip.id}.txt")
                with open(text_path, "w", encoding="utf-8") as handle:
                    handle.write(clip.text or "")
                text_files[clip.id] = text_path

                transform = evaluate_transform(clip, float(clip.start) + float(clip.duration) / 2.0)
                size = int(style.get("font_size") or 64)
                size = max(8, int(size * max(0.05, transform["scaleX"])))
                color = _hex_to_ff(style.get("color"), "#ffffff")
                pos_x = _kf_expr(
                    clip.keyframes, "positionX", transform["positionX"], offset,
                    shift=vis_start, var="t",
                )
                pos_y = _kf_expr(
                    clip.keyframes, "positionY", transform["positionY"], offset,
                    shift=vis_start, var="t",
                )
                fx = f"({float(style.get('x', 0.5))}+({pos_x}))"
                fy = f"({float(style.get('y', 0.82))}+({pos_y}))"
                opacity = _kf_expr(
                    clip.keyframes, "opacity", transform["opacity"], offset,
                    shift=vis_start, var="t",
                )
                parts = [f"({opacity})"]
                if float(track.opacity or 1.0) < 1.0:
                    parts.append(_fmt(track.opacity))
                settings = transition_settings(clip)
                if settings["type"] != "none" and float(settings["duration"]) > 0:
                    parts.append(_transition_progress_expr(clip, "t", 0.0, shift=vis_start))
                opacity_expr = f"min(1,max(0,{'*'.join(parts)}))"
                draw = (
                    f"drawtext=textfile='{text_path}':fontfile='{_font_path()}':"
                    f"fontsize={size}:fontcolor={color}:alpha='{opacity_expr}':"
                    f"x=w*{fx}-text_w/2:y=h*{fy}-text_h/2:"
                    f"shadowx=0:shadowy=2:shadowcolor=black@0.75:"
                    f"enable='between(t,{vis_start:.3f},{vis_end_ext:.3f})'"
                )
                graph.append(f"[{video_chain}]{draw}[tx{clip.id}]")
                video_chain = f"tx{clip.id}"
            continue

        for index, clip in enumerate(clips):
            if not clip.asset:
                continue
            segment = _segment(clip, range_in, total)
            if not segment:
                continue
            vis_start, vis_end, offset, vis_duration = segment
            asset: Asset = clip.asset
            speed = max(0.05, float(clip.speed or 1.0))
            if asset.kind == "image":
                src_start, src_end = 0.0, max(0.05, vis_duration)
            else:
                src_start, src_end = _source_window(clip, offset, vis_duration)
            span = max(0.05, src_end - src_start)
            tail = _transition_tail(clip, clips[index + 1] if index + 1 < len(clips) else None)
            vis_end_ext = min(total, vis_end + tail)

            if asset.kind == "image":
                source_index = add_input(
                    [
                        "-loop",
                        "1",
                        "-framerate",
                        fps_arg,
                        "-t",
                        f"{span:.3f}",
                        "-i",
                        asset.path,
                    ]
                )
            else:
                source_index = add_input(["-i", asset.path])

            clip_filters: list[str] = [
                f"trim=start={src_start:.3f}:end={src_end:.3f}",
                "setpts=PTS-STARTPTS",
            ]
            if getattr(clip, "reverse", False) and asset.kind == "video":
                clip_filters.append("reverse")
            clip_filters += [
                f"fps={fps_arg}",
                f"scale={width}:{height}:force_original_aspect_ratio=decrease",
            ]

            base = _transform_base(clip)
            scale_x = _kf_expr(clip.keyframes, "scaleX", base["scaleX"], offset)
            scale_y = _kf_expr(clip.keyframes, "scaleY", base["scaleY"], offset)
            if scale_x != "1.000000" or scale_y != "1.000000":
                clip_filters.append(
                    f"scale=eval=frame:w='iw*({scale_x})':h='ih*({scale_y})'"
                )

            clip_filters.append("format=rgba")
            clip_filters += _effects_filters(clip.effects)

            rotation = _kf_expr(clip.keyframes, "rotation", base["rotation"], offset)
            if rotation != "0.000000":
                clip_filters.append(
                    f"rotate=a='({rotation})*PI/180':ow=rotw(iw):oh=roth(ih):c=black@0"
                )
                clip_filters.append(
                    f"scale={width}:{height}:force_original_aspect_ratio=decrease"
                )

            clip_filters.append(
                f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black@0"
            )
            alpha = _alpha_expr(clip, track, offset)
            if alpha:
                clip_filters.append(
                    f"geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({alpha})'"
                )
            clip_filters.append(f"setpts=PTS+{vis_start:.3f}/TB")

            layer = f"cl{clip.id}"
            graph.append(f"[{source_index}:v]{','.join(clip_filters)}[{layer}]")

            pos_x = _kf_expr(
                clip.keyframes, "positionX", base["positionX"], offset,
                shift=vis_start, var="t",
            )
            pos_y = _kf_expr(
                clip.keyframes, "positionY", base["positionY"], offset,
                shift=vis_start, var="t",
            )
            x_expr = f"({pos_x})*W"
            y_expr = f"({pos_y})*H"
            settings = transition_settings(clip)
            if settings["type"] in ("slideleft", "slideright") and float(settings["duration"]) > 0:
                progress = _transition_progress_expr(clip, "t", 0.0, shift=vis_start)
                direction = 1 if settings["type"] == "slideleft" else -1
                x_expr = f"{x_expr}+({direction})*W*(1-({progress}))"

            blend_mode = track.blend_mode or "normal"
            if blend_mode == "normal":
                graph.append(
                    f"[{video_chain}][{layer}]overlay=x='{x_expr}':y='{y_expr}':"
                    f"eof_action=pass:repeatlast=1:"
                    f"enable='between(t,{vis_start:.3f},{vis_end_ext:.3f})'"
                    f"[vo{clip.id}]"
                )
                video_chain = f"vo{clip.id}"
            else:
                canvas = f"cv{clip.id}"
                full = f"fl{clip.id}"
                graph.append(
                    f"color=c=black@0:s={width}x{height}:r={fps_arg}:d={total:.3f},"
                    f"format=rgba[{canvas}]"
                )
                graph.append(
                    f"[{canvas}][{layer}]overlay=x='{x_expr}':y='{y_expr}':"
                    f"eof_action=pass:repeatlast=1:"
                    f"enable='between(t,{vis_start:.3f},{vis_end_ext:.3f})'[{full}]"
                )
                graph.append(f"[{full}]format=rgba[fr{clip.id}]")
                graph.append(f"[fr{clip.id}]split=2[fa{clip.id}][fb{clip.id}]")
                graph.append(f"[fa{clip.id}]alphaextract[mk{clip.id}]")
                opacity = evaluate_transform(
                    clip, float(clip.start) + float(clip.duration) / 2.0
                )["opacity"] * float(track.opacity or 1.0)
                graph.append(
                    f"[mk{clip.id}]colorchannelmixer="
                    f"rr={opacity:.4f}:gg={opacity:.4f}:bb={opacity:.4f}[mko{clip.id}]"
                )
                graph.append(f"[{video_chain}]split=2[ba{clip.id}][bb{clip.id}]")
                graph.append(
                    f"[fb{clip.id}][ba{clip.id}]blend=all_mode={blend_mode}[bl{clip.id}]"
                )
                graph.append(
                    f"[bb{clip.id}][bl{clip.id}][mko{clip.id}]maskedmerge[vo{clip.id}]"
                )
                video_chain = f"vo{clip.id}"

            if (
                asset.kind == "video"
                and asset.has_audio
                and float(clip.volume or 0) > 0
                and track_gain_ok(track, any_solo)
            ):
                audio_labels.append(
                    _audio_chain(
                        graph,
                        src=f"{source_index}:a",
                        clip=clip,
                        track=track,
                        offset=offset,
                        src_start=src_start,
                        src_end=src_end,
                        speed=speed,
                        delay=vis_start,
                        label=f"av{clip.id}",
                        any_solo=any_solo,
                    )
                )

    # --- audio-only clips -------------------------------------------------
    for track in [t for t in tracks if t.kind == "audio"]:
        if not track.enabled or track.muted:
            continue
        for clip in sorted(track.clips, key=lambda c: float(c.start)):
            if not clip.enabled or not clip.asset:
                continue
            if not track_gain_ok(track, any_solo):
                continue
            if float(clip.volume or 0) <= 0:
                continue
            segment = _segment(clip, range_in, total)
            if not segment:
                continue
            vis_start, _vis_end, offset, vis_duration = segment
            speed = max(0.05, float(clip.speed or 1.0))
            src_start, src_end = _source_window(clip, offset, vis_duration)
            source_index = add_input(["-i", clip.asset.path])
            audio_labels.append(
                _audio_chain(
                    graph,
                    src=f"{source_index}:a",
                    clip=clip,
                    track=track,
                    offset=offset,
                    src_start=src_start,
                    src_end=src_end,
                    speed=speed,
                    delay=vis_start,
                    label=f"aa{clip.id}",
                    any_solo=any_solo,
                )
            )

    graph.append(f"[{video_chain}]format=yuv420p[vout]")

    if audio_labels:
        joined = "".join(f"[{label}]" for label in audio_labels)
        graph.append(
            f"{joined}amix=inputs={len(audio_labels)}:duration=longest:"
            f"dropout_transition=0:normalize=0,alimiter=limit=0.95,"
            f"apad,atrim=0:{total:.3f}[aout]"
        )
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{total:.3f}[aout]")

    return inputs, ";".join(graph), total


def track_gain_ok(track, any_solo: bool) -> bool:
    if not track.enabled or track.muted:
        return False
    if any_solo and not track.solo:
        return False
    return True


def _audio_chain(
    graph: list[str],
    *,
    src: str,
    clip,
    track,
    offset: float,
    src_start: float,
    src_end: float,
    speed: float,
    delay: float,
    label: str,
    any_solo: bool,
) -> str:
    track_volume = max(0.0, float(track.volume if track.volume is not None else 1.0))
    clip_volume = max(0.0, float(clip.volume if clip.volume is not None else 1.0))
    keyframed = bool(_keyframe_rows(clip.keyframes, "volume"))
    if keyframed:
        gain = _kf_expr(clip.keyframes, "volume", clip_volume, offset)
        gain_expr = f"({gain})*({_fmt(track_volume)})"
    else:
        gain_expr = _fmt(clip_volume * track_volume)

    fade_in = max(0.0, float(getattr(clip, "fade_in", 0.0) or 0.0))
    fade_out = max(0.0, float(getattr(clip, "fade_out", 0.0) or 0.0))
    duration = max(0.0, float(clip.duration))
    if fade_in > 0:
        gain_expr += f"*min(1,max(0,(t+{_fmt(offset)})/{_fmt(fade_in)}))"
    if fade_out > 0:
        gain_expr += (
            f"*min(1,max(0,({_fmt(duration)}-(t+{_fmt(offset)}))/{_fmt(fade_out)}))"
        )

    left, right = equal_power_pan(float(getattr(clip, "pan", 0.0) or 0.0))
    filters = [
        f"atrim=start={max(0.0, src_start):.3f}:end={max(0.0, src_end):.3f}",
        "asetpts=PTS-STARTPTS",
    ]
    if getattr(clip, "reverse", False):
        filters.append("areverse")
    filters += _atempo_chain(speed)
    filters += [
        f"volume='{gain_expr}':eval=frame",
        "aresample=48000",
        "aformat=sample_fmts=fltp:channel_layouts=stereo",
        f"pan=stereo|c0={left:.6f}*c0|c1={right:.6f}*c1",
    ]
    delay_ms = max(0, int(round(float(delay) * 1000)))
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
                error=(stderr or "ffmpeg exited with an error")[-2500:],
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
        _set(job_id, status="failed", message="Render failed", error=str(exc)[:2500])
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def dump_graph(project, tracks, workdir="/tmp") -> str:
    """Debug helper used by tests."""
    inputs, graph, _ = build_filtergraph(project, tracks, workdir)
    return json.dumps({"inputs": inputs, "graph": graph}, indent=2)
