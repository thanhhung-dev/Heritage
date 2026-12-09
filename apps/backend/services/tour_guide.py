"""Server-owned tour identity and editorial story branches (not historical evidence)."""
from dataclasses import dataclass

from sqlalchemy import select

from apps.backend.api.public.chat.schemas import GuideStory, NavigationScene, TourReplyContext
from apps.backend.data.models.heritage import Heritage
from apps.backend.data.models.scene import Scene
from apps.backend.data.models.interactive import Interactive
from apps.backend.data.models.interactive_highlight import InteractiveHighlight
from apps.backend.data.models.interactive_highlight_passage import InteractiveHighlightPassage
from apps.backend.services.tour_scope import resolve_area

GUIDE_STORIES: dict[tuple[str, str, str | None], tuple[GuideStory, ...]] = {}



@dataclass
class TourFocus:
    """A display label for the selected point, never historical evidence."""

    title: str

    def questions(self) -> list[str]:
        return [
            f"{self.title} có đặc điểm gì đáng chú ý?",
            f"{self.title} gắn với những nhân vật hoặc sự kiện nào?",
            f"Tư liệu nào giải thích ý nghĩa của {self.title}?",
        ]


def guide_stories(area_id: str, scene_title: str, highlight_title: str | None = None) -> list[GuideStory]:
    return list(GUIDE_STORIES.get((area_id, scene_title, highlight_title), ()))[:3]


async def navigation_scenes(heritage_id: int, db) -> list[NavigationScene]:
    rows = (await db.execute(
        select(Scene.id, Scene.sequence, Scene.title, Scene.description)
        .join(Heritage, Heritage.id == Scene.heritage_id)
        .where(Scene.heritage_id == heritage_id, Heritage.publish_state == "published")
        .order_by(Scene.sequence).limit(40)
    )).all()
    scenes = {row.id: NavigationScene(
        scene_id=row.id, scene_key=f"s{row.sequence + 1}", scene_title=row.title[:200],
        description=(row.description or "")[:300],
    ) for row in rows}
    if scenes:
        points = (await db.execute(
            select(Interactive.scene_id, InteractiveHighlight.popup_title, InteractiveHighlight.popup_text)
            .join(InteractiveHighlight, InteractiveHighlight.interactive_id == Interactive.id)
            .where(Interactive.scene_id.in_(scenes))
            .order_by(Interactive.scene_id, InteractiveHighlight.id)
        )).all()
        for scene_id, title, description in points:
            if not (title or description):
                continue
            if len(scenes[scene_id].highlights) < 4:
                label = f"{title}: {description}" if title and description else (title or description or "")
                scenes[scene_id].highlights.append(label[:200])
    return list(scenes.values())


async def resolve_tour_context(request, db) -> TourReplyContext:
    context = request.tour_context
    row = (await db.execute(
        select(Scene.id, Scene.sequence, Scene.title, Heritage.slug)
        .join(Heritage, Heritage.id == Scene.heritage_id)
        .where(Scene.id == context.scene_id, Heritage.id == request.heritage_id,
               Heritage.publish_state == "published")
    )).first()
    if row is None or resolve_area(row.slug).id != request.active_area_id:
        raise ValueError("Cảnh không thuộc di sản và khu vực đang tham quan.")
    title = None
    passage_links = {}
    if context.mode != "scene":
        if context.highlight_id is not None:
            query = select(
                Interactive.mode, InteractiveHighlight.popup_title, InteractiveHighlight.popup_text,
            ).join(
                InteractiveHighlight, InteractiveHighlight.interactive_id == Interactive.id,
            ).where(
                Interactive.scene_id == row.id,
                InteractiveHighlight.id == context.highlight_id,
            )
            points = (await db.execute(query)).all()
        else:
            query = select(Interactive.mode).where(Interactive.scene_id == row.id)
            points = [(mode, None, None) for (mode,) in (await db.execute(query)).all()]
        matching = [point for point in points if (
            "walk" if point[0] == "free_explore" else "free" if point[0] == "free" else "standard"
        ) == context.mode]
        if not matching:
            raise ValueError("Chế độ hoặc điểm được chọn không thuộc cảnh đang tham quan.")
        if context.highlight_id is not None:
            title = matching[0][1]
            description = (matching[0][2] or "").strip()[:1000] or None
            links = (await db.execute(select(
                InteractiveHighlightPassage.passage_id, InteractiveHighlightPassage.content_hash,
                InteractiveHighlightPassage.object_key, InteractiveHighlightPassage.bucket,
            ).where(InteractiveHighlightPassage.highlight_id == context.highlight_id))).all()
            passage_links = {passage_id: {"content_hash": content_hash,
                                           "object_key": object_key, "bucket": bucket}
                             for passage_id, content_hash, object_key, bucket in links}
        else:
            description = None
    else:
        description = None
    stories = guide_stories(request.active_area_id, row.title, title)
    if context.story_id is not None:
        story = next((story for story in stories if story.id == context.story_id), None)
        if story is None or request.message.strip() != story.question:
            raise ValueError("Câu chuyện chưa được duyệt cho yêu cầu và điểm đang tham quan.")
    catalog = []
    if request.scene_navigation and request.scene_navigation.action in {"suggest", "reply"}:
        catalog = await navigation_scenes(request.heritage_id, db)
    return TourReplyContext(
        scene_id=row.id, scene_key=f"s{row.sequence + 1}", scene_title=row.title[:200],
        mode=context.mode, highlight_id=context.highlight_id, highlight_description=description,
        highlight_title=title[:200] if title else None, passage_links=passage_links,
        story_id=context.story_id, navigation_scenes=catalog,
    )
