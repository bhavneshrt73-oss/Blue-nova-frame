import copy
import uuid
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..engine import (
    ANIMATABLE,
    DEFAULT_TRANSFORM,
    DEFAULT_TRANSITION,
    EASINGS,
    INTERPOLATIONS,
    TRANSITION_TYPES,
    clamp,
)
from ..models import Asset, Clip, Project, Track

router = APIRouter(prefix="/api", tags=["projects"])

TRACK_KINDS = {"video", "audio", "text"}
BLEND_MODES = {
    "normal",
    "multiply",
    "screen",
    "overlay",
    "softlight",
    "hardlight",
    "difference",
    "addition",
    "darken",
    "lighten",
}
MIN_CLIP = 0.05
MAX_TIME = 86_400.0


# --------------------------------------------------------------------- payloads


class ProjectCreate(BaseModel):
    name: str = Field(default="Untitled", max_length=120)
    width: int = Field(default=1280, ge=64, le=7680)
    height: int = Field(default=720, ge=64, le=4320)
    fps: float = Field(default=30.0, ge=1, le=120)


class ProjectPatch(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    width: Optional[int] = Field(default=None, ge=64, le=7680)
    height: Optional[int] = Field(default=None, ge=64, le=4320)
    fps: Optional[float] = Field(default=None, ge=1, le=120)
    background: Optional[str] = None
    in_point: Optional[float] = Field(default=None, ge=0)
    out_point: Optional[float] = Field(default=None, ge=0)
    markers: Optional[list] = None


class TrackCreate(BaseModel):
    kind: str = "video"
    name: Optional[str] = None


class TrackPatch(BaseModel):
    name: Optional[str] = Field(default=None, max_length=80)
    visible: Optional[bool] = None
    enabled: Optional[bool] = None
    locked: Optional[bool] = None
    muted: Optional[bool] = None
    solo: Optional[bool] = None
    opacity: Optional[float] = Field(default=None, ge=0, le=1)
    blend_mode: Optional[str] = None
    volume: Optional[float] = Field(default=None, ge=0, le=2)
    height: Optional[int] = Field(default=None, ge=40, le=160)


class ClipCreate(BaseModel):
    track_id: str
    asset_id: Optional[str] = None
    kind: Optional[str] = None
    start: float = 0.0
    duration: float = 4.0
    in_point: float = 0.0
    speed: float = 1.0
    volume: float = 1.0
    pan: float = 0.0
    fade_in: float = 0.0
    fade_out: float = 0.0
    reverse: bool = False
    enabled: bool = True
    text: Optional[str] = None
    style: Optional[dict] = None
    transform: Optional[dict] = None
    effects: Optional[list] = None
    keyframes: Optional[dict] = None
    transition: Optional[dict] = None


class ClipPatch(BaseModel):
    asset_id: Optional[str] = None
    start: Optional[float] = None
    duration: Optional[float] = None
    in_point: Optional[float] = None
    speed: Optional[float] = None
    volume: Optional[float] = None
    pan: Optional[float] = None
    fade_in: Optional[float] = None
    fade_out: Optional[float] = None
    reverse: Optional[bool] = None
    enabled: Optional[bool] = None
    locked: Optional[bool] = None
    text: Optional[str] = None
    style: Optional[dict] = None
    transform: Optional[dict] = None
    effects: Optional[list] = None
    keyframes: Optional[dict] = None
    transition: Optional[dict] = None
    track_id: Optional[str] = None


class SplitRequest(BaseModel):
    at: float


class SlipRequest(BaseModel):
    delta: float


class SlideRequest(BaseModel):
    delta: float


class MarkerCreate(BaseModel):
    time: float = 0.0
    label: str = Field(default="Marker", max_length=120)
    color: str = "#fbbf24"


class MarkerPatch(BaseModel):
    time: Optional[float] = None
    label: Optional[str] = Field(default=None, max_length=120)
    color: Optional[str] = None


class StatePayload(BaseModel):
    tracks: list[dict] = []
    markers: Optional[list] = None
    in_point: Optional[float] = None
    out_point: Optional[float] = None


# -------------------------------------------------------------------- normalizers


def _number(value: Any, low: float, high: float, fallback: float) -> float:
    try:
        return clamp(float(value), low, high)
    except (TypeError, ValueError):
        return fallback


def normalize_transform(data: Optional[dict]) -> dict:
    raw = data or {}
    return {
        "positionX": _number(raw.get("positionX"), -2.0, 2.0, 0.0),
        "positionY": _number(raw.get("positionY"), -2.0, 2.0, 0.0),
        "scaleX": _number(raw.get("scaleX"), 0.02, 10.0, 1.0),
        "scaleY": _number(raw.get("scaleY"), 0.02, 10.0, 1.0),
        "rotation": _number(raw.get("rotation"), -3600.0, 3600.0, 0.0),
        "opacity": _number(raw.get("opacity"), 0.0, 1.0, 1.0),
    }


def normalize_effects(data: Optional[list]) -> list:
    effects = []
    for row in (data or [])[:24]:
        if not isinstance(row, dict) or not row.get("type"):
            continue
        params = {}
        for key, value in (row.get("params") or {}).items():
            if isinstance(value, bool):
                params[key] = value
            elif isinstance(value, (int, float)):
                params[key] = float(value)
        effects.append(
            {
                "id": str(row.get("id") or uuid.uuid4().hex[:8]),
                "type": str(row["type"]),
                "enabled": bool(row.get("enabled", True)),
                "params": params,
            }
        )
    return effects


def normalize_keyframes(data: Optional[dict]) -> dict:
    result: dict[str, list] = {}
    for prop, rows in (data or {}).items():
        if prop not in ANIMATABLE or not isinstance(rows, list):
            continue
        cleaned = []
        for row in rows[:400]:
            if not isinstance(row, dict):
                continue
            try:
                time = float(row.get("time"))
                value = float(row.get("value"))
            except (TypeError, ValueError):
                continue
            cleaned.append(
                {
                    "time": round(max(0.0, time), 3),
                    "value": round(value, 4),
                    "interpolation": row.get("interpolation")
                    if row.get("interpolation") in INTERPOLATIONS
                    else "linear",
                    "easing": row.get("easing") if row.get("easing") in EASINGS else "none",
                }
            )
        if cleaned:
            cleaned.sort(key=lambda item: item["time"])
            result[prop] = cleaned
    return result


def normalize_transition(data: Optional[dict]) -> dict:
    raw = data or {}
    kind = raw.get("type") if raw.get("type") in TRANSITION_TYPES else "none"
    return {
        "type": kind,
        "duration": _number(raw.get("duration"), 0.0, 10.0, DEFAULT_TRANSITION["duration"]),
        "easing": raw.get("easing") if raw.get("easing") in EASINGS else "none",
    }


def normalize_markers(data: Optional[list]) -> list:
    markers = []
    for row in (data or [])[:200]:
        if not isinstance(row, dict):
            continue
        markers.append(
            {
                "id": str(row.get("id") or uuid.uuid4().hex[:8]),
                "time": round(_number(row.get("time"), 0.0, MAX_TIME, 0.0), 3),
                "label": str(row.get("label") or "Marker")[:120],
                "color": str(row.get("color") or "#fbbf24"),
            }
        )
    markers.sort(key=lambda item: item["time"])
    return markers


# ------------------------------------------------------------------------- helpers


def _get_project(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _touch(project: Project) -> None:
    project.updated_at = datetime.utcnow()


def _make_track(project: Project, kind: str, name: str | None = None) -> Track:
    same_kind = [t for t in project.tracks if t.kind == kind]
    position = max([t.position or 0 for t in same_kind] + [0]) + 1
    label = name or {"video": f"V{position}", "audio": f"A{position}", "text": f"T{position}"}[kind]
    track = Track(
        id=uuid.uuid4().hex[:12],
        project_id=project.id,
        kind=kind,
        name=label,
        position=position,
    )
    project.tracks.append(track)
    return track


def _free_start(track: Track, desired: float, duration: float, exclude: str | None = None) -> float:
    start = max(0.0, desired)
    others = sorted(
        [c for c in track.clips if c.id != exclude], key=lambda c: float(c.start)
    )
    moved = True
    while moved:
        moved = False
        for clip in others:
            if start < float(clip.start) + float(clip.duration) - 1e-4 and start + duration > float(clip.start) + 1e-4:
                start = float(clip.start) + float(clip.duration)
                moved = True
    return round(start, 3)


def _copy_clip(clip: Clip) -> Clip:
    return Clip(
        id=uuid.uuid4().hex[:12],
        track_id=clip.track_id,
        asset_id=clip.asset_id,
        kind=clip.kind,
        start=clip.start,
        duration=clip.duration,
        in_point=clip.in_point,
        speed=clip.speed,
        volume=clip.volume,
        pan=clip.pan,
        fade_in=clip.fade_in,
        fade_out=clip.fade_out,
        reverse=clip.reverse,
        enabled=clip.enabled,
        locked=clip.locked,
        text=clip.text,
        style=copy.deepcopy(clip.style or {}),
        transform=copy.deepcopy(clip.transform or {}),
        effects=copy.deepcopy(clip.effects or []),
        keyframes=copy.deepcopy(clip.keyframes or {}),
        transition=copy.deepcopy(clip.transition or {}),
    )


# ---------------------------------------------------------------------- projects


@router.get("/projects")
def list_projects(db: Session = Depends(get_db)):
    projects = db.query(Project).order_by(Project.created_at.asc()).all()
    return [
        {
            "id": p.id,
            "name": p.name,
            "width": p.width,
            "height": p.height,
            "fps": p.fps,
            "track_count": len(p.tracks),
        }
        for p in projects
    ]


@router.post("/projects", status_code=201)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    project = Project(
        id=uuid.uuid4().hex[:12],
        name=payload.name,
        width=payload.width,
        height=payload.height,
        fps=payload.fps,
    )
    db.add(project)
    db.flush()
    for kind in ("video", "audio", "text"):
        _make_track(project, kind)
    db.commit()
    return project.to_dict()


@router.get("/projects/{project_id}")
def get_project(project_id: str, db: Session = Depends(get_db)):
    return _get_project(db, project_id).to_dict()


@router.patch("/projects/{project_id}")
def patch_project(project_id: str, payload: ProjectPatch, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "width", "height", "fps", "background"):
        if data.get(field) is not None:
            setattr(project, field, data[field])
    if data.get("in_point") is not None:
        project.in_point = max(0.0, float(data["in_point"]))
    if "out_point" in data:
        project.out_point = None if data["out_point"] is None else max(0.0, float(data["out_point"]))
    if data.get("markers") is not None:
        project.markers = normalize_markers(data["markers"])
    _touch(project)
    db.commit()
    return project.to_dict()


@router.delete("/projects/{project_id}")
def delete_project(project_id: str, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    db.delete(project)
    db.commit()
    return {"ok": True}


@router.put("/projects/{project_id}/state")
def replace_state(project_id: str, payload: StatePayload, db: Session = Depends(get_db)):
    """Restore a whole timeline snapshot (used by undo/redo)."""
    project = _get_project(db, project_id)
    for track in list(project.tracks):
        db.delete(track)
    db.flush()

    for row in payload.tracks:
        kind = row.get("kind")
        if kind not in TRACK_KINDS:
            continue
        track = Track(
            id=str(row.get("id") or uuid.uuid4().hex[:12]),
            project_id=project.id,
            kind=kind,
            name=str(row.get("name") or kind.upper()),
            position=int(row.get("position") or 1),
            visible=bool(row.get("visible", True)),
            enabled=bool(row.get("enabled", True)),
            locked=bool(row.get("locked", False)),
            muted=bool(row.get("muted", False)),
            solo=bool(row.get("solo", False)),
            opacity=_number(row.get("opacity"), 0, 1, 1),
            blend_mode=row.get("blend_mode") if row.get("blend_mode") in BLEND_MODES else "normal",
            volume=_number(row.get("volume"), 0, 2, 1),
            height=int(_number(row.get("height"), 40, 160, 58)),
        )
        db.add(track)
        for clip_row in row.get("clips") or []:
            asset = db.get(Asset, clip_row.get("asset_id")) if clip_row.get("asset_id") else None
            clip_kind = clip_row.get("kind") or (asset.kind if asset else "text")
            if clip_kind != "text" and not asset:
                continue
            clip = Clip(
                id=str(clip_row.get("id") or uuid.uuid4().hex[:12]),
                track_id=track.id,
                asset_id=asset.id if asset else None,
                kind=clip_kind,
                start=max(0.0, _number(clip_row.get("start"), 0, MAX_TIME, 0)),
                duration=max(MIN_CLIP, _number(clip_row.get("duration"), MIN_CLIP, MAX_TIME, 4)),
                in_point=max(0.0, _number(clip_row.get("in_point"), 0, MAX_TIME, 0)),
                speed=_number(clip_row.get("speed"), 0.05, 8, 1),
                volume=_number(clip_row.get("volume"), 0, 2, 1),
                pan=_number(clip_row.get("pan"), -1, 1, 0),
                fade_in=_number(clip_row.get("fade_in"), 0, 60, 0),
                fade_out=_number(clip_row.get("fade_out"), 0, 60, 0),
                reverse=bool(clip_row.get("reverse", False)),
                enabled=bool(clip_row.get("enabled", True)),
                locked=bool(clip_row.get("locked", False)),
                text=clip_row.get("text"),
                style=clip_row.get("style") or {},
                transform=normalize_transform(clip_row.get("transform")),
                effects=normalize_effects(clip_row.get("effects")),
                keyframes=normalize_keyframes(clip_row.get("keyframes")),
                transition=normalize_transition(clip_row.get("transition")),
            )
            db.add(clip)

    if payload.markers is not None:
        project.markers = normalize_markers(payload.markers)
    if payload.in_point is not None:
        project.in_point = max(0.0, float(payload.in_point))
    if payload.out_point is not None:
        project.out_point = max(0.0, float(payload.out_point))
    _touch(project)
    db.commit()
    db.refresh(project)
    return project.to_dict()


# ------------------------------------------------------------------------ tracks


@router.post("/projects/{project_id}/tracks", status_code=201)
def create_track(project_id: str, payload: TrackCreate, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    if payload.kind not in TRACK_KINDS:
        raise HTTPException(status_code=422, detail="Unknown track kind")
    track = _make_track(project, payload.kind, payload.name)
    _touch(project)
    db.commit()
    return track.to_dict()


@router.patch("/tracks/{track_id}")
def patch_track(track_id: str, payload: TrackPatch, db: Session = Depends(get_db)):
    track = db.get(Track, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "visible", "enabled", "locked", "muted", "solo", "opacity", "volume", "height"):
        if field in data and data[field] is not None:
            setattr(track, field, data[field])
    if data.get("blend_mode") is not None:
        if data["blend_mode"] not in BLEND_MODES:
            raise HTTPException(status_code=422, detail="Unknown blend mode")
        track.blend_mode = data["blend_mode"]
    _touch(track.project)
    db.commit()
    return track.to_dict()


@router.delete("/tracks/{track_id}")
def delete_track(track_id: str, db: Session = Depends(get_db)):
    track = db.get(Track, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    project = track.project
    db.delete(track)
    _touch(project)
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------- clips


@router.post("/clips", status_code=201)
def create_clip(payload: ClipCreate, db: Session = Depends(get_db)):
    track = db.get(Track, payload.track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    asset = None
    if payload.asset_id:
        asset = db.get(Asset, payload.asset_id)
        if not asset:
            raise HTTPException(status_code=404, detail="Asset not found")

    kind = payload.kind or (asset.kind if asset else "text")
    if kind != "text" and not asset:
        raise HTTPException(status_code=422, detail="Non-text clips need an asset")

    style: dict[str, Any] = payload.style or {}
    if kind == "text":
        style = {
            "font_size": 64,
            "color": "#ffffff",
            "x": 0.5,
            "y": 0.82,
            **style,
        }

    clip = Clip(
        id=uuid.uuid4().hex[:12],
        track_id=track.id,
        asset_id=payload.asset_id,
        kind=kind,
        start=max(0.0, min(MAX_TIME, float(payload.start))),
        duration=max(MIN_CLIP, min(MAX_TIME, float(payload.duration))),
        in_point=max(0.0, float(payload.in_point)),
        speed=clamp(float(payload.speed), 0.05, 8.0),
        volume=clamp(float(payload.volume), 0.0, 2.0),
        pan=clamp(float(payload.pan), -1.0, 1.0),
        fade_in=max(0.0, float(payload.fade_in)),
        fade_out=max(0.0, float(payload.fade_out)),
        reverse=bool(payload.reverse),
        enabled=bool(payload.enabled),
        text=payload.text if kind == "text" else None,
        style=style,
        transform=normalize_transform(payload.transform),
        effects=normalize_effects(payload.effects),
        keyframes=normalize_keyframes(payload.keyframes),
        transition=normalize_transition(payload.transition),
    )
    db.add(clip)
    _touch(track.project)
    db.commit()
    return clip.to_dict()


def _apply_clip_patch(clip: Clip, payload: ClipPatch, db: Session) -> None:
    data = payload.model_dump(exclude_unset=True)
    if "track_id" in data and data["track_id"]:
        track = db.get(Track, data["track_id"])
        if not track:
            raise HTTPException(status_code=404, detail="Track not found")
        clip.track_id = track.id
    if data.get("asset_id") is not None:
        asset = db.get(Asset, data["asset_id"])
        if not asset:
            raise HTTPException(status_code=404, detail="Asset not found")
        clip.asset_id = asset.id
        if clip.kind != "text":
            clip.kind = asset.kind
    if data.get("start") is not None:
        clip.start = max(0.0, min(MAX_TIME, float(data["start"])))
    if data.get("duration") is not None:
        clip.duration = max(MIN_CLIP, min(MAX_TIME, float(data["duration"])))
    if data.get("in_point") is not None:
        clip.in_point = max(0.0, float(data["in_point"]))
    if data.get("speed") is not None:
        clip.speed = clamp(float(data["speed"]), 0.05, 8.0)
    if data.get("volume") is not None:
        clip.volume = clamp(float(data["volume"]), 0.0, 2.0)
    if data.get("pan") is not None:
        clip.pan = clamp(float(data["pan"]), -1.0, 1.0)
    if data.get("fade_in") is not None:
        clip.fade_in = max(0.0, float(data["fade_in"]))
    if data.get("fade_out") is not None:
        clip.fade_out = max(0.0, float(data["fade_out"]))
    if data.get("reverse") is not None:
        clip.reverse = bool(data["reverse"])
    if data.get("enabled") is not None:
        clip.enabled = bool(data["enabled"])
    if data.get("locked") is not None:
        clip.locked = bool(data["locked"])
    if data.get("text") is not None:
        clip.text = data["text"]
    if data.get("style") is not None:
        clip.style = {**(clip.style or {}), **data["style"]}
    if data.get("transform") is not None:
        clip.transform = normalize_transform({**(clip.transform or {}), **data["transform"]})
    if data.get("effects") is not None:
        clip.effects = normalize_effects(data["effects"])
    if data.get("keyframes") is not None:
        clip.keyframes = normalize_keyframes(data["keyframes"])
    if data.get("transition") is not None:
        clip.transition = normalize_transition({**(clip.transition or {}), **data["transition"]})


@router.patch("/clips/{clip_id}")
def patch_clip(clip_id: str, payload: ClipPatch, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    _apply_clip_patch(clip, payload, db)
    _touch(clip.track.project)
    db.commit()
    return clip.to_dict()


@router.delete("/clips/{clip_id}")
def delete_clip(clip_id: str, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    project = clip.track.project
    db.delete(clip)
    _touch(project)
    db.commit()
    return {"ok": True}


@router.post("/clips/{clip_id}/ripple-delete")
def ripple_delete(clip_id: str, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    track = clip.track
    project = track.project
    end = float(clip.start) + float(clip.duration)
    duration = float(clip.duration)
    shifted = 0
    for other in list(track.clips):
        if other.id == clip.id:
            continue
        if float(other.start) >= end - 1e-4:
            other.start = max(0.0, float(other.start) - duration)
            shifted += 1
    db.delete(clip)
    _touch(project)
    db.commit()
    return {"ok": True, "shifted": shifted}


@router.post("/clips/{clip_id}/split")
def split_clip(clip_id: str, payload: SplitRequest, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    offset = float(payload.at) - float(clip.start)
    if offset <= MIN_CLIP or offset >= float(clip.duration) - MIN_CLIP:
        raise HTTPException(status_code=422, detail="Split point must be inside the clip")

    right = _copy_clip(clip)
    right.start = float(clip.start) + offset
    right.duration = float(clip.duration) - offset
    if clip.reverse:
        # A reversed clip reads its source backwards: the left half keeps the
        # upper source range and the right half keeps the lower range, so both
        # sides meet at the same source frame at the cut.
        right.in_point = float(clip.in_point)
        clip.in_point = max(
            0.0, float(clip.in_point) + (float(clip.duration) - offset) * float(clip.speed or 1.0)
        )
    else:
        right.in_point = float(clip.in_point) + offset * float(clip.speed or 1.0)
    clip.duration = offset
    db.add(right)
    _touch(clip.track.project)
    db.commit()
    return {"left": clip.to_dict(), "right": right.to_dict()}


@router.post("/clips/{clip_id}/duplicate", status_code=201)
def duplicate_clip(clip_id: str, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    clone = _copy_clip(clip)
    clone.start = _free_start(
        clip.track, float(clip.start) + float(clip.duration), float(clip.duration)
    )
    db.add(clone)
    _touch(clip.track.project)
    db.commit()
    return clone.to_dict()


@router.post("/clips/{clip_id}/slip")
def slip_clip(clip_id: str, payload: SlipRequest, db: Session = Depends(get_db)):
    """Move the source window without moving the clip in the sequence."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    speed = max(0.05, float(clip.speed or 1.0))
    limit = None
    if clip.asset and clip.kind in ("video", "audio"):
        limit = max(0.0, float(clip.asset.duration or 0.0) - float(clip.duration) * speed)
    new_in = float(clip.in_point) + float(payload.delta) * speed
    clip.in_point = max(0.0, min(new_in, limit)) if limit is not None else max(0.0, new_in)
    _touch(clip.track.project)
    db.commit()
    return clip.to_dict()


@router.post("/clips/{clip_id}/slide")
def slide_clip(clip_id: str, payload: SlideRequest, db: Session = Depends(get_db)):
    """Move a clip and adjust the neighbouring edit points around it."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    track = clip.track
    clips = sorted(track.clips, key=lambda c: float(c.start))
    index = next((i for i, c in enumerate(clips) if c.id == clip.id), -1)
    prev_clip = clips[index - 1] if index > 0 else None
    next_clip = clips[index + 1] if 0 <= index < len(clips) - 1 else None

    low = float(prev_clip.start) + MIN_CLIP if prev_clip else 0.0
    new_start = clamp(float(clip.start) + float(payload.delta), low, MAX_TIME)

    if prev_clip:
        prev_clip.duration = max(MIN_CLIP, new_start - float(prev_clip.start))
    if next_clip:
        old_start = float(next_clip.start)
        next_clip.start = new_start + float(clip.duration)
        shift = float(next_clip.start) - old_start
        if not next_clip.reverse:
            next_clip.in_point = max(
                0.0, float(next_clip.in_point) + shift * float(next_clip.speed or 1.0)
            )
    clip.start = new_start
    _touch(track.project)
    db.commit()
    return clip.to_dict()


@router.post("/clips/{clip_id}/reverse")
def reverse_clip(clip_id: str, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    clip.reverse = not bool(clip.reverse)
    _touch(clip.track.project)
    db.commit()
    return clip.to_dict()


# ----------------------------------------------------------------------- markers


@router.post("/projects/{project_id}/markers", status_code=201)
def create_marker(project_id: str, payload: MarkerCreate, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    marker = {
        "id": uuid.uuid4().hex[:8],
        "time": round(max(0.0, min(MAX_TIME, float(payload.time))), 3),
        "label": payload.label,
        "color": payload.color,
    }
    project.markers = sorted((project.markers or []) + [marker], key=lambda item: item["time"])
    _touch(project)
    db.commit()
    return marker


@router.patch("/markers/{marker_id}")
def patch_marker(marker_id: str, payload: MarkerPatch, db: Session = Depends(get_db)):
    project = (
        db.query(Project)
        .filter(Project.markers.isnot(None))
        .all()
    )
    for candidate in project:
        for marker in candidate.markers or []:
            if marker.get("id") != marker_id:
                continue
            if payload.time is not None:
                marker["time"] = round(max(0.0, float(payload.time)), 3)
            if payload.label is not None:
                marker["label"] = payload.label
            if payload.color is not None:
                marker["color"] = payload.color
            candidate.markers = sorted(candidate.markers, key=lambda item: item["time"])
            _touch(candidate)
            db.commit()
            return marker
    raise HTTPException(status_code=404, detail="Marker not found")


@router.delete("/markers/{marker_id}")
def delete_marker(marker_id: str, db: Session = Depends(get_db)):
    for candidate in db.query(Project).filter(Project.markers.isnot(None)).all():
        markers = [m for m in (candidate.markers or []) if m.get("id") != marker_id]
        if len(markers) != len(candidate.markers or []):
            candidate.markers = markers
            _touch(candidate)
            db.commit()
            return {"ok": True}
    raise HTTPException(status_code=404, detail="Marker not found")
