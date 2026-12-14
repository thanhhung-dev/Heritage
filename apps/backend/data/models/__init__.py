"""ORM entities mapped 1:1 from schema.sql.

Import order matters — các model phụ thuộc theo thứ tự:
  admin → user → kg → heritage → scene/... → chat
"""
from apps.backend.data.db.base import Base, TimestampMixin, AsyncSessionLocal, engine, DATABASE_URL  # noqa: F401

from apps.backend.data.models.admin import AdminAccount  # noqa: F401
from apps.backend.data.models.revoked_token import RevokedToken  # noqa: F401
from apps.backend.data.models.rag_pipeline import RagPipeline, ReindexJob  # noqa: F401
from apps.backend.data.models.user import (  # noqa: F401
    UserProfile, UserConsent,
    BadgeDefinition, UserBadge,
    MilestoneLevelDefinition, MilestoneTaskDefinition, UserMilestoneTask,
)
from apps.backend.data.models.kg import (  # noqa: F401
    CorpusRelease, Document, Passage, Entity, EntityAlias, EntityEvidence,
    EntityAliasEvidence, Predicate, Relation, PlaceLocation,
)
from apps.backend.data.models.heritage import Heritage  # noqa: F401
from apps.backend.data.models.language import Language  # noqa: F401
from apps.backend.data.models.sky_preset import SkyPreset  # noqa: F401
from apps.backend.data.models.scene import Scene  # noqa: F401
from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset  # noqa: F401
from apps.backend.data.models.voice import Voice  # noqa: F401
from apps.backend.data.models.voice_clip import VoiceClip  # noqa: F401
from apps.backend.data.models.heritage_voice import HeritageVoice  # noqa: F401
from apps.backend.data.models.media_item import MediaItem  # noqa: F401
from apps.backend.data.models.interactive import Interactive  # noqa: F401
from apps.backend.data.models.interactive_highlight import InteractiveHighlight  # noqa: F401
from apps.backend.data.models.interactive_highlight_passage import InteractiveHighlightPassage  # noqa: F401
from apps.backend.data.models.scene_highlight import SceneHighlight  # noqa: F401
from apps.backend.data.models.chat import ChatSession, ChatMessage, ChatFeedback, Conversation, MessageCitation  # noqa: F401

__all__ = [
    # base
    "Base", "TimestampMixin", "AsyncSessionLocal", "engine", "DATABASE_URL",
    # admin / identity
    "AdminAccount", "RevokedToken", "RagPipeline", "ReindexJob",
    # profile & gamification
    "UserProfile", "UserConsent",
    "BadgeDefinition", "UserBadge",
    "MilestoneLevelDefinition", "MilestoneTaskDefinition", "UserMilestoneTask",
    # kg
    "CorpusRelease", "Document", "Passage", "Entity", "EntityAlias",
    "EntityEvidence", "EntityAliasEvidence", "Predicate", "Relation", "PlaceLocation",
    # heritage
    "Heritage", "Language",
    # scene graph
    "SkyPreset", "Scene", "ModelAsset", "SceneModelAsset",
    "Voice", "VoiceClip", "HeritageVoice",
    "MediaItem",
    "Interactive", "InteractiveHighlight", "InteractiveHighlightPassage", "SceneHighlight",
    # chat
    "ChatSession", "ChatMessage", "ChatFeedback", "Conversation", "MessageCitation",
]
