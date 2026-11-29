"""One-time demo content so a fresh workspace opens with something to edit."""

import os
import subprocess

from .db import SessionLocal
from .media import MEDIA_DIR, make_thumbnail, make_waveform, probe
from .models import Asset, Clip, Project, Track

DEMO_SOURCES = [
    {
        "key": "nebula",
        "name": "Nebula Sweep.mp4",
        "kind": "video",
        "args": [
            "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=6",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest",
        ],
    },
    {
        "key": "bars",
        "name": "Color Bars.mp4",
        "kind": "video",
        "args": [
            "-f", "lavfi", "-i", "smptebars=size=1280x720:rate=30:duration=6",
            "-f", "lavfi", "-i", "sine=frequency=660:duration=6",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest",
        ],
    },
    {
        "key": "tone",
        "name": "Ambient Tone.m4a",
        "kind": "audio",
        "args": [
            "-f", "lavfi", "-i", "sine=frequency=220:duration=10",
            "-c:a", "aac", "-b:a", "128k",
        ],
    },
]


def _generate(spec) -> Asset | None:
    ext = os.path.splitext(spec["name"])[1]
    asset_id = f"demo{spec['key']}"
    dest = os.path.join(MEDIA_DIR, f"{asset_id}{ext}")
    if not os.path.exists(dest):
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-y", *spec["args"], dest], capture_output=True
        )
        if proc.returncode != 0 or not os.path.exists(dest):
            return None
    info = probe(dest)
    return Asset(
        id=asset_id,
        name=spec["name"],
        kind=spec["kind"],
        path=dest,
        duration=info["duration"],
        width=info["width"],
        height=info["height"],
        fps=info["fps"],
        has_audio=1 if info["has_audio"] else 0,
        size=os.path.getsize(dest),
        thumb=make_thumbnail(dest, spec["kind"], asset_id),
        waveform=make_waveform(dest) if spec["kind"] == "audio" or info["has_audio"] else None,
    )


def seed_if_empty() -> None:
    db = SessionLocal()
    try:
        if db.query(Project).count() > 0:
            return
        assets = {}
        for spec in DEMO_SOURCES:
            asset = _generate(spec)
            if asset:
                existing = db.get(Asset, asset.id)
                if existing:
                    assets[spec["key"]] = existing
                else:
                    db.add(asset)
                    assets[spec["key"]] = asset
        db.flush()

        project = Project(
            id="demo-project",
            name="Blue Nova — Demo Timeline",
            width=1280,
            height=720,
            fps=30.0,
            in_point=0.0,
            out_point=10.0,
            markers=[
                {"id": "m1", "time": 0.5, "label": "Title in", "color": "#8ab4ff"},
                {"id": "m2", "time": 6.0, "label": "Cut", "color": "#34d399"},
                {"id": "m3", "time": 9.0, "label": "Outro", "color": "#fbbf24"},
            ],
        )
        db.add(project)
        db.flush()

        v2 = Track(id="demo-v2", project_id=project.id, kind="video", name="V2", position=2)
        v1 = Track(id="demo-v1", project_id=project.id, kind="video", name="V1", position=1)
        t1 = Track(id="demo-t1", project_id=project.id, kind="text", name="T1", position=1)
        a1 = Track(id="demo-a1", project_id=project.id, kind="audio", name="A1", position=1)
        db.add_all([v2, v1, t1, a1])
        db.flush()

        clips = []
        if "nebula" in assets:
            clips.append(
                Clip(
                    id="demo-c1", track_id=v1.id, asset_id=assets["nebula"].id, kind="video",
                    start=0.0, duration=6.0, in_point=0.0, speed=1.0, volume=1.0,
                    effects=[
                        {"id": "fx1", "type": "saturation", "enabled": True, "params": {"value": 1.2}},
                    ],
                )
            )
        if "bars" in assets:
            clips.append(
                Clip(
                    id="demo-c2", track_id=v1.id, asset_id=assets["bars"].id, kind="video",
                    start=6.0, duration=5.0, in_point=0.5, speed=1.0, volume=1.0,
                    transition={"type": "dissolve", "duration": 0.8, "easing": "ease-in-out"},
                    transform={"positionX": 0.0, "positionY": 0.0, "scaleX": 1.0, "scaleY": 1.0,
                               "rotation": 0.0, "opacity": 1.0},
                )
            )
        clips.append(
            Clip(
                id="demo-c3", track_id=t1.id, kind="text", start=0.5, duration=4.0,
                text="BLUE NOVA FRAME", volume=0.0,
                style={"font_size": 96, "color": "#8ab4ff", "x": 0.5, "y": 0.5},
                keyframes={
                    "opacity": [
                        {"time": 0.0, "value": 0.0, "interpolation": "linear", "easing": "ease-out"},
                        {"time": 0.8, "value": 1.0, "interpolation": "linear", "easing": "none"},
                        {"time": 3.4, "value": 1.0, "interpolation": "hold", "easing": "none"},
                    ]
                },
            )
        )
        if "tone" in assets:
            clips.append(
                Clip(
                    id="demo-c4", track_id=a1.id, asset_id=assets["tone"].id, kind="audio",
                    start=0.0, duration=10.0, in_point=0.0, speed=1.0, volume=0.35,
                    fade_in=1.0, fade_out=2.0, pan=-0.2,
                )
            )
        db.add_all(clips)
        db.commit()
    finally:
        db.close()
