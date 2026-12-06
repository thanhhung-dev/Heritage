from pydantic import BaseModel
from apps.backend.schemas.admin_audit import AuditEventOut


class RegionCount(BaseModel):
    region: str
    count: int


class DashboardSummary(BaseModel):
    total_documents: int
    storage_bytes: int
    document_states: dict[str,int]
    documents_by_region: list[RegionCount]
    pending_review: int
    ingestion_states: dict[str,int]
    recent_activity: list[AuditEventOut]
    evaluation_available: bool = False
    ingestion_available: bool = True
    audit_available: bool = True
    total_heritages: int
    published_heritages: int
    rag_pipelines_count: int
