import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
)
from sqlalchemy.orm import relationship

from .db import Base
from .engine import DEFAULT_TRANSFORM, DEFAULT_TRANSITION


def new_id() -> str:
    return uuid.uuid4().hex[:12]


class Asset(Base):
    __tablename__ = "assets"

    id = Column(String, primary_key=True, default=new_id)
    name = Column(String, nullable=False)
    kind = Column(String, nullable=False)  # video | audio | image
    path = Column(String, nullable=False)
    duration = Column(Float, default=0.0)
    width = Column(Integer, default=0)
    height = Column(Integer, default=0)
    fps = Column(Float, default=0.0)
    has_audio = Column(Integer, default=0)
    size = Column(Integer, default=0)
    thumb = Column(String, nullable=True)
    waveform = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "duration": round(self.duration or 0.0, 3),
            "width": self.width or 0,
            "height": self.height or 0,
            "fps": round(self.fps or 0.0, 3),
            "has_audio": bool(self.has_audio),
            "size": self.size or 0,
            "url": f"/media/{self.id}",
            "thumb_url": f"/media/{self.id}/thumb" if self.thumb else None,
            "waveform": self.waveform,
        }


class Project(Base):
    __tablename__ = "projects"

    id = Column(String, primary_key=True, default=new_id)
    name = Column(String, nullable=False, default="Untitled")
    width = Column(Integer, default=1280)
    height = Column(Integer, default=720)
    fps = Column(Float, default=30.0)
    background = Column(String, default="#000000")
    in_point = Column(Float, default=0.0)
    out_point = Column(Float, nullable=True)
    markers = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    tracks = relationship(
        "Track",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="Track.position",
    )
    renders = relationship("RenderJob", back_populates="project", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "width": self.width,
            "height": self.height,
            "fps": self.fps,
            "background": self.background,
            "in_point": round(float(self.in_point or 0.0), 3),
            "out_point": None if self.out_point is None else round(float(self.out_point), 3),
            "markers": self.markers or [],
            "tracks": [t.to_dict() for t in self.tracks],
        }


class Track(Base):
    __tablename__ = "tracks"

    id = Column(String, primary_key=True, default=new_id)
    project_id = Column(String, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    kind = Column(String, nullable=False, default="video")  # video | audio | text
    name = Column(String, nullable=False, default="V1")
    position = Column(Integer, default=1)
    visible = Column(Boolean, default=True)
    enabled = Column(Boolean, default=True)
    locked = Column(Boolean, default=False)
    muted = Column(Boolean, default=False)
    solo = Column(Boolean, default=False)
    opacity = Column(Float, default=1.0)
    blend_mode = Column(String, default="normal")
    volume = Column(Float, default=1.0)
    height = Column(Integer, default=58)

    project = relationship("Project", back_populates="tracks")
    clips = relationship(
        "Clip",
        back_populates="track",
        cascade="all, delete-orphan",
        order_by="Clip.start",
    )

    def to_dict(self):
        return {
            "id": self.id,
            "kind": self.kind,
            "name": self.name,
            "position": self.position,
            "visible": bool(self.visible if self.visible is not None else True),
            "enabled": bool(self.enabled if self.enabled is not None else True),
            "locked": bool(self.locked),
            "muted": bool(self.muted),
            "solo": bool(self.solo),
            "opacity": round(float(self.opacity if self.opacity is not None else 1.0), 3),
            "blend_mode": self.blend_mode or "normal",
            "volume": round(float(self.volume if self.volume is not None else 1.0), 3),
            "height": int(self.height or 58),
            "clips": [c.to_dict() for c in self.clips],
        }


class Clip(Base):
    __tablename__ = "clips"

    id = Column(String, primary_key=True, default=new_id)
    track_id = Column(String, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False)
    asset_id = Column(String, ForeignKey("assets.id", ondelete="SET NULL"), nullable=True)
    kind = Column(String, nullable=False, default="video")  # video | audio | image | text
    start = Column(Float, nullable=False, default=0.0)
    duration = Column(Float, nullable=False, default=1.0)
    in_point = Column(Float, nullable=False, default=0.0)
    speed = Column(Float, nullable=False, default=1.0)
    volume = Column(Float, nullable=False, default=1.0)
    pan = Column(Float, default=0.0)
    fade_in = Column(Float, default=0.0)
    fade_out = Column(Float, default=0.0)
    reverse = Column(Boolean, default=False)
    enabled = Column(Boolean, default=True)
    locked = Column(Boolean, default=False)
    text = Column(String, nullable=True)
    style = Column(JSON, nullable=True)
    transform = Column(JSON, nullable=True)
    effects = Column(JSON, nullable=True)
    keyframes = Column(JSON, nullable=True)
    transition = Column(JSON, nullable=True)

    track = relationship("Track", back_populates="clips")
    asset = relationship("Asset")

    def to_dict(self):
        return {
            "id": self.id,
            "track_id": self.track_id,
            "asset_id": self.asset_id,
            "kind": self.kind,
            "start": round(self.start, 3),
            "duration": round(self.duration, 3),
            "in_point": round(self.in_point, 3),
            "speed": self.speed,
            "volume": self.volume,
            "pan": round(float(self.pan or 0.0), 3),
            "fade_in": round(float(self.fade_in or 0.0), 3),
            "fade_out": round(float(self.fade_out or 0.0), 3),
            "reverse": bool(self.reverse),
            "enabled": bool(self.enabled if self.enabled is not None else True),
            "locked": bool(self.locked),
            "text": self.text,
            "style": self.style or {},
            "transform": {**DEFAULT_TRANSFORM, **(self.transform or {})},
            "effects": self.effects or [],
            "keyframes": self.keyframes or {},
            "transition": {**DEFAULT_TRANSITION, **(self.transition or {})},
            "name": self.asset.name if self.asset else (self.text or "Text"),
        }


class RenderJob(Base):
    __tablename__ = "renders"

    id = Column(String, primary_key=True, default=new_id)
    project_id = Column(String, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    status = Column(String, default="queued")  # queued | running | done | failed
    progress = Column(Float, default=0.0)
    message = Column(String, default="")
    output_path = Column(String, nullable=True)
    error = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    finished_at = Column(DateTime, nullable=True)

    project = relationship("Project", back_populates="renders")

    def to_dict(self):
        return {
            "id": self.id,
            "project_id": self.project_id,
            "status": self.status,
            "progress": round(self.progress or 0.0, 3),
            "message": self.message or "",
            "error": self.error,
            "download_url": f"/exports/{self.id}.mp4" if self.status == "done" else None,
        }
