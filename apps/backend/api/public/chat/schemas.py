"""Grounded chat request and response contracts."""
import json
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator

from apps.backend.services.tour_scope import resolve_area


class ContextMessage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


StoryId = Annotated[str, Field(min_length=1, max_length=80)]


class GuideStory(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: StoryId
    label: str = Field(min_length=1, max_length=40)
    question: str = Field(min_length=1, max_length=500)
    source_ids: list[StoryId] = Field(min_length=1, max_length=8)


class TourContext(BaseModel):
    """UI progress is a bounded hint, never evidence or an authorization token."""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    scene_id: int = Field(gt=0)
    mode: Literal["scene", "standard", "free", "walk"] = "scene"
    highlight_id: int | None = Field(default=None, gt=0)
    story_id: StoryId | None = None
    completed_story_ids: list[StoryId] = Field(default_factory=list, max_length=32)
    narration: Literal["unavailable", "not_started", "partial", "completed", "skipped"] = "not_started"

    @model_validator(mode="after")
    def selected_point_requires_explore(self):
        if self.highlight_id is not None and self.mode == "scene":
            raise ValueError("Điểm được chọn chỉ hợp lệ trong chế độ khám phá.")
        return self


class SceneNavigationRequest(BaseModel):
    """Explicit UI intent; question is user input, never historical evidence."""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal["suggest", "reply", "answer_here", "arrived"] = "suggest"
    question: str | None = Field(default=None, min_length=1, max_length=8000)
    target_scene_id: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def continuation_has_question(self):
        if self.action != "suggest" and self.question is None:
            raise ValueError("Tiếp tục giải thích cần câu hỏi đang chờ.")
        if (self.action == "arrived") != (self.target_scene_id is not None):
            raise ValueError("Chỉ xác nhận đến cảnh mới cần target_scene_id.")
        return self


class SceneDestination(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    scene_id: int = Field(gt=0)
    scene_key: str = Field(pattern=r"^s(0|[1-9][0-9]*)$", max_length=80)
    scene_title: str = Field(min_length=1, max_length=200)
    reason: str = Field(min_length=1, max_length=200)


class SceneNavigationOffer(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=8000)
    destinations: list[SceneDestination] = Field(min_length=1, max_length=3)


class NavigationScene(BaseModel):
    """Server-owned catalog used for routing, not for answering history questions."""
    scene_id: int
    scene_key: str
    scene_title: str
    description: str = ""
    highlights: list[str] = Field(default_factory=list)


class TourReplyContext(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    scene_id: int = Field(gt=0)
    scene_key: str = Field(min_length=1, max_length=80)
    scene_title: str = Field(min_length=1, max_length=200)
    mode: Literal["scene", "standard", "free", "walk"]
    highlight_id: int | None = Field(default=None, gt=0)
    highlight_title: str | None = Field(default=None, max_length=200)
    highlight_description: str | None = Field(default=None, max_length=1000, exclude=True)
    passage_links: dict[str, dict[str, str]] = Field(default_factory=dict, exclude=True)
    story_id: StoryId | None = None
    navigation_scenes: list[NavigationScene] = Field(default_factory=list, exclude=True)


class ChatRequest(BaseModel):
    message: str = Field(max_length=8000)
    use_rag: bool = True
    session_id: str | None = None
    active_area_id: str | None = Field(default=None, min_length=1, max_length=80, description=(
        "Khóa hướng dẫn viên theo khu vực đã đăng ký. "
        "Bắt buộc khi gửi ngữ cảnh tour; alias được chuẩn hóa, không fallback sang dữ liệu toàn cục."
    ))
    heritage_id: int | None = Field(default=None, gt=0)
    heritage_context: str | dict[str, JsonValue] | None = None
    scene_context: str | dict[str, JsonValue] | None = None
    tour_context: TourContext | None = None
    scene_navigation: SceneNavigationRequest | None = Field(default=None, description=(
        "Opt-in scene invitations: suggest for a new question, reply with the pending question, "
        "answer_here to decline moving, arrived only after the selected scene is ready."
    ))
    conversation_context: list[ContextMessage] = Field(default_factory=list, max_length=6)
    recent_suggestions: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        default_factory=list, max_length=6,
        description="Gợi ý gần đây đã hiển thị; chỉ dùng tránh lặp, không phải bằng chứng lịch sử.",
    )

    @field_validator("active_area_id")
    @classmethod
    def canonical_area(cls, value):
        return resolve_area(value).id if value is not None else None

    @field_validator("heritage_context", "scene_context")
    @classmethod
    def bounded_context(cls, value):
        if value is not None and len(json.dumps(value, ensure_ascii=False)) > 2000:
            raise ValueError("Bối cảnh không được vượt quá 2000 ký tự.")
        return value

    @model_validator(mode="after")
    def validate_scope(self):
        if self.scene_navigation is not None:
            if self.tour_context is None:
                raise ValueError("Gợi ý chuyển cảnh cần ngữ cảnh tour.")
            if (self.scene_navigation.action == "arrived"
                    and self.scene_navigation.target_scene_id != self.tour_context.scene_id):
                raise ValueError("Chưa ở đúng cảnh đích để tiếp tục giải thích.")
        if self.tour_context is not None and (not self.active_area_id or self.heritage_id is None):
            raise ValueError("Ngữ cảnh tham quan cần active_area_id và heritage_id.")
        if sum(len(message.content) for message in self.conversation_context) > 6000:
            raise ValueError("Ngữ cảnh hội thoại không được vượt quá 6000 ký tự.")
        has_tour_context = any(value is not None for value in (
            self.heritage_id,
        )) or isinstance(self.heritage_context, dict) or isinstance(self.scene_context, dict)
        if has_tour_context and not self.active_area_id:
            raise ValueError("Chat trong tour phải có active_area_id.")
        if self.active_area_id and isinstance(self.heritage_context, dict) and self.heritage_context:
            slug = self.heritage_context.get("slug")
            if not isinstance(slug, str) or resolve_area(slug).id != self.active_area_id:
                raise ValueError("Khu vực không khớp với di sản đang tham quan.")
        return self


class ChatMessageCreate(ChatRequest):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    message: str = Field(min_length=1, max_length=8000)
    conversation_id: UUID | None = None


class TourChatMessageCreate(ChatMessageCreate):
    """Owned tour history always comes from the server, including first send."""
    active_area_id: str = Field(min_length=1, max_length=80)
    heritage_id: int = Field(gt=0)
    start_new: bool = False

    @model_validator(mode="before")
    @classmethod
    def no_client_history(cls, value):
        if isinstance(value, dict) and "conversation_context" in value:
            raise ValueError("Hội thoại tài khoản không nhận lịch sử từ client.")
        return value

    @model_validator(mode="after")
    def new_conversation_has_no_id(self):
        if self.start_new and self.conversation_id is not None:
            raise ValueError("Bắt đầu mới không được kèm ID hội thoại cũ.")
        return self


class ChatOutcome(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    active_area_id: str | None = None
    reply_context: TourReplyContext | None = None
    scene_navigation: SceneNavigationOffer | None = None
    follow_up_questions: list[str] = Field(default_factory=list, max_length=3, description=(
        "Trong tour: 0–2 câu hỏi theo ngữ cảnh, kiểm tra phạm vi và nguồn; có thể rỗng. "
        "Tách biệt suggestions dùng để disambiguation."
    ))
    corrected_from: str = ""
    corrected_to: str = ""
    needs_user_choice: bool = False
    clarification_question: str | None = None
    suggestions: list[dict] = Field(default_factory=list)
    entity_id: str | None = None
    intent: str | None = None
    resolution_status: str | None = None
    answer_type: str | None = Field(default=None, description=(
        "answered, conversation, insufficient_evidence, out_of_scope hoặc suggestion. "
        "Chỉ answered có sources; conversation gồm hội thoại và kiến thức model chưa kiểm chứng, không kèm nguồn."
    ))
    abstained: bool = False
    abstention_reason: Literal["insufficient_evidence", "out_of_scope", "service_unavailable"] | None = None

    @model_validator(mode="after")
    def normalize_outcome(self):
        if self.answer_type == "clarification":
            self.needs_user_choice = True
        if self.answer_type in {"insufficient_evidence", "out_of_scope"}:
            self.abstained = True
            self.abstention_reason = self.abstention_reason or self.answer_type
        if self.needs_user_choice and not self.clarification_question:
            self.clarification_question = getattr(self, "answer", None) or getattr(self, "content", None)
        return self

    def outcome_data(self) -> dict:
        return self.model_dump(include=set(ChatOutcome.model_fields))


class ChatResponse(ChatOutcome):
    answer: str
    sources: list[dict] = Field(default_factory=list, description=(
        "Nguồn đã dùng trong câu trả lời. Nguồn web bổ sung có source_type=web, "
        "verification_status=unreviewed; không phải passage KB đã thẩm định."
    ))


class ChatSuggestionsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    active_area_id: str
    suggestions: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        default_factory=list, max_length=3,
    )


class MessageCitationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    message_id: UUID
    source_title: str
    source_url: str | None = None
    relevance_score: float | None = Field(default=None, allow_inf_nan=False)


class PersistedChatResponse(ChatResponse):
    conversation_id: UUID
    message_id: UUID
    citations: list[MessageCitationResponse] = Field(default_factory=list)


class ChatMessageResponse(ChatOutcome):
    id: UUID
    conversation_id: UUID
    role: Literal["user", "assistant"]
    content: str
    created_at: datetime
    sources: list[dict] = Field(default_factory=list)
    citations: list[MessageCitationResponse] = Field(default_factory=list)


class ConversationResponse(BaseModel):
    scene_id: int | None = None
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    account_id: int | None
    title: str
    heritage_id: int | None = None
    active_area_id: str | None = None
    created_at: datetime
    updated_at: datetime


class ConversationDetailResponse(ConversationResponse):
    messages: list[ChatMessageResponse] = Field(default_factory=list)
    total_messages: int = 0
    has_more: bool = False
    before: UUID | None = None


class CurrentConversationResponse(BaseModel):
    conversation: ConversationResponse | None = None
