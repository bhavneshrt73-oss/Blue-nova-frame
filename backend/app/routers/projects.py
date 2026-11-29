import uuid
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Asset, Clip, Project, Track

router = APIRouter(prefix="/api", tags=["projects"])

TRACK_KINDS = {"video", "audio", "text"}
MIN_CLIP = 0.05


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


class TrackCreate(BaseModel):
    kind: str = "video"
    name: Optional[str] = None


class ClipCreate(BaseModel):
    track_id: str
    asset_id: Optional[str] = None
    kind: Optional[str] = None
    start: float = 0.0
    duration: float = 4.0
    in_point: float = 0.0
    speed: float = 1.0
    volume: float = 1.0
    text: Optional[str] = None
    style: Optional[dict] = None


class ClipPatch(BaseModel):
    start: Optional[float] = None
    duration: Optional[float] = None
    in_point: Optional[float] = None
    speed: Optional[float] = None
    volume: Optional[float] = None
    text: Optional[str] = None
    style: Optional[dict] = None
    track_id: Optional[str] = None


class SplitRequest(BaseModel):
    at: float


def _get_project(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _touch(project: Project) -> None:
    from datetime import datetime

    project.updated_at = datetime.utcnow()


def _default_track(project: Project, kind: str) -> Track:
    tracks = [t for t in project.tracks if t.kind == kind]
    if tracks:
        return sorted(tracks, key=lambda t: t.position or 0)[-1]
    return _make_track(project, kind)


def _make_track(project: Project, kind: str, name: str | None = None) -> Track:
    same_kind = [t for t in project.tracks if t.kind == kind]
    position = max([t.position or 0 for t in same_kind] + [0]) + 1
    label = name or {"video": f"V{position}", "audio": f"A{position}", "text": f"T{position}"}[kind]
    track = Track(
        id=uuid.uuid4().hex[:12], project_id=project.id, kind=kind, name=label, position=position
    )
    project.tracks.append(track)
    return track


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
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(project, field, value)
    _touch(project)
    db.commit()
    return project.to_dict()


@router.delete("/projects/{project_id}")
def delete_project(project_id: str, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    db.delete(project)
    db.commit()
    return {"ok": True}


@router.post("/projects/{project_id}/tracks", status_code=201)
def create_track(project_id: str, payload: TrackCreate, db: Session = Depends(get_db)):
    project = _get_project(db, project_id)
    if payload.kind not in TRACK_KINDS:
        raise HTTPException(status_code=422, detail="Unknown track kind")
    track = _make_track(project, payload.kind, payload.name)
    _touch(project)
    db.commit()
    return track.to_dict()


@router.delete("/tracks/{track_id}")
def delete_track(track_id: str, db: Session = Depends(get_db)):
    track = db.get(Track, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    db.delete(track)
    db.commit()
    return {"ok": True}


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

    duration = max(MIN_CLIP, float(payload.duration))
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
        start=max(0.0, float(payload.start)),
        duration=duration,
        in_point=max(0.0, float(payload.in_point)),
        speed=max(0.05, float(payload.speed)),
        volume=max(0.0, float(payload.volume)),
        text=payload.text if kind == "text" else None,
        style=style,
    )
    db.add(clip)
    _touch(track.project)
    db.commit()
    return clip.to_dict()


def _apply_clip_patch(clip: Clip, payload: ClipPatch) -> None:
    data = payload.model_dump(exclude_unset=True)
    if "track_id" in data and data["track_id"]:
        clip.track_id = data["track_id"]
    if data.get("start") is not None:
        clip.start = max(0.0, float(data["start"]))
    if data.get("duration") is not None:
        clip.duration = max(MIN_CLIP, float(data["duration"]))
    if data.get("in_point") is not None:
        clip.in_point = max(0.0, float(data["in_point"]))
    if data.get("speed") is not None:
        clip.speed = min(8.0, max(0.05, float(data["speed"])))
    if data.get("volume") is not None:
        clip.volume = min(2.0, max(0.0, float(data["volume"])))
    if data.get("text") is not None:
        clip.text = data["text"]
    if data.get("style") is not None:
        clip.style = {**(clip.style or {}), **data["style"]}


@router.patch("/clips/{clip_id}")
def patch_clip(clip_id: str, payload: ClipPatch, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    _apply_clip_patch(clip, payload)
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


@router.post("/clips/{clip_id}/split")
def split_clip(clip_id: str, payload: SplitRequest, db: Session = Depends(get_db)):
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    offset = float(payload.at) - float(clip.start)
    if offset <= MIN_CLIP or offset >= float(clip.duration) - MIN_CLIP:
        raise HTTPException(status_code=422, detail="Split point must be inside the clip")

    right = Clip(
        id=uuid.uuid4().hex[:12],
        track_id=clip.track_id,
        asset_id=clip.asset_id,
        kind=clip.kind,
        start=float(clip.start) + offset,
        duration=float(clip.duration) - offset,
        in_point=float(clip.in_point) + offset * float(clip.speed or 1.0),
        speed=clip.speed,
        volume=clip.volume,
        text=clip.text,
        style=clip.style,
    )
    clip.duration = offset
    db.add(right)
    _touch(clip.track.project)
    db.commit()
    return {"left": clip.to_dict(), "right": right.to_dict()}
