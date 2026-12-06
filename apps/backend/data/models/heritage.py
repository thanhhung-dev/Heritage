from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, Float, Integer, BigInteger, Text, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.dialects.postgresql import JSONB

from apps.backend.data.db.base import Base

class Heritage(Base):
    __tablename__ = "heritage"
    __table_args__ = (
        CheckConstraint("experience_type IN ('story', 'metaverse')", name="ck_heritage_experience_type"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)

    slug: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    experience_type: Mapped[str] = mapped_column(
        Text, nullable=False, default="story", server_default="story",
    )

    tagline: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    region: Mapped[str | None] = mapped_column(Text, nullable=True)

    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)

    duration_seconds: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
    )

    launch_date: Mapped[date | None] = mapped_column(
        Date,
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )

    # DDL: TEXT NOT NULL DEFAULT 'draft'
    publish_state: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        server_default="draft",
    )

    publish_date: Mapped[date | None] = mapped_column(
        Date,
        nullable=True,
    )

    headline: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    map_zoom: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
    )

    hover_video_url: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    community_made: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )

    presented_by_logo_url: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    display_map: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
    )

    splash_image_url: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    card_image_url: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    ambient_audio_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    ambient_audio_alt_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    transition_sfx_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    exterior_model_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    interior_model_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    metaverse_model_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    metaverse_config: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)


    language1_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("language.id", ondelete="SET NULL"),
        nullable=True,
    )

    language2_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("language.id", ondelete="SET NULL"),
        nullable=True,
    )

    language1 = relationship(
        "Language",
        foreign_keys=[language1_id],
        primaryjoin="Heritage.language1_id == Language.id",
    )

    language2 = relationship(
        "Language",
        foreign_keys=[language2_id],
        primaryjoin="Heritage.language2_id == Language.id",
    )

    scenes: Mapped[list["Scene"]] = relationship(
        back_populates="heritage",
        order_by="Scene.sequence",
        cascade="all, delete-orphan",
    )

    voices: Mapped[list["Voice"]] = relationship(
        "Voice",
        secondary="heritage_voice",
        back_populates="heritages",
        order_by="HeritageVoice.sort_order",
    )
