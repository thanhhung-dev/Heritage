from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, Float, ForeignKey, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from apps.backend.data.db.base import Base


class SceneHighlight(Base):
    __tablename__ = "scene_highlight"
    __table_args__ = (
        CheckConstraint(
            "start_seconds >= 0 AND start_seconds < 'Infinity'",
            name="chk_scene_highlight_start_seconds",
        ),
        CheckConstraint(
            "end_seconds IS NULL OR (end_seconds > start_seconds AND end_seconds < 'Infinity')",
            name="chk_scene_highlight_end_seconds",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)

    scene_id: Mapped[int] = mapped_column(
        ForeignKey("scene.id", ondelete="CASCADE"),
        nullable=False,
    )

    model_url: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    position: Mapped[dict[str, Any] | list[Any]] = mapped_column(
        JSONB,
        nullable=False,
    )

    rotation: Mapped[dict[str, Any] | list[Any]] = mapped_column(
        JSONB,
        nullable=False,
    )

    scale: Mapped[dict[str, Any] | list[Any]] = mapped_column(
        JSONB,
        nullable=False,
    )

    animation_type: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    start_seconds: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.0, server_default="0",
    )
    end_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    scene: Mapped["Scene"] = relationship(
        "Scene",
        back_populates="scene_highlights",
    )
