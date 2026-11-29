# Blue Nova Frame — video editor engine

A working non-linear video editor: a multi-track timeline you can trim, retime and
split in the browser, and a real ffmpeg render pipeline that composites the
timeline into an MP4.

Nothing is mocked — the preview plays the actual source media, and every export is
an H.264/AAC file built by ffmpeg from the stored edit.

```
frontend/            React + Vite editor (timeline, preview, inspector)
backend/app/         FastAPI service
  media.py           ffprobe inspection, thumbnails, waveform peaks
  render.py          timeline -> ffmpeg filtergraph compiler + job runner
  files.py           HTTP Range streaming (seeking in preview/export)
  models.py          projects, tracks, clips, assets, render jobs
  seed.py            one-time demo media + demo timeline
backend/tests/       engine tests (upload, edit, split, real render)
```

## Engine capabilities

| Area | Behaviour |
| --- | --- |
| Media | Upload video/audio/image; ffprobe metadata, JPEG thumbnail, 600-bucket waveform peaks |
| Timeline | Video, text and audio tracks; clips with `start`, `duration`, `in_point`, `speed`, `volume` |
| Editing | Drag to move, drag edges to trim, split at playhead, retime 0.05×–8×, volume, text styling |
| Preview | Real playback: the active clip is seeked to `in_point + (playhead - start) × speed`, drift corrected against the timeline clock, audio clips layered, text overlays drawn live |
| Export | ffmpeg `filter_complex`: per-clip trim/retime/scale/pad → `overlay` at timeline offsets → `drawtext` → audio `atrim`/`atempo`/`adelay`/`amix`/`alimiter`; background job with `-progress` parsing |
| Delivery | Range-capable streaming for media and exports, so scrubbing and downloads work |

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

Covers upload/probe/waveform, range requests, clip patch and split maths, and a
full render that is then probed with ffprobe (resolution, audio stream, duration).

## API

```
GET    /api/health
GET    /api/projects                 POST /api/projects
GET    /api/projects/{id}            PATCH /api/projects/{id}
POST   /api/projects/{id}/tracks     DELETE /api/tracks/{id}
POST   /api/clips                    PATCH /api/clips/{id}   DELETE /api/clips/{id}
POST   /api/clips/{id}/split         {"at": seconds}
POST   /api/projects/{id}/render     GET /api/renders/{id}
GET    /api/assets                   POST /api/assets (multipart)
GET    /media/{id}                   GET /media/{id}/thumb   GET /media/{id}/waveform
GET    /exports/{jobId}.mp4
```

## Editor shortcuts

`Space` play/pause · `S` split selected clip at the playhead · `Del` remove clip ·
`Esc` deselect. Drag media from the library onto a track to place it at that time.
