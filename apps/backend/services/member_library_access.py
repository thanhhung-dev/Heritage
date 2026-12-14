"""Apply saved folder grants to actual document queries on every request."""
from sqlalchemy import exists, func, select
from apps.backend.data.models.member_workspace import MemberLibraryGrant
from apps.backend.data.models.knowledge import KnowledgeDocument


def permitted_documents(account_id: int):
    # Substring comparison is literal: '_' and '%' in object names never become SQL wildcards.
    return exists(select(1).where(
        MemberLibraryGrant.account_id == account_id,
        MemberLibraryGrant.bucket == KnowledgeDocument.bucket,
        func.substr(KnowledgeDocument.object_key, 1, func.length(MemberLibraryGrant.prefix)) == MemberLibraryGrant.prefix,
    ))


def object_in_scope(bucket: str, key: str, grants) -> bool:
    if key.startswith('/') or '\\' in key or any(part in {'.', '..'} for part in key.split('/')):
        return False
    return any(grant.bucket == bucket and key.startswith(grant.prefix) for grant in grants)
