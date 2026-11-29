import os
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..db import get_db
from ..files import serve_file
from ..media import (
    MEDIA_DIR,
    kind_for_extension,
    make_thumbnail,
    make_waveform,
    probe,
)
from ..models import Asset, Clip
from fastapi import Request

router = APIRouter(prefix="/api/assets", tags=["assets"])
media_router = APIRouter(prefix="/media", tags=["media"])


@router.get("")
def list_assets(db: Session = Depends(get_db)):
    return [a.to_dict() for a in db.query(Asset).order_by(Asset.created_at.desc()).all()]


@router.post("", status_code=201)
async def upload_asset(file: UploadFile = File(...), db: Session = Depends(get_db)):
    filename = file.filename or "untitled"
    ext = os.path.splitext(filename)[1].lower()
    try:
        kind = kind_for_extension(ext)
    except ValueError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc

    asset_id = uuid.uuid4().hex[:12]
    dest = os.path.join(MEDIA_DIR, f"{asset_id}{ext}")
    with open(dest, "wb") as out:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)

    try:
        info = probe(dest)
    except ValueError as exc:
        os.remove(dest)
        raise HTTPException(status_code=422, detail=f"Could not read media: {exc}") from exc

    thumb = make_thumbnail(dest, kind, asset_id)
    waveform = make_waveform(dest) if (kind == "audio" or info["has_audio"]) else None

    asset = Asset(
        id=asset_id,
        name=filename,
        kind=kind,
        path=dest,
        duration=info["duration"],
        width=info["width"],
        height=info["height"],
        fps=info["fps"],
        has_audio=1 if info["has_audio"] else 0,
        size=os.path.getsize(dest),
        thumb=thumb,
        waveform=waveform,
    )
    db.add(asset)
    db.commit()
    return asset.to_dict()


@router.delete("/{asset_id}")
def delete_asset(asset_id: str, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    # Clips that referenced the media are removed with it.
    db.query(Clip).filter(Clip.asset_id == asset_id).delete(synchronize_session=False)
    path, thumb = asset.path, asset.thumb
    db.delete(asset)
    db.commit()
    for target in (path, thumb):
        if target and os.path.exists(target):
            os.remove(target)
    return {"ok": True}


@media_router.get("/{asset_id}")
def stream_asset(asset_id: str, request: Request, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    return serve_file(asset.path, request)


@media_router.get("/{asset_id}/thumb")
def asset_thumb(asset_id: str, request: Request, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset or not asset.thumb:
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return serve_file(asset.thumb, request)


@media_router.get("/{asset_id}/waveform")
def asset_waveform(asset_id: str, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    return {"peaks": asset.waveform or []}
