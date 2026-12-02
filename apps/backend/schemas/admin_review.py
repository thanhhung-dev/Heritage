from datetime import datetime
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, Field, model_validator
from apps.backend.schemas.admin_common import AdminWrite


class ReviewSubmit(AdminWrite):
    document_id: UUID
    expected_revision: int = Field(gt=0, strict=True)
    note: str = Field(default='', max_length=5000)


class DocumentWorkflowOut(BaseModel):
    revision: int
    document_status: str
    review_status: str
    job: dict | None = None


class ReviewDecision(AdminWrite):
    status: Literal['approved', 'changes_requested']
    expected_revision: int = Field(gt=0, strict=True)
    note: str = Field(default='', max_length=5000)

    @model_validator(mode='after')
    def require_change_reason(self):
        if self.status == 'changes_requested' and not self.note:
            raise ValueError('Explain the changes required before returning this document.')
        return self


class ReviewOut(BaseModel):
    id: str
    document_id: str
    document_revision: int
    status: Literal['pending', 'approved', 'changes_requested']
    note: str
    submitted_by: int
    decided_by: int | None
    created_at: datetime
    updated_at: datetime
    title: str
    filename: str
    region: str | None
    source_type: str | None
    source_url: str | None
    object_key: str
    size_bytes: int
    submitted_by_name: str | None = None


class ReviewPage(BaseModel):
    items: list[ReviewOut]
    next_cursor: str | None
