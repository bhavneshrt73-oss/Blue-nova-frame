import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .db import Base, engine
from .media import EXPORT_DIR, MEDIA_DIR, THUMB_DIR
from .routers.assets import media_router, router as assets_router
from .routers.projects import router as projects_router
from .routers.renders import exports_router, router as renders_router
from .seed import seed_if_empty

app = FastAPI(title="Blue Nova Frame — Video Engine", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

for directory in (MEDIA_DIR, THUMB_DIR, EXPORT_DIR):
    os.makedirs(directory, exist_ok=True)


@app.on_event("startup")
def _startup() -> None:
    Base.metadata.create_all(bind=engine)
    if os.environ.get("SKIP_SEED") != "1":
        try:
            seed_if_empty()
        except Exception as exc:  # pragma: no cover - demo content is best-effort
            print(f"[seed] skipped: {exc}")


@app.get("/api/health")
def health():
    return {"status": "ok", "engine": "ffmpeg"}


app.include_router(projects_router)
app.include_router(assets_router)
app.include_router(media_router)
app.include_router(renders_router)
app.include_router(exports_router)
