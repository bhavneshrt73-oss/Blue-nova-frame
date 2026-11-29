import json
import os
import subprocess
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.engine import (
    clip_source_time,
    ease,
    equal_power_pan,
    evaluate_keyframes,
    evaluate_transform,
)
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _make_video(path: str, seconds: float = 3.0) -> str:
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", f"testsrc2=size=320x180:rate=30:duration={seconds}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", path,
        ],
        check=True,
    )
    return path


def _probe(path: str) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def test_keyframe_interpolation_and_easing():
    keyframes = {
        "opacity": [
            {"time": 0, "value": 0, "interpolation": "linear", "easing": "ease-in"},
            {"time": 2, "value": 1, "interpolation": "hold", "easing": "none"},
            {"time": 4, "value": 0.5, "interpolation": "hold", "easing": "none"},
        ]
    }
    assert evaluate_keyframes(keyframes, "opacity", -1, 1) == 0
    assert evaluate_keyframes(keyframes, "opacity", 1, 1) == pytest.approx(0.25)
    assert evaluate_keyframes(keyframes, "opacity", 3, 1) == pytest.approx(1.0)
    assert evaluate_keyframes(keyframes, "opacity", 9, 1) == pytest.approx(0.5)
    assert evaluate_keyframes({}, "opacity", 1, 0.7) == 0.7
    assert ease(0.5, "ease-in-out") == pytest.approx(0.5)
    assert ease(0.5, "ease-in") == pytest.approx(0.25)


def test_source_mapping_speed_and_reverse():
    clip = SimpleNamespace(start=10.0, duration=7.0, in_point=5.0, speed=1.0, reverse=False)
    assert clip_source_time(clip, 10.0) == pytest.approx(5.0)
    assert clip_source_time(clip, 17.0) == pytest.approx(12.0)
    clip.speed = 2.0
    assert clip_source_time(clip, 13.5) == pytest.approx(12.0)
    clip.reverse = True
    assert clip_source_time(clip, 10.0) == pytest.approx(5.0 + 7.0 * 2.0)
    assert clip_source_time(clip, 17.0) == pytest.approx(5.0)


def test_transform_evaluation_uses_keyframes():
    clip = SimpleNamespace(
        start=2.0,
        duration=4.0,
        transform={"opacity": 0.5, "scaleX": 2.0},
        keyframes={
            "opacity": [
                {"time": 0, "value": 0, "interpolation": "linear"},
                {"time": 2, "value": 1, "interpolation": "linear"},
            ],
            "scaleX": [{"time": 0, "value": 1, "interpolation": "linear"}],
        },
    )
    mid = evaluate_transform(clip, 3.0)
    assert mid["opacity"] == pytest.approx(0.5)
    assert mid["scaleX"] == pytest.approx(1.0)
    end = evaluate_transform(clip, 5.0)
    assert end["opacity"] == pytest.approx(1.0)


def test_pan_is_constant_power():
    left, right = equal_power_pan(-1)
    assert left == pytest.approx(1.0) and right == pytest.approx(0.0, abs=1e-6)
    left, right = equal_power_pan(0)
    assert left == pytest.approx(right)
    assert left**2 + right**2 == pytest.approx(1.0)


def _project_with_asset(client, tmp_path, name="Advanced"):
    media = _make_video(str(tmp_path / f"{name}.mp4"), seconds=3)
    with open(media, "rb") as handle:
        asset = client.post(
            "/api/assets", files={"file": (f"{name}.mp4", handle, "video/mp4")}
        ).json()
    project = client.post(
        "/api/projects", json={"name": name, "width": 320, "height": 180, "fps": 30}
    ).json()
    video_track = next(t for t in project["tracks"] if t["kind"] == "video")
    return project, video_track, asset


def test_track_and_clip_properties_roundtrip(client, tmp_path):
    project, video_track, asset = _project_with_asset(client, tmp_path, "Props")

    track = client.patch(
        f"/api/tracks/{video_track['id']}",
        json={"opacity": 0.6, "blend_mode": "screen", "locked": True, "volume": 0.5},
    ).json()
    assert track["opacity"] == 0.6
    assert track["blend_mode"] == "screen"
    assert track["locked"] is True

    clip = client.post(
        "/api/clips",
        json={
            "track_id": video_track["id"],
            "asset_id": asset["id"],
            "start": 0,
            "duration": 2,
            "transform": {"scaleX": 1.4, "positionX": 0.25, "rotation": 15},
            "effects": [
                {"type": "brightness", "enabled": True, "params": {"value": 1.2}},
                {"type": "blur", "enabled": True, "params": {"value": 4}},
            ],
            "keyframes": {
                "opacity": [
                    {"time": 0, "value": 0, "interpolation": "linear"},
                    {"time": 1, "value": 1, "interpolation": "linear", "easing": "ease-out"},
                ]
            },
            "transition": {"type": "dissolve", "duration": 0.5, "easing": "ease-in-out"},
            "fade_in": 0.3,
            "pan": -0.4,
        },
    ).json()
    assert clip["transform"]["scaleX"] == 1.4
    assert clip["transform"]["positionX"] == 0.25
    assert len(clip["effects"]) == 2
    assert clip["keyframes"]["opacity"][1]["easing"] == "ease-out"
    assert clip["transition"]["type"] == "dissolve"
    assert clip["pan"] == -0.4

    patched = client.patch(
        f"/api/clips/{clip['id']}",
        json={"transform": {"opacity": 0.5}, "transition": {"duration": 0.8}},
    ).json()
    assert patched["transform"]["scaleX"] == 1.4
    assert patched["transform"]["opacity"] == 0.5
    assert patched["transition"]["duration"] == 0.8


