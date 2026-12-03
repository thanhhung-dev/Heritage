"""Read contracts for the heritage Tour Manager."""
from typing import Literal
from pydantic import BaseModel
from apps.backend.schemas.admin_scene import SceneOut, ReadinessIssue, TourReadiness
from apps.backend.schemas.heritage import ModelAssetOut
from apps.backend.schemas.admin_heritage import AdminHeritageOut


class WorkspaceScene(SceneOut):
    model_source: Literal['exterior', 'interior', 'scene', 'missing']
    models: list[ModelAssetOut]
    configured: bool
    issues: list[ReadinessIssue]


class TourWorkspace(BaseModel):
    heritage: AdminHeritageOut
    scenes: list[WorkspaceScene]
    readiness: TourReadiness
    edit_visibility: Literal['immediate'] = 'immediate'
