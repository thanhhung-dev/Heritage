"""Public member-management DTOs; credentials and session generations stay private."""
from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class MemberOut(BaseModel):
    id: int
    email: str
    username: str
    role_id: int | None
    role: str
    is_active: bool
    locked_until: datetime | None
    created_at: datetime
    updated_at: datetime | None


class MemberPage(BaseModel):
    items: list[MemberOut]
    next_cursor: str | None
    total: int
    offset: int = 0
    has_more: bool = False
    admin_count: int = 0
    member_count: int = 0


class MemberRoleOut(BaseModel):
    id: int
    name: str


class MemberCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: EmailStr
    username: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=12, max_length=1024)
    role_id: int = Field(gt=0, lt=2**63)

    @field_validator('username', mode='before')
    @classmethod
    def clean_username(cls, value):
        return value.strip() if isinstance(value, str) else value


class MemberPatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_updated_at: datetime | None = Field(...)
    email: EmailStr | None = None
    username: str | None = Field(default=None, min_length=1, max_length=255)
    role_id: int | None = Field(default=None, gt=0, lt=2**63)
    is_active: bool | None = Field(default=None, strict=True)

    @field_validator('username', mode='before')
    @classmethod
    def clean_username(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode='after')
    def require_changes(self):
        changes = self.model_fields_set - {'expected_updated_at'}
        if not changes or any(getattr(self, field) is None for field in changes):
            raise ValueError('Submit at least one non-null account change.')
        return self