def test_editing_operations(client, tmp_path):
    project, track, asset = _project_with_asset(client, tmp_path, "Ops")
    clips = []
    for index in range(3):
        clips.append(
            client.post(
                "/api/clips",
                json={
                    "track_id": track["id"],
                    "asset_id": asset["id"],
                    "start": index * 1.0,
                    "duration": 1.0,
                    "in_point": 0,
                },
            ).json()
        )
    first, second, third = clips

    dup = client.post(f"/api/clips/{first['id']}/duplicate")
    assert dup.status_code == 201
    assert dup.json()["start"] == pytest.approx(3.0)
    client.delete(f"/api/clips/{dup.json()['id']}")

    slipped = client.post(
        f"/api/clips/{first['id']}/slip", json={"delta": 0.5}
    ).json()
    assert slipped["in_point"] == pytest.approx(0.5)
    assert slipped["start"] == pytest.approx(0)

    slid = client.post(
        f"/api/clips/{second['id']}/slide", json={"delta": 0.5}
    ).json()
    assert slid["start"] == pytest.approx(1.5)
    detail = client.get(f"/api/projects/{project['id']}").json()
    stored = {c["id"]: c for t in detail["tracks"] for c in t["clips"]}
    assert stored[first["id"]]["duration"] == pytest.approx(1.5)
    assert stored[third["id"]]["start"] == pytest.approx(2.5)

    reversed_clip = client.post(f"/api/clips/{first['id']}/reverse").json()
    assert reversed_clip["reverse"] is True

    removed = client.post(f"/api/clips/{first['id']}/ripple-delete")
    assert removed.status_code == 200
    detail = client.get(f"/api/projects/{project['id']}").json()
    stored = {c["id"]: c for t in detail["tracks"] for c in t["clips"]}
    assert first["id"] not in stored
    assert stored[second["id"]]["start"] == pytest.approx(0.0)


def test_markers_and_state_restore(client, tmp_path):
    project, track, asset = _project_with_asset(client, tmp_path, "State")
    clip = client.post(
        "/api/clips",
        json={"track_id": track["id"], "asset_id": asset["id"], "start": 0, "duration": 1},
    ).json()
    marker = client.post(
        f"/api/projects/{project['id']}/markers",
        json={"time": 0.5, "label": "Beat", "color": "#34d399"},
    ).json()
    assert marker["label"] == "Beat"

    snapshot = client.get(f"/api/projects/{project['id']}").json()
    client.patch(f"/api/clips/{clip['id']}", json={"start": 2.0})
    client.delete(f"/api/clips/{clip['id']}")

    restored = client.put(
        f"/api/projects/{project['id']}/state",
        json={
            "tracks": snapshot["tracks"],
            "markers": snapshot["markers"],
            "in_point": 0.25,
            "out_point": 2.5,
        },
    )
    assert restored.status_code == 200, restored.text
    body = restored.json()
    stored = [c for t in body["tracks"] for c in t["clips"]]
    assert len(stored) == 1 and stored[0]["id"] == clip["id"]
    assert body["in_point"] == 0.25
    assert body["markers"][0]["label"] == "Beat"


