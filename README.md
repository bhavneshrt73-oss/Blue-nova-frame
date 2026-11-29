# Blue Nova Frame — video editor engine

A working non-linear video editor: a multi-track timeline you can trim, retime,
split, slip and slide in the browser, plus a real ffmpeg render pipeline that
composites transforms, keyframed animation, effects, transitions and mixed audio
into an MP4.

Nothing is mocked — the preview plays the actual source media, the timeline is a
structured edit model, and every export is an H.264/AAC file built by ffmpeg from
that model.

```
frontend/            React + Vite editor (timeline, preview, inspector)
  engine/            timeline evaluation, keyframes, effects, snapping, audio graph
  components/        timeline, preview compositor, inspector panels
backend/app/         FastAPI service
  engine.py          pure time/keyframe/source/audio evaluation
  media.py           ffprobe inspection, thumbnails, waveform peaks
  render.py          timeline -> ffmpeg filtergraph compiler + job runner
  files.py           HTTP Range streaming (seeking in preview/export)
  models.py          projects, tracks, clips, assets, render jobs
  seed.py            one-time demo media + demo timeline
backend/tests/       engine tests (upload, edits, keyframes, real renders)
```

## Engine capabilities

| Area | Behaviour |
| --- | --- |
| Media | Upload video/audio/image; ffprobe metadata, JPEG thumbnail, 600-bucket waveform peaks |
| Timeline | Video, text and audio tracks with visibility, enable, lock, mute, solo, opacity, blend mode, volume and row height |
| Time | Sequence frame rate, frame-quantized scrubbing, `HH:MM:SS:FF` timecode, in/out playback range |
| Clips | Timeline start/duration, source in point, speed 0.05×–8×, reverse, volume, pan, fade in/out, enabled/locked |
| Editing | Move, trim, split, duplicate, delete, ripple delete, slip (Alt+drag), slide (Ctrl+drag), reverse, replace media |
| Snapping | Clip edges, playhead, markers, in/out points and timeline bounds, with a snap guide |
| Transform | Position, scale, rotation and opacity per clip, animated by keyframes |
| Keyframes | Linear/hold interpolation, ease-in/out/in-out, per-property tracks for opacity, position, scale, rotation and volume |
| Effects | Brightness, contrast, saturation, blur, grayscale, sepia, invert, hue and vignette, ordered and bypassable |
| Transitions | Cross dissolve, fade, wipe and slide at a clip's leading edge, with easing and transition tails |
| Compositing | Layered video/text compositing, track opacity, normal plus multiply/screen/overlay/soft-light/hard-light/difference/add/darken/lighten blend modes |
| Audio | Per-clip and per-track gain, constant-power pan, fades, keyframed volume, mute/solo, sample-rate conversion, limiter |
| Preview | Real multi-layer playback: every active visual layer is seeked and composited live, with effects, transforms, transitions and audio |
| Export | ffmpeg `filter_complex`: trim/retime/reverse/fit/scale/rotate → effects → keyframed alpha → overlay/blend → drawtext → audio trim/atempo/fade/pan/delay/amix/alimiter; background job with `-progress` parsing |
| History | Snapshot-based undo/redo of every edit, restored through the API |
| Delivery | Range-capable streaming for media and exports, so scrubbing and downloads work |

Keyframes are stored in **clip-relative seconds**; transform positions are
fractions of the canvas; transitions animate the incoming clip over the layer
beneath it (the outgoing clip's last frame is held for the transition tail).

Storage is SQLite plus files under `DATA_DIR` (default `/data`): `media/`,
`thumbs/`, `exports/`.

## Run (development)

The backend image carries the media toolchain and installs deps at build time;
source is mounted, never baked:

```bash
docker build -t nova-backend:dev backend
docker network create nova-net
docker volume create nova-data nova-web-node

docker run -d --name nova-backend --network nova-net --network-alias backend \
  -v "$PWD/backend:/workspace" -v nova-data:/data nova-backend:dev

docker run -d --name nova-web --network nova-net -p 3000:3000 \
  -v "$PWD/frontend:/workspace" -v nova-web-node:/workspace/node_modules \
  -e VITE_API_TARGET=http://backend:8000 -w /workspace node:22-slim \
  sh -ec "npm install --no-audit --no-fund && exec npm run dev -- --host 0.0.0.0 --port 3000"
```

The web entry point is <http://localhost:3000>; `/api`, `/media` and `/exports`
are proxied to the backend by the Vite dev server (single origin, no CORS in the
browser).

| Variable | Purpose |
| --- | --- |
| `DATA_DIR` | SQLite file, uploaded media, thumbnails and exports (default `/data`) |
| `SKIP_SEED=1` | Do not generate the demo media/timeline |
| `VITE_API_TARGET` | Backend origin used by the Vite proxy (default `http://backend:8000`) |
| `BASE44_PREVIEW_MODE` | Set to `1` by the sandbox; only then are the sandbox preview hosts appended to Vite's `allowedHosts`. Unset or any other value keeps the stock `localhost`-only allowlist |
| `BASE44_SANDBOX_HOST_DOMAIN`, `BASE44_PUBLIC_HOST_SUFFIX` | Sandbox host values used for those allowlist entries (never hardcoded) |

Hot reload: the backend runs `uvicorn --reload`; the frontend uses Vite HMR with
polling watchers for bind mounts.

## Tests

```bash
docker run --rm -v "$PWD/backend:/workspace" -w /workspace nova-backend:dev python -m pytest -q
```

Covers upload/probe/waveform, range requests, clip patch/split maths, keyframe
interpolation and easing, source mapping with speed/reverse, transform
evaluation, pan, track/clip property round-trips, duplicate/slip/slide/ripple
delete, markers and snapshot restore, and full renders with effects, blend modes,
transitions, keyframed alpha, text and mixed audio (verified with ffprobe), plus
in/out export ranges.

## API

```
GET    /api/health
GET    /api/projects                 POST /api/projects
GET    /api/projects/{id}            PATCH /api/projects/{id}
PUT    /api/projects/{id}/state      restore a timeline snapshot (undo/redo)
POST   /api/projects/{id}/tracks     PATCH /api/tracks/{id}   DELETE /api/tracks/{id}
POST   /api/clips                    PATCH /api/clips/{id}   DELETE /api/clips/{id}
POST   /api/clips/{id}/split         {"at": seconds}
POST   /api/clips/{id}/duplicate
POST   /api/clips/{id}/ripple-delete
POST   /api/clips/{id}/slip          {"delta": seconds}
POST   /api/clips/{id}/slide         {"delta": seconds}
POST   /api/clips/{id}/reverse
POST   /api/projects/{id}/markers    PATCH /api/markers/{id}  DELETE /api/markers/{id}
POST   /api/projects/{id}/render     GET /api/renders/{id}
GET    /api/assets                   POST /api/assets (multipart)
GET    /media/{id}                   GET /media/{id}/thumb   GET /media/{id}/waveform
GET    /exports/{jobId}.mp4
```

## Editor shortcuts

`Space` play/pause · `S` split at playhead · `D` duplicate · `Del` delete ·
`Shift+Del` ripple delete · `Alt+drag` slip · `Ctrl/Cmd+drag` slide ·
`I`/`O` set in/out · `M` marker · `N` snapping · `L` loop range ·
`←`/`→` step one frame (`Shift` one second) · `V` selection tool · `C` razor ·
`Ctrl/Cmd+Z` undo · `Ctrl/Cmd+Shift+Z` redo · `Esc` deselect.

Drag media from the library onto a track to place it at that time; drag clip
edges to trim, drag the body to move, and use the razor tool to cut.
