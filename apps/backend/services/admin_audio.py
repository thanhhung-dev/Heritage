import hashlib
import json
import os
from uuid import uuid4
from datetime import datetime, timezone
from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from apps.backend.integrations.assets import asset_policy
from apps.backend.integrations.r2 import R2Storage
from apps.backend.data.models.heritage_voice import HeritageVoice
from apps.backend.data.models.scene import Scene
from apps.backend.data.models.voice import Voice
from apps.backend.data.models.voice_clip import VoiceClip
from apps.backend.schemas.admin_audio import SceneAudioOut, VoiceChoice, VoiceClipOut
from apps.backend.services.admin_assets import heritage_public_base
from apps.backend.services.admin_audit import record_event
from apps.backend.services.admin_common import require_tables
from apps.backend.services.admin_scene import SceneService

CLIP_FIELDS = ('id', 'scene_id', 'voice_id', 'audio_url', 'captions_url', 'bubble_text', 'sort_order')


def clip_signature(row):
    value = {field: getattr(row, field) for field in CLIP_FIELDS}
    value['captions_vtt'] = hashlib.sha256((getattr(row, 'captions_vtt', None) or '').encode()).hexdigest()
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()


class AudioService(SceneService):
    def __init__(self, db, actor_id, storage=None):
        super().__init__(db)
        self.actor_id, self.storage, self.owns_storage = actor_id, storage, storage is None

    def close(self):
        if self.storage is not None and self.owns_storage:
            self.storage.client.close()

    async def create_narrator(self, scene_id, data):
        await require_tables(self.db, 'admin_audit_event')
        scene = await self.locate(scene_id, lock=True)
        voice = Voice(name=data.name, title=data.title, created_at=datetime.now(timezone.utc))
        self.db.add(voice)
        await self.db.flush()
        self.db.add(HeritageVoice(heritage_id=scene.heritage_id, voice_id=voice.id,
            sort_order=len(await self.choices(scene.heritage_id))))
        await record_event(self.db, self.actor_id, 'narrator.create', 'voice', voice.id,
            metadata={'heritage_id': scene.heritage_id})
        await self.db.commit()
        return VoiceChoice(id=voice.id, name=voice.name, title=voice.title)

    async def locate(self, scene_id, lock=False):
        heritage_id = await self.db.scalar(select(Scene.heritage_id).where(Scene.id == scene_id))
        if heritage_id is None:
            raise HTTPException(404, 'Scene not found.')
        await self.heritage(heritage_id, lock=lock)
        return await self.scene(heritage_id, scene_id)

    async def rows(self, scene_id):
        return (await self.db.scalars(select(VoiceClip).where(VoiceClip.scene_id == scene_id).order_by(VoiceClip.sort_order, VoiceClip.id))).all()

    async def choices(self, heritage_id):
        return (await self.db.scalars(select(Voice).join(HeritageVoice, HeritageVoice.voice_id == Voice.id).where(
            HeritageVoice.heritage_id == heritage_id).order_by(HeritageVoice.sort_order, Voice.id))).all()

    async def out(self, row):
        voice = await self.db.get(Voice, row.voice_id)
        if voice is None:
            raise HTTPException(409, 'This clip references a missing narrator.')
        values = {field: getattr(row, field) for field in CLIP_FIELDS}
        values['audio_url'] = asset_policy().resolve(values['audio_url'])
        values['captions_url'] = asset_policy().resolve(values['captions_url'])
        return VoiceClipOut(**values, captions_vtt=getattr(row, 'captions_vtt', None),
            voice=VoiceChoice(id=voice.id, name=voice.name, title=voice.title), signature=clip_signature(row))

    async def state(self, scene_id):
        scene = await self.locate(scene_id)
        rows = await self.rows(scene_id)
        signature = hashlib.sha256(json.dumps([clip_signature(row) for row in rows]).encode()).hexdigest()
        return SceneAudioOut(scene_id=scene_id, signature=signature, tracks=[await self.out(row) for row in rows],
            voices=[VoiceChoice(id=row.id, name=row.name, title=row.title) for row in await self.choices(scene.heritage_id)])

    async def validate(self, scene, data):
        if data.voice_id not in {row.id for row in await self.choices(scene.heritage_id)}:
            raise HTTPException(422, 'The narrator must be assigned to this heritage.')
        for value in (data.audio_url, data.captions_url):
            if value and asset_policy().resolve(value) is None:
                raise HTTPException(422, 'Audio or caption host is outside the allowed asset hosts.')

    async def publish_captions(self, row, content):
        row.captions_vtt = content
        try:
            base = heritage_public_base()
        except HTTPException:
            return
        key = f'storage/admin-captions/{uuid4()}.vtt'
        url = base + '/' + key
        if asset_policy().resolve(url) is None:
            return
        try:
            if self.storage is None:
                bucket = os.environ.get('R2_HERITAGE_BUCKET') or os.environ.get('R2_BUCKET')
                if not bucket:
                    return
                self.storage = R2Storage(bucket=bucket)
            await run_in_threadpool(self.storage.call, 'put_object', Key=key,
                Body=content.encode('utf-8'), ContentType='text/vtt; charset=utf-8')
        except Exception:
            return
        row.captions_url = url

    async def apply(self, row, data):
        for field in ('voice_id', 'audio_url', 'captions_url', 'bubble_text', 'sort_order'):
            setattr(row, field, getattr(data, field))
        if data.vtt_content is not None:
            await self.publish_captions(row, data.vtt_content)

    async def save_clip(self, scene_id, data, clip_id=None):
        await require_tables(self.db, 'admin_audit_event')
        scene = await self.locate(scene_id, lock=True)
        await self.validate(scene, data)
        row = await self.db.get(VoiceClip, clip_id) if clip_id else VoiceClip(scene_id=scene_id)
        if row is None or row.scene_id != scene_id:
            raise HTTPException(404, 'Voice clip not found in this scene.')
        if clip_id and clip_signature(row) != data.expected_signature:
            raise HTTPException(409, 'This voice clip changed. Reload before saving.')
        await self.apply(row, data)
        if not clip_id:
            self.db.add(row)
        await self.db.flush()
        result = await self.out(row)
        await record_event(self.db, self.actor_id, 'audio.update' if clip_id else 'audio.create', 'voice_clip', row.id,
            metadata={'scene_id': scene_id, 'voice_id': row.voice_id})
        await self.db.commit()
        return result

    async def replace(self, scene_id, data, *, commit=True):
        await require_tables(self.db, 'admin_audit_event')
        scene = await self.locate(scene_id, lock=True)
        current = await self.state(scene_id)
        if current.signature != data.expected_signature:
            raise HTTPException(409, 'Scene audio changed. Reload before saving.')
        rows = {row.id: row for row in await self.rows(scene_id)}
        identifiers = [item.id for item in data.tracks if item.id is not None]
        if len(identifiers) != len(set(identifiers)) or not set(identifiers) <= set(rows):
            raise HTTPException(422, 'Each existing clip must belong to this scene and appear once.')
        for item in data.tracks:
            await self.validate(scene, item)
        for item in data.tracks:
            row = rows.get(item.id) if item.id else VoiceClip(scene_id=scene_id)
            await self.apply(row, item)
            if item.id is None:
                self.db.add(row)
        for identifier, row in rows.items():
            if identifier not in identifiers:
                await self.db.delete(row)
        await self.db.flush()
        result = await self.state(scene_id)
        await record_event(self.db, self.actor_id, 'audio.replace', 'scene', scene_id, metadata={'track_count': len(data.tracks)})
        if commit:
            await self.db.commit()
        return result
