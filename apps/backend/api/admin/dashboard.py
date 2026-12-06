from fastapi import APIRouter,Depends,Response
from apps.backend.shared.security import get_auth_db,require_admin
from apps.backend.schemas.admin_dashboard import DashboardSummary
from apps.backend.services.admin_dashboard import dashboard

router=APIRouter(prefix='/api/admin',tags=['Admin dashboard'])

@router.get('/dashboard',response_model=DashboardSummary)
async def summary(response:Response,db=Depends(get_auth_db),actor=Depends(require_admin)):
    response.headers['Cache-Control']='private, no-store'
    return await dashboard(db)
