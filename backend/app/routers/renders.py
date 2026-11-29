import os
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..db import get_db
from ..files import serve_file
from ..media import EXPORT_DIR
from ..models import Project, RenderJob
from ..render import start_render

router = APIRouter(prefix="/api", tags=["renders"])
exports_router = APIRouter(prefix="/exports", tags=["exports"])


@router.post("/projects/{project_id}/render", status_code=202)
def render_project(project_id: str, db: Session = Depends(get_db)):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not any(clip for track in project.tracks for clip in track.clips):
        raise HTTPException(status_code=422, detail="Timeline is empty")

    job = RenderJob(id=uuid.uuid4().hex[:12], project_id=project.id, status="queued", message="Queued")
    db.add(job)
    db.commit()
    start_render(job.id)
    return job.to_dict()


@router.get("/renders/{job_id}")
def get_render(job_id: str, db: Session = Depends(get_db)):
    job = db.get(RenderJob, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Render not found")
    return job.to_dict()


@router.get("/projects/{project_id}/renders")
def list_renders(project_id: str, db: Session = Depends(get_db)):
    jobs = (
        db.query(RenderJob)
        .filter(RenderJob.project_id == project_id)
        .order_by(RenderJob.created_at.desc())
        .limit(20)
        .all()
    )
    return [j.to_dict() for j in jobs]


@exports_router.get("/{job_id}.mp4")
def download_render(job_id: str, request: Request, db: Session = Depends(get_db)):
    job = db.get(RenderJob, job_id)
    path = os.path.join(EXPORT_DIR, f"{job_id}.mp4")
    if not job or job.status != "done" or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Render not available")
    return serve_file(path, request, download_name="export.mp4")
