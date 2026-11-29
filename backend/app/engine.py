"""Pure timeline evaluation shared by the API and the ffmpeg renderer.

Nothing here touches the database or ffmpeg: it is the time engine, the
keyframe evaluator, the source-time mapper and the audio gain calculator.
Keeping it pure makes the same rules testable and easy to mirror in the
browser preview (frontend/src/engine/keyframes.js).
"""

from __future__ import annotations

import math

DEFAULT_TRANSFORM = {
    "positionX": 0.0,
    "positionY": 0.0,
    "scaleX": 1.0,
    "scaleY": 1.0,
    "rotation": 0.0,
    "opacity": 1.0,
}

DEFAULT_TRANSITION = {
    "type": "none",
    "duration": 0.5,
    "easing": "none",
}

TRANSFORM_KEYS = tuple(DEFAULT_TRANSFORM.keys())
ANIMATABLE = (
    "opacity",
    "positionX",
    "positionY",
    "scaleX",
    "scaleY",
    "rotation",
    "volume",
)
TRANSITION_TYPES = (
    "none",
    "dissolve",
    "fade",
    "wipeleft",
    "wiperight",
    "slideleft",
    "slideright",
)
EASINGS = ("none", "ease-in", "ease-out", "ease-in-out")
INTERPOLATIONS = ("linear", "hold")


def clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def ease(u: float, easing: str | None) -> float:
    """Shape a 0..1 progress value. Unknown easings fall back to linear."""
    u = clamp(float(u), 0.0, 1.0)
    if easing == "ease-in":
        return u * u
    if easing == "ease-out":
        return 1.0 - (1.0 - u) * (1.0 - u)
    if easing == "ease-in-out":
        return u * u * (3.0 - 2.0 * u)
    return u


def _sorted_keyframes(keyframes: dict | None, prop: str) -> list[dict]:
    rows = (keyframes or {}).get(prop) or []
    cleaned = []
    for row in rows:
        try:
            time = float(row.get("time"))
            value = float(row.get("value"))
        except (TypeError, ValueError):
            continue
        cleaned.append(
            {
                "time": time,
                "value": value,
                "interpolation": row.get("interpolation") or "linear",
                "easing": row.get("easing") or "none",
            }
        )
    cleaned.sort(key=lambda item: item["time"])
    return cleaned


def evaluate_keyframes(
    keyframes: dict | None, prop: str, time: float, default: float
) -> float:
    """Evaluate one animated property at ``time`` (seconds, clip relative)."""
    rows = _sorted_keyframes(keyframes, prop)
    if not rows:
        return float(default)
    if time <= rows[0]["time"]:
        return float(rows[0]["value"])
    if time >= rows[-1]["time"]:
        return float(rows[-1]["value"])

    for left, right in zip(rows, rows[1:]):
        if not (left["time"] <= time <= right["time"]):
            continue
        span = right["time"] - left["time"]
        if span <= 1e-9 or left["interpolation"] == "hold":
            return float(left["value"])
        u = ease((time - left["time"]) / span, left["easing"])
        return float(left["value"] + (right["value"] - left["value"]) * u)
    return float(rows[-1]["value"])


def clip_local_time(clip, time: float) -> float:
    return clamp(time - float(clip.start), 0.0, float(clip.duration))


def clip_source_time(clip, time: float) -> float:
    """Map timeline time to source-media time (speed + reverse aware)."""
    local = clip_local_time(clip, time)
    speed = max(0.05, float(clip.speed or 1.0))
    in_point = max(0.0, float(clip.in_point or 0.0))
    if getattr(clip, "reverse", False):
        return in_point + (float(clip.duration) - local) * speed
    return in_point + local * speed


def evaluate_transform(clip, time: float) -> dict:
    """Resolve the transform at a timeline time, applying keyframes."""
    base = {**DEFAULT_TRANSFORM, **(getattr(clip, "transform", None) or {})}
    local = clip_local_time(clip, time)
    keyframes = getattr(clip, "keyframes", None) or {}
    return {
        key: evaluate_keyframes(keyframes, key, local, base.get(key, DEFAULT_TRANSFORM[key]))
        for key in TRANSFORM_KEYS
    }


def transition_settings(clip) -> dict:
    return {**DEFAULT_TRANSITION, **(getattr(clip, "transition", None) or {})}


def transition_progress(clip, time: float) -> float:
    """0..1 progress through the clip's leading transition, eased."""
    settings = transition_settings(clip)
    kind = settings.get("type") or "none"
    duration = float(settings.get("duration") or 0.0)
    if kind == "none" or duration <= 1e-6:
        return 1.0
    local = clip_local_time(clip, time)
    return ease(clamp(local / duration, 0.0, 1.0), settings.get("easing"))