def test_render_advanced_graph(client, tmp_path):
    project, track, asset = _project_with_asset(client, tmp_path, "AdvancedRender")
    audio_track = next(t for t in project["tracks"] if t["kind"] == "audio")
    text_track = next(t for t in project["tracks"] if t["kind"] == "text")

    client.patch(f"/api/tracks/{track['id']}", json={"blend_mode": "screen", "opacity": 0.9})

    client.post(
        "/api/clips",
        json={
            "track_id": track["id"],
            "asset_id": asset["id"],
            "start": 0,
            "duration": 1.5,
            "effects": [
                {"type": "brightness", "params": {"value": 1.2}},
                {"type": "saturation", "params": {"value": 1.4}},
                {"type": "vignette", "params": {"value": 1}},
            ],
        },
    )
    client.post(
        "/api/clips",
        json={
            "track_id": track["id"],
            "asset_id": asset["id"],
            "start": 1.5,
            "duration": 1.5,
            "in_point": 0.5,
            "transform": {"scaleX": 0.7, "scaleY": 0.7, "positionX": 0.15, "rotation": 8},
            "keyframes": {
                "opacity": [
                    {"time": 0, "value": 0, "interpolation": "linear"},
                    {"time": 1.0, "value": 1, "interpolation": "linear", "easing": "ease-in-out"},
                ]
            },
            "transition": {"type": "dissolve", "duration": 0.6, "easing": "ease-in-out"},
        },
    )
    client.post(
        "/api/clips",
        json={
            "track_id": text_track["id"],
            "kind": "text",
            "start": 0.2,
            "duration": 2.0,
            "text": "ENGINE",
            "style": {"font_size": 36, "color": "#8ab4ff", "x": 0.5, "y": 0.4},
            "transition": {"type": "fade", "duration": 0.4},
        },
    )
    client.post(
        "/api/clips",
        json={
            "track_id": audio_track["id"],
            "asset_id": asset["id"],
            "kind": "audio",
            "start": 0,
            "duration": 3,
            "volume": 0.6,
            "pan": -0.5,
            "fade_in": 0.5,
            "fade_out": 0.5,
        },
    )

    job = client.post(f"/api/projects/{project['id']}/render")
    assert job.status_code == 202, job.text
    job_id = job.json()["id"]
    deadline = time.time() + 120
    status = job.json()
    while time.time() < deadline:
        status = client.get(f"/api/renders/{job_id}").json()
        if status["status"] in ("done", "failed"):
            break
        time.sleep(0.5)
    assert status["status"] == "done", status

    download = client.get(status["download_url"])
    assert download.status_code == 200
    out_path = os.path.join(tmp_path, "advanced.mp4")
    with open(out_path, "wb") as handle:
        handle.write(download.content)
    info = _probe(out_path)
    video = next(s for s in info["streams"] if s["codec_type"] == "video")
    audio = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    assert (video["width"], video["height"]) == (320, 180)
    assert audio is not None
    assert 2.7 <= float(info["format"]["duration"]) <= 3.6


def test_render_respects_in_out_range(client, tmp_path):
    project, track, asset = _project_with_asset(client, tmp_path, "Range")
    client.post(
        "/api/clips",
        json={"track_id": track["id"], "asset_id": asset["id"], "start": 0, "duration": 3},
    )
    client.patch(f"/api/projects/{project['id']}", json={"in_point": 0.5, "out_point": 2.0})
    job = client.post(f"/api/projects/{project['id']}/render").json()
    deadline = time.time() + 90
    status = job
    while time.time() < deadline:
        status = client.get(f"/api/renders/{job['id']}").json()
        if status["status"] in ("done", "failed"):
            break
        time.sleep(0.5)
    assert status["status"] == "done", status
    download = client.get(status["download_url"])
    out_path = os.path.join(tmp_path, "range.mp4")
    with open(out_path, "wb") as handle:
        handle.write(download.content)
    info = _probe(out_path)
    assert 1.4 <= float(info["format"]["duration"]) <= 2.4


def test_reverse_split_preserves_source_continuity(client, tmp_path):
    project, track, asset = _project_with_asset(client, tmp_path, "ReverseSplit")
    clip = client.post(
        "/api/clips",
        json={
            "track_id": track["id"],
            "asset_id": asset["id"],
            "start": 0,
            "duration": 3,
            "in_point": 0,
        },
    ).json()
    client.post(f"/api/clips/{clip['id']}/reverse")
    split = client.post(f"/api/clips/{clip['id']}/split", json={"at": 1.0})
    assert split.status_code == 200, split.text
    left, right = split.json()["left"], split.json()["right"]
    assert left["reverse"] is True and right["reverse"] is True
    assert left["duration"] == pytest.approx(1.0)
    assert left["in_point"] == pytest.approx(2.0)
    assert right["start"] == pytest.approx(1.0)
    assert right["duration"] == pytest.approx(2.0)
    assert right["in_point"] == pytest.approx(0.0)

    left_clip = SimpleNamespace(start=0, duration=1, in_point=2, speed=1, reverse=True)
    right_clip = SimpleNamespace(start=1, duration=2, in_point=0, speed=1, reverse=True)
    assert clip_source_time(left_clip, 1.0) == pytest.approx(2.0)
    assert clip_source_time(right_clip, 1.0) == pytest.approx(2.0)
