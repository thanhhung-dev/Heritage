"""Standalone administrative 3D model asset library endpoints (decoupled from scenes)."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.backend.data.models.admin_asset import AdminAssetUpload
from apps.backend.data.models.heritage import Heritage
from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
from apps.backend.data.models.scene import Scene
from apps.backend.integrations.assets import asset_policy
from apps.backend.schemas.scene_config import safe_asset_reference
from apps.backend.services.admin_audit import record_event
from apps.backend.services.admin_common import require_tables
from apps.backend.shared.security import get_auth_db, require_admin

ResourceId = Annotated[int, Path(gt=0, lt=2**63)]

router = APIRouter(
    prefix="/api/admin/model-assets",
    tags=["Admin 3D model library"],
    dependencies=[Depends(require_admin)],
)


class AdminModelAssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    heritage_id: int | None = None
    file_url: str
    format: str
    lod_level: int
    compression: str | None = None
    file_size_bytes: int | None = None
    created_at: datetime | None = None


class AdminModelAssetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    heritage_id: int | None = Field(default=None, gt=0, lt=2**63)
    upload_id: UUID | None = None
    file_url: str | None = Field(default=None, min_length=1, max_length=2048)
    format: Literal["glb", "splat", "sog"] = "glb"
    lod_level: int = Field(default=0, ge=0, le=100)
    compression: str | None = Field(default=None, max_length=64)
    file_size_bytes: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_source(self) -> "AdminModelAssetCreate":
        if self.upload_id is None and self.file_url is None:
            raise ValueError("Provide either upload_id or file_url.")
        if self.upload_id is not None and self.file_url is not None:
            raise ValueError("Provide only one of upload_id or file_url.")
        if self.file_url is not None:
            safe_asset_reference(self.file_url)
        return self


def _serialize(row: ModelAsset) -> AdminModelAssetOut:
    dto = AdminModelAssetOut.model_validate(row)
    resolved = asset_policy().resolve(row.file_url)
    if resolved is not None:
        dto.file_url = resolved
    return dto


@router.get("", response_model=list[AdminModelAssetOut])
async def list_model_assets(
    response: Response,
    heritage_id: int | None = Query(default=None, gt=0, lt=2**63),
    limit: int = Query(default=100, ge=1, le=500),
    db: AsyncSession = Depends(get_auth_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    stmt = select(ModelAsset).order_by(ModelAsset.id.desc()).limit(limit)
    if heritage_id is not None:
        stmt = stmt.where(ModelAsset.heritage_id == heritage_id)
    rows = (await db.scalars(stmt)).all()
    return [_serialize(row) for row in rows]


@router.post("", response_model=AdminModelAssetOut, status_code=201)
async def create_model_asset(
    data: AdminModelAssetCreate,
    response: Response,
    actor=Depends(require_admin),
    db: AsyncSession = Depends(get_auth_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    actor_id = int(actor["sub"])
    await require_tables(db, "admin_audit_event")

    if data.heritage_id is not None and await db.get(Heritage, data.heritage_id) is None:
        raise HTTPException(404, "Heritage not found.")

    if data.upload_id is not None:
        await require_tables(db, "admin_asset_upload")
        ticket = await db.get(AdminAssetUpload, data.upload_id)
        if ticket is None or ticket.actor_account_id != actor_id:
            raise HTTPException(404, "Model upload not found.")
        if ticket.purpose != "model" or ticket.completed_at is None:
            raise HTTPException(409, "Complete a verified model upload before registering it.")
        file_url = ticket.public_url
        fmt = ticket.filename.rsplit(".", 1)[-1].lower()
        if fmt not in {"glb", "splat", "sog"}:
            raise HTTPException(422, "Unsupported 3D model format.")
        file_size = ticket.size_bytes
    else:
        assert data.file_url is not None
        if asset_policy().resolve(data.file_url) is None:
            raise HTTPException(422, "The model host is outside the allowed asset hosts.")
        file_url = data.file_url
        fmt = data.format
        file_size = data.file_size_bytes

    row = ModelAsset(
        heritage_id=data.heritage_id,
        file_url=file_url,
        format=fmt,
        lod_level=data.lod_level,
        compression=data.compression,
        file_size_bytes=file_size,
    )
    db.add(row)
    await db.flush()
    await record_event(
        db,
        actor_id,
        "model.create",
        "model_asset",
        row.id,
        metadata={"heritage_id": data.heritage_id},
    )
    result = _serialize(row)
    await db.commit()
    return result


@router.post("/{model_id}/scenes/{scene_id}", status_code=204)
async def attach_model_to_scene(
    model_id: ResourceId,
    scene_id: ResourceId,
    response: Response,
    actor=Depends(require_admin),
    db: AsyncSession = Depends(get_auth_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    await require_tables(db, "admin_audit_event")
    if await db.get(ModelAsset, model_id) is None:
        raise HTTPException(404, "Model asset not found.")
    if await db.get(Scene, scene_id) is None:
        raise HTTPException(404, "Scene not found.")
    if await db.get(SceneModelAsset, (scene_id, model_id)) is None:
        db.add(SceneModelAsset(scene_id=scene_id, model_asset_id=model_id))
        await record_event(
            db,
            int(actor["sub"]),
            "model.attach_scene",
            "model_asset",
            model_id,
            metadata={"scene_id": scene_id},
        )
        await db.commit()
    return Response(status_code=204)


@router.delete("/{model_id}/scenes/{scene_id}", status_code=204)
async def detach_model_from_scene(
    model_id: ResourceId,
    scene_id: ResourceId,
    response: Response,
    actor=Depends(require_admin),
    db: AsyncSession = Depends(get_auth_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    await require_tables(db, "admin_audit_event")
    link = await db.get(SceneModelAsset, (scene_id, model_id))
    if link is None:
        raise HTTPException(404, "Model asset is not attached to this scene.")
    await db.delete(link)
    await record_event(
        db,
        int(actor["sub"]),
        "model.detach_scene",
        "model_asset",
        model_id,
        metadata={"scene_id": scene_id},
    )
    await db.commit()
    return Response(status_code=204)


@router.delete("/{model_id}", status_code=204)
async def delete_model_asset(
    model_id: ResourceId,
    response: Response,
    actor=Depends(require_admin),
    db: AsyncSession = Depends(get_auth_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    await require_tables(db, "admin_audit_event")
    row = await db.get(ModelAsset, model_id)
    if row is None:
        raise HTTPException(404, "Model asset not found.")
    await db.delete(row)
    await record_event(db, int(actor["sub"]), "model.delete", "model_asset", model_id)
    await db.commit()
    return Response(status_code=204)
