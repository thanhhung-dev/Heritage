"""Member lifecycle against the existing account/roles tables."""
from __future__ import annotations
from datetime import datetime, timezone
import secrets
from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import delete, func, or_, select, text
from uuid import uuid4
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from apps.backend.shared.security import hash_password
from apps.backend.data.models.admin import AccountRole, AdminAccount
from apps.backend.data.models.member_workspace import MemberLibraryGrant, MemberWorkspace
from apps.backend.services.member_capabilities import setup_email_ready
from apps.backend.services.member_schema import workspace_ready
from apps.backend.services.member_libraries import scope_key, validate_library_scopes
from apps.backend.services.member_setup import deliver_setup_email
from apps.backend.schemas.admin_members import (
    LibraryScope,
    MemberCreate,
    MemberCreateOut,
    MemberOut,
    MemberPage,
    MemberPatch,
    MemberRoleOut,
    SetupEmailOut,
)


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def member_out(account: AdminAccount, role: str | None) -> MemberOut:
    return MemberOut(id=account.id, email=account.email, username=account.username,
        role_id=account.role_id, role=role or '', is_active=account.is_active,
        locked_until=account.locked_until, created_at=account.created_at, updated_at=account.updated_at)


class Members:
    def __init__(self, db: AsyncSession, actor_id: int):
        self.db, self.actor_id = db, actor_id
        self._workspace_ready = None

    async def workspace_available(self):
        if self._workspace_ready is None:
            self._workspace_ready = await workspace_ready(self.db)
        return self._workspace_ready

    async def require_workspace(self):
        if not await self.workspace_available():
            raise HTTPException(503, 'Members workspace migration is required for this action.')

    async def enrich(self, items):
        if not items or not await self.workspace_available():
            return items
        identifiers = [item.id for item in items]
        workspaces = {row.account_id: row for row in (await self.db.scalars(select(MemberWorkspace).where(MemberWorkspace.account_id.in_(identifiers)))).all()}
        grants = (await self.db.scalars(select(MemberLibraryGrant).where(MemberLibraryGrant.account_id.in_(identifiers)).order_by(MemberLibraryGrant.prefix))).all()
        for item in items:
            workspace = workspaces.get(item.id)
            if workspace:
                item.full_name, item.last_active_at, item.setup_required = workspace.full_name, workspace.last_active_at, workspace.setup_required
            item.library_scopes = [LibraryScope(bucket=grant.bucket, prefix=grant.prefix, label=grant.label) for grant in grants if grant.account_id == item.id]
        return items

    async def replace_grants(self, identifier, scopes):
        validated = await run_in_threadpool(validate_library_scopes, scopes)
        await self.db.execute(delete(MemberLibraryGrant).where(MemberLibraryGrant.account_id == identifier))
        self.db.add_all([MemberLibraryGrant(account_id=identifier, scope_key=scope_key(row['bucket'], row['prefix']), **row) for row in validated])

    async def list(self, q: str = '', after: int = 0, limit: int = 100,
                   offset: int = 0, role_id: int | None = None, status: str = '') -> MemberPage:
        base = select(AdminAccount, AccountRole.name).outerjoin(AccountRole, AccountRole.id == AdminAccount.role_id)
        ready = await self.workspace_available()
        if ready:
            base = base.outerjoin(MemberWorkspace, MemberWorkspace.account_id == AdminAccount.id)
        if q:
            fields = [AdminAccount.username.icontains(q, autoescape=True), AdminAccount.email.icontains(q, autoescape=True)]
            if ready:
                fields.append(MemberWorkspace.full_name.icontains(q, autoescape=True))
            base = base.where(or_(*fields))
        if role_id is not None:
            base = base.where(AdminAccount.role_id == role_id)
        if status:
            available = AdminAccount.is_active.is_(True) & or_(AdminAccount.locked_until.is_(None),
                AdminAccount.locked_until <= datetime.now(timezone.utc).replace(tzinfo=None))
            base = base.where(available if status == 'active' else ~available)
        filtered = base.subquery()
        total = await self.db.scalar(select(func.count()).select_from(filtered)) or 0
        admins = await self.db.scalar(select(func.count()).select_from(filtered).where(func.upper(filtered.c.name) == 'ADMIN')) or 0
        rows = (await self.db.execute(base.where(AdminAccount.id > after).order_by(AdminAccount.id).offset(offset).limit(limit + 1))).all()
        items = await self.enrich([member_out(account, role) for account, role in rows[:limit]])
        return MemberPage(items=items, total=total, offset=offset, has_more=len(rows) > limit,
            admin_count=admins, member_count=total-admins, next_cursor=str(items[-1].id) if len(rows) > limit else None)

    async def roles(self) -> list[MemberRoleOut]:
        rows = (await self.db.scalars(select(AccountRole).order_by(AccountRole.id))).all()
        return [MemberRoleOut(id=row.id, name=row.name) for row in rows]

    async def role(self, identifier: int):
        role = await self.db.get(AccountRole, identifier)
        if role is None:
            raise HTTPException(422, 'The selected role does not exist.')
        return role

    async def mutation_lock(self):
        # Serialize Members policy changes so concurrent requests cannot remove
        # the last administrator after both read the same pre-change state.
        if self.db.get_bind().dialect.name == 'postgresql':
            await self.db.execute(text('SELECT pg_advisory_xact_lock(72749165)'))

    async def save(self, account: AdminAccount, action='member.update', metadata=None) -> MemberOut:
        try:
            await self.db.flush()
            from apps.backend.services.admin_audit import record_if_installed
            await record_if_installed(self.db,self.actor_id,action,'account',account.id,metadata)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, 'This email or username is already in use.') from None
        await self.db.refresh(account)
        role = await self.db.get(AccountRole, account.role_id) if account.role_id else None
        return (await self.enrich([member_out(account, role.name if role else None)]))[0]

    async def create(self, data: MemberCreate) -> MemberCreateOut:
        if data.full_name or data.library_scopes or data.send_setup_email:
            await self.require_workspace()
        if data.send_setup_email and not setup_email_ready():
            raise HTTPException(503, 'Setup email is not configured on this server.')
        await self.role(data.role_id)
        email = str(data.email).strip().lower()
        existing = await self.db.scalar(select(AdminAccount.id).where(or_(
            func.lower(AdminAccount.email) == email, AdminAccount.username == data.username)))
        if existing is not None:
            raise HTTPException(409, 'This email or username is already in use.')
        initial_secret = secrets.token_urlsafe(48) if data.send_setup_email else data.password
        account = AdminAccount(email=email, username=data.username or f'member_{uuid4().hex[:20]}',
            password_hash=await run_in_threadpool(hash_password, initial_secret), role_id=data.role_id,
            is_active=True, token_version=0, created_by=str(self.actor_id), updated_by=str(self.actor_id))
        self.db.add(account)
        if await self.workspace_available():
            try:
                await self.db.flush()
            except IntegrityError:
                await self.db.rollback()
                raise HTTPException(409, 'This email or username is already in use.') from None
            self.db.add(MemberWorkspace(account_id=account.id, full_name=data.full_name, setup_required=bool(data.send_setup_email)))
            await self.replace_grants(account.id, data.library_scopes)
        member = await self.save(account,'member.create',{'role_id':data.role_id,'setup_required':bool(data.send_setup_email)})
        email_status = 'not_requested'
        if data.send_setup_email:
            email_status = await deliver_setup_email(self.db, account, data.full_name)
        return MemberCreateOut(**member.model_dump(), setup_email_status=email_status)

    async def resend_setup_email(self, identifier: int, expected_updated_at: datetime | None) -> SetupEmailOut:
        await self.require_workspace()
        if not setup_email_ready():
            raise HTTPException(503, 'Setup email is not configured on this server.')
        await self.mutation_lock()
        account = await self.db.get(AdminAccount, identifier, with_for_update=True)
        if account is None:
            raise HTTPException(404, 'Account not found.')
        current_version = utc(account.updated_at) if account.updated_at is not None else None
        expected_version = utc(expected_updated_at) if expected_updated_at is not None else None
        if current_version != expected_version:
            raise HTTPException(409, 'This account changed. Reload before continuing.')
        now = datetime.now(timezone.utc)
        if not account.is_active or (account.locked_until and utc(account.locked_until) > now):
            raise HTTPException(409, 'Locked accounts cannot receive a setup email.')
        workspace = await self.db.get(MemberWorkspace, identifier)
        if workspace is None or not workspace.setup_required:
            raise HTTPException(409, 'This account has already completed password setup.')
        email_status = await deliver_setup_email(self.db, account, workspace.full_name)
        from apps.backend.services.admin_audit import record_if_installed
        await record_if_installed(self.db,self.actor_id,'member.setup_email','account',identifier,{'delivery_status':email_status})
        await self.db.commit()
        return SetupEmailOut(status=email_status)

    async def patch(self, identifier: int, data: MemberPatch) -> MemberOut:
        await self.mutation_lock()
        account = await self.db.get(AdminAccount, identifier, with_for_update=True)
        if account is None:
            raise HTTPException(404, 'Account not found.')
        current_version = utc(account.updated_at) if account.updated_at is not None else None
        expected_version = utc(data.expected_updated_at) if data.expected_updated_at is not None else None
        if current_version != expected_version:
            raise HTTPException(409, 'This account changed. Reload before saving.')
        changes = data.model_dump(exclude_unset=True, exclude={'expected_updated_at'})
        if 'full_name' in changes or 'library_scopes' in changes:
            await self.require_workspace()
        current_role = await self.db.get(AccountRole, account.role_id) if account.role_id else None
        target_role = await self.role(data.role_id) if data.role_id is not None else current_role
        role_changed = 'role_id' in changes and data.role_id != account.role_id
        deactivating = data.is_active is False
        if identifier == self.actor_id and (deactivating or role_changed):
            raise HTTPException(409, 'You cannot lock or change the role of your own signed-in account.')
        removing_admin = current_role and current_role.name.upper() == 'ADMIN' and account.is_active and (
            deactivating or (role_changed and (target_role is None or target_role.name.upper() != 'ADMIN')))
        if removing_admin:
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            count = await self.db.scalar(select(func.count()).select_from(AdminAccount).join(AccountRole).where(
                func.upper(AccountRole.name) == 'ADMIN', AdminAccount.is_active.is_(True),
                or_(AdminAccount.locked_until.is_(None), AdminAccount.locked_until <= now)))
            if (count or 0) <= 1:
                raise HTTPException(409, 'The last active administrator cannot be locked or demoted.')
        if 'email' in changes:
            changes['email'] = str(changes['email']).strip().lower()
        if 'email' in changes or 'username' in changes:
            duplicate = await self.db.scalar(select(AdminAccount.id).where(AdminAccount.id != identifier, or_(
                func.lower(AdminAccount.email) == changes.get('email', account.email).lower(),
                AdminAccount.username == changes.get('username', account.username))))
            if duplicate is not None:
                raise HTTPException(409, 'This email or username is already in use.')
        if 'full_name' in changes:
            workspace = await self.db.get(MemberWorkspace, identifier)
            if workspace is None:
                workspace = MemberWorkspace(account_id=identifier)
                self.db.add(workspace)
            workspace.full_name = changes.pop('full_name')
        grants_changed = 'library_scopes' in changes
        if grants_changed:
            changes.pop('library_scopes')
            await self.replace_grants(identifier, data.library_scopes)
        invalidate = grants_changed or role_changed or any(getattr(account, key) != value for key, value in changes.items() if key in {'email', 'is_active'})
        if data.is_active is True and account.locked_until is not None:
            account.locked_until = None
            invalidate = True
        for key, value in changes.items():
            setattr(account, key, value)
        if invalidate:
            account.token_version += 1
        account.updated_at = datetime.now(timezone.utc)
        account.updated_by = str(self.actor_id)
        return await self.save(account,metadata={'changed_fields':sorted(data.model_fields_set - {'expected_updated_at'}), 'sessions_invalidated':invalidate})
