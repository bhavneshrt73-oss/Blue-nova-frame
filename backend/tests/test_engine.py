import json
import os
import subprocess
import time

import pytest
from fastapi.testclient import TestClient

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


def test_upload_probes_media(client, tmp_path):
    media = _make_video(str(tmp_path / "clip.mp4"))
    with open(media, "rb") as handle:
        response = client.post("/api/assets", files={"file": ("clip.mp4", handle, "video/mp4")})
    assert response.status_code == 201, response.text
    asset = response.json()
    assert asset["kind"] == "video"
    assert asset["width"] == 320 and asset["height"] == 180
    assert asset["has_audio"] is True
    assert 2.8 <= asset["duration"] <= 3.3
    assert asset["thumb_url"]
    assert asset["waveform"] and len(asset["waveform"]) > 100

    ranged = client.get(asset["url"], headers={"Range": "bytes=0-99"})
    assert ranged.status_code == 206
    assert ranged.headers["content-range"].startswith("bytes 0-99/")
    assert len(ranged.content) == 100


def test_timeline_edit_and_split(client, tmp_path):
    media = _make_video(str(tmp_path / "edit.mp4"), seconds=4)
    with open(media, "rb") as handle:
        asset = client.post("/api/assets", files={"file": ("edit.mp4", handle, "video/mp4")}).json()

    project = client.post("/api/projects", json={"name": "Edit", "width": 320, "height": 180, "fps": 30}).json()
    assert {t["kind"] for t in project["tracks"]} == {"video", "audio", "text"}
    video_track = next(t for t in project["tracks"] if t["kind"] == "video")

    clip = client.post(
        "/api/clips",
        json={"track_id": video_track["id"], "asset_id": asset["id"], "start": 0, "duration": 4},
    ).json()
    patched = client.patch(f"/api/clips/{clip['id']}", json={"start": 1.5, "in_point": 0.5, "speed": 2}).json()
    assert patched["start"] == 1.5 and patched["in_point"] == 0.5 and patched["speed"] == 2

    split = client.post(f"/api/clips/{clip['id']}/split", json={"at": 2.5})
    assert split.status_code == 200, split.text
    left, right = split.json()["left"], split.json()["right"]
    assert left["duration"] == pytest.approx(1.0)
    assert right["start"] == pytest.approx(2.5)
    assert right["in_point"] == pytest.approx(0.5 + 1.0 * 2)
    assert right["duration"] == pytest.approx(3.0)

    # Split outside the clip is rejected.
    assert client.post(f"/api/clips/{clip['id']}/split", json={"at": 99}).status_code == 422

    detail = client.get(f"/api/projects/{project['id']}").json()
    stored = [c for t in detail["tracks"] for c in t["clips"]]
    assert len(stored) == 2


def test_render_produces_playable_mp4(client, tmp_path):
    media = _make_video(str(tmp_path / "render.mp4"), seconds=3)
    with open(media, "rb") as handle:
        asset = client.post("/api/assets", files={"file": ("render.mp4", handle, "video/mp4")}).json()

    project = client.post(
        "/api/projects", json={"name": "Render", "width": 320, "height": 180, "fps": 30}
    ).json()
    video_track = next(t for t in project["tracks"] if t["kind"] == "video")
    text_track = next(t for t in project["tracks"] if t["kind"] == "text")

    client.post(
        "/api/clips",
        json={"track_id": video_track["id"], "asset_id": asset["id"], "start": 0, "duration": 1.5},
    )
    client.post(
        "/api/clips",
        json={
            "track_id": video_track["id"], "asset_id": asset["id"],
            "start": 1.5, "duration": 1.5, "in_point": 1.0, "speed": 1.5,
        },
    )
    client.post(
        "/api/clips",
        json={
            "track_id": text_track["id"], "kind": "text", "start": 0.2, "duration": 2.0,
            "text": "NOVA", "style": {"font_size": 40, "color": "#8ab4ff", "x": 0.5, "y": 0.5},
        },
    )

    job = client.post(f"/api/projects/{project['id']}/render")
    assert job.status_code == 202, job.text
    job_id = job.json()["id"]

    deadline = time.time() + 90
    status = job.json()
    while time.time() < deadline:
        status = client.get(f"/api/renders/{job_id}").json()
        if status["status"] in ("done", "failed"):
            break
        time.sleep(0.5)
    assert status["status"] == "done", status
    assert status["progress"] == 1.0
    assert status["download_url"] == f"/exports/{job_id}.mp4"

    download = client.get(status["download_url"])
    assert download.status_code == 200
    out_path = os.path.join(tmp_path, "out.mp4")
    with open(out_path, "wb") as handle:
        handle.write(download.content)

    info = _probe(out_path)
    streams = info["streams"]
    video = next(s for s in streams if s["codec_type"] == "video")
    audio = next((s for s in streams if s["codec_type"] == "audio"), None)
    assert (video["width"], video["height"]) == (320, 180)
    assert audio is not None
    assert 2.6 <= float(info["format"]["duration"]) <= 3.6


def test_empty_timeline_render_rejected(client):
    project = client.post("/api/projects", json={"name": "Empty"}).json()
    assert client.post(f"/api/projects/{project['id']}/render").status_code == 422
