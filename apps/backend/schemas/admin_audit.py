from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


class AuditEventOut(BaseModel):
    id: str
    action: str
    resource_type: str
    resource_id: str | None
    actor_account_id: int | None
    result: Literal['success', 'failure', 'denied']
    request_id: str | None
    created_at: datetime
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator('id', mode='before')
    @classmethod
    def serialize_identifier(cls, value):
        return str(value)


class AuditPage(BaseModel):
    items: list[AuditEventOut]
    next_before_id: str | None
