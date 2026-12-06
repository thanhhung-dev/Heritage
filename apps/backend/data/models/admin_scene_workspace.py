from sqlalchemy import ForeignKey, Integer
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from apps.backend.data.db.base import Base


class AdminSceneWorkspace(Base):
    __tablename__ = 'admin_scene_workspace'
    scene_id: Mapped[int] = mapped_column(ForeignKey('scene.id', ondelete='CASCADE'), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    settings: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
