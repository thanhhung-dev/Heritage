from sqlalchemy import func,select
from apps.backend.models.knowledge import KnowledgeDocument
from apps.backend.models.admin_review import DocumentReview
from apps.backend.models.rag_pipeline import RagPipeline,ReindexJob
from apps.backend.models.heritage import Heritage
from apps.backend.services.admin_audit import list_events
from apps.backend.services.admin_common import require_tables


async def dashboard(db):
    await require_tables(db,'knowledge_document','admin_document_review','rag_pipeline','rag_reindex_job','heritage','admin_audit_event')
    async def count(model, condition=None):
        query=select(func.count()).select_from(model)
        return int(await db.scalar(query.where(condition) if condition is not None else query) or 0)
    states=dict((await db.execute(select(KnowledgeDocument.status,func.count()).group_by(KnowledgeDocument.status))).all())
    regions=(await db.execute(select(KnowledgeDocument.region,func.count()).group_by(KnowledgeDocument.region).order_by(KnowledgeDocument.region))).all()
    jobs=(await db.execute(select(ReindexJob.status,func.count()).group_by(ReindexJob.status))).all()
    pending=await db.scalar(select(func.count()).select_from(DocumentReview).join(KnowledgeDocument,
        (KnowledgeDocument.id==DocumentReview.document_id)&(KnowledgeDocument.revision==DocumentReview.document_revision)).where(DocumentReview.status=='pending'))
    audit=await list_events(db,limit=5)
    return dict(total_documents=sum(states.values()),storage_bytes=await db.scalar(select(func.coalesce(func.sum(KnowledgeDocument.size_bytes),0))),
        document_states=states,documents_by_region=[{'region':region or 'Unassigned','count':count} for region,count in regions],
        pending_review=int(pending or 0),ingestion_states=[None],recent_activity=audit.items,
        total_heritages=await count(Heritage),published_heritages=await count(Heritage,Heritage.publish_state=='published'),
        rag_pipelines_count=await count(RagPipeline)) | {'ingestion_states':{ {'PENDING':'queued','RUNNING':'running','COMPLETED':'succeeded','FAILED':'failed'}[status]:value for status,value in jobs}}
