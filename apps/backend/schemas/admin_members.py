"""Public member-management DTOs; credentials and session generations stay private."""
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class LibraryScope(BaseModel):
    model_config = ConfigDict(extra='forbid')
    bucket: str = Field(min_length=1, max_length=255)
    prefix: str = Field(max_length=1024)
    label: str = Field(default='', max_length=1024)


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
    full_name: str | None = None
    last_active_at: datetime | None = None
    library_scopes: list[LibraryScope] = Field(default_factory=list)
    setup_required: bool = False


class MemberCreateOut(MemberOut):
    setup_email_status: Literal['not_requested', 'sent', 'failed'] = 'not_requested'


class SetupEmailRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_updated_at: datetime | None = Field(...)


class SetupEmailOut(BaseModel):
    status: Literal['sent', 'failed']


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
    username: str | None = Field(default=None, min_length=1, max_length=255)
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    password: str | None = Field(default=None, min_length=12, max_length=1024, repr=False)
    library_scopes: list[LibraryScope] = Field(default_factory=list, max_length=100)
    send_setup_email: bool = False
    role_id: int = Field(gt=0, lt=2**63)

    @field_validator('username', 'full_name', mode='before')
    @classmethod
    def clean_username(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode='after')
    def require_identity_and_password(self):
        if not self.username and not self.full_name:
            raise ValueError('A full name or username is required.')
        if not self.send_setup_email and not self.password:
            raise ValueError('Provide an initial password or request a setup email.')
        if self.send_setup_email and self.password:
            raise ValueError('Choose either a setup email or an initial password.')
        return self


class MemberPatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_updated_at: datetime | None = Field(...)
    email: EmailStr | None = None
    username: str | None = Field(default=None, min_length=1, max_length=255)
    role_id: int | None = Field(default=None, gt=0, lt=2**63)
    is_active: bool | None = Field(default=None, strict=True)
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    library_scopes: list[LibraryScope] | None = Field(default=None, max_length=100)

    @field_validator('username', 'full_name', mode='before')
    @classmethod
    def clean_username(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode='after')
    def require_changes(self):
        changes = self.model_fields_set - {'expected_updated_at'}
        if not changes or any(getattr(self, field) is None for field in changes):
            raise ValueError('Submit at least one non-null account change.')
        return self