def clip_fade_gain(clip, time: float) -> float:
    """Linear fade-in/out envelope at a timeline time."""
    local = clip_local_time(clip, time)
    duration = max(0.0, float(clip.duration))
    gain = 1.0
    fade_in = max(0.0, float(getattr(clip, "fade_in", 0.0) or 0.0))
    fade_out = max(0.0, float(getattr(clip, "fade_out", 0.0) or 0.0))
    if fade_in > 0 and local < fade_in:
        gain *= clamp(local / fade_in, 0.0, 1.0)
    if fade_out > 0 and local > duration - fade_out:
        gain *= clamp((duration - local) / fade_out, 0.0, 1.0)
    return gain


def clip_volume(clip, time: float) -> float:
    local = clip_local_time(clip, time)
    base = float(clip.volume if clip.volume is not None else 1.0)
    animated = evaluate_keyframes(
        getattr(clip, "keyframes", None), "volume", local, base
    )
    return max(0.0, animated) * clip_fade_gain(clip, time)


def track_gain(track, any_solo: bool) -> float:
    if not getattr(track, "enabled", True) or getattr(track, "muted", False):
        return 0.0
    if any_solo and not getattr(track, "solo", False):
        return 0.0
    return max(0.0, float(getattr(track, "volume", 1.0) or 0.0))


def has_solo(tracks) -> bool:
    return any(
        getattr(track, "solo", False) for track in tracks if getattr(track, "kind", "") == "audio"
    )


def timeline_end(tracks) -> float:
    ends = [
        float(clip.start) + float(clip.duration)
        for track in tracks
        for clip in track.clips
    ]
    return max(ends + [1.0])


def project_range(project, tracks) -> tuple[float, float, float]:
    """Return (in_point, out_point, duration) for playback and export."""
    end = timeline_end(tracks)
    start = clamp(float(getattr(project, "in_point", 0.0) or 0.0), 0.0, end)
    out = getattr(project, "out_point", None)
    stop = end if out is None else clamp(float(out), start + 0.05, end)
    return start, stop, max(0.05, stop - start)


def source_span(clip) -> float:
    return max(0.05, float(clip.duration) * max(0.05, float(clip.speed or 1.0)))


def clamp_in_point(clip, in_point: float, asset_duration: float | None) -> float:
    value = max(0.0, float(in_point))
    if asset_duration:
        limit = max(0.0, float(asset_duration) - source_span(clip))
        value = min(value, limit)
    return value


def active_visual_layers(tracks, time: float) -> list[dict]:
    """Visual layers at a time, bottom first, including transition tails.

    A clip whose following neighbour starts a transition is kept visible
    (frozen on its last frame) for the transition duration so a cross
    dissolve has something to dissolve from.
    """
    layers: list[dict] = []
    ordered = sorted(
        [t for t in tracks if t.kind in ("video", "text") and t.visible and t.enabled],
        key=lambda t: (0 if t.kind == "video" else 1, t.position or 0),
    )
    for track in ordered:
        clips = sorted(track.clips, key=lambda c: c.start)
        for index, clip in enumerate(clips):
            if not clip.enabled:
                continue
            local = time - clip.start
            if 0 <= local < clip.duration:
                layers.append({"clip": clip, "track": track, "local": local, "frozen": False})
                continue
            nxt = clips[index + 1] if index + 1 < len(clips) else None
            if nxt is None or not nxt.enabled:
                continue
            settings = transition_settings(nxt)
            if settings["type"] == "none":
                continue
            if abs(nxt.start - (clip.start + clip.duration)) > 0.05:
                continue
            if nxt.start <= time < nxt.start + float(settings["duration"]):
                layers.append(
                    {
                        "clip": clip,
                        "track": track,
                        "local": max(0.0, clip.duration - 1e-3),
                        "frozen": True,
                    }
                )
    return layers


def audio_clips(tracks, time: float) -> list[dict]:
    """Audible audio at a time with its effective gain and pan."""
    solo = has_solo(tracks)
    rows: list[dict] = []
    for track in tracks:
        if track.kind not in ("audio", "video"):
            continue
        gain = track_gain(track, solo)
        if gain <= 0:
            continue
        for clip in track.clips:
            if not clip.enabled or not clip.asset_id:
                continue
            if not (clip.start <= time < clip.start + clip.duration):
                continue
            rows.append(
                {
                    "clip": clip,
                    "track": track,
                    "gain": gain * clip_volume(clip, time),
                    "pan": clamp(float(getattr(clip, "pan", 0.0) or 0.0), -1.0, 1.0),
                }
            )
    return rows


def equal_power_pan(pan: float) -> tuple[float, float]:
    """Constant-power left/right gains for a -1..1 pan value."""
    angle = (clamp(pan, -1.0, 1.0) + 1.0) * math.pi / 4.0
    return math.cos(angle), math.sin(angle)
