"""Read existing Heritage R2 models without copying, deleting or exposing credentials."""
from pathlib import PurePosixPath
from urllib.parse import quote
from fastapi import HTTPException
from apps.backend.services.admin_assets import heritage_public_base
from apps.backend.services.asset_validation import inspect_asset


def studio_key(value: str, *, folder=False) -> str:
    path = value[:-1] if folder and value.endswith('/') else value
    if (len(value.encode()) > 1024 or value.startswith('/') or '\\' in value
            or any(ord(char) < 32 or ord(char) == 127 for char in value)
            or any(part in {'', '.', '..'} for part in path.split('/'))
            or (folder and value and not value.endswith('/'))):
        if folder and value == '':
            return value
        raise HTTPException(422, 'Use a relative Heritage R2 key without traversal segments.')
    return value


class StudioAssetStore:
    def __init__(self, storage):
        self.storage = storage

    def list(self, prefix='', cursor=None):
        studio_key(prefix, folder=True)
        if cursor and len(cursor) > 4096:
            raise HTTPException(422, 'Invalid storage cursor.')
        page = self.storage.call('list_objects_v2', Prefix=prefix, Delimiter='/', MaxKeys=100,
            **({'ContinuationToken': cursor} if cursor else {}))
        return dict(bucket=self.storage.bucket, prefix=prefix,
            folders=[dict(name=item['Prefix'][len(prefix):].rstrip('/'), prefix=item['Prefix']) for item in page.get('CommonPrefixes', [])],
            files=[dict(key=item['Key'], name=PurePosixPath(item['Key']).name, size_bytes=item['Size'])
                for item in page.get('Contents', []) if item['Key'].lower().endswith('.glb')],
            next_cursor=page.get('NextContinuationToken'))

    def verify_model(self, key):
        studio_key(key)
        if not key.lower().endswith('.glb'):
            raise HTTPException(422, 'Choose a GLB model or GLB camera path.')
        head = self.storage.call('head_object', Key=key)
        size, etag = head.get('ContentLength', 0), head.get('ETag')
        if not 12 <= size <= 512 * 1024**2 or not etag:
            raise HTTPException(422, 'Choose a complete GLB up to 512 MiB.')
        stream = self.storage.call('get_object', Key=key, IfMatch=etag, Range='bytes=0-11')['Body']
        try:
            sample = stream.read(13)
        finally:
            stream.close()
        if len(sample) != 12:
            raise HTTPException(409, 'The model changed during header verification.')
        try:
            inspect_asset(sample, PurePosixPath(key).name, size)
        except ValueError:
            raise HTTPException(422, 'The R2 object is not a complete GLB 2 model.') from None
        return dict(file_url=heritage_public_base() + '/' + quote(key, safe='/'), size_bytes=size, etag=etag)

    def inspect(self, key):
        import json
        import struct
        from apps.backend.services.studio_glb import inspect_document
        verified = self.verify_model(key)
        def read(start, end):
            stream = self.storage.call('get_object', Key=key, IfMatch=verified['etag'], Range=f'bytes={start}-{end}')['Body']
            try:
                sample = stream.read(end - start + 2)
            finally:
                stream.close()
            if len(sample) != end - start + 1:
                raise HTTPException(409, 'The asset changed during metadata inspection.')
            return sample
        if verified['size_bytes'] < 20:
            raise HTTPException(422, 'The GLB has no JSON metadata chunk.')
        length, kind = struct.unpack('<II', read(12, 19))
        if kind != 0x4E4F534A or not 0 < length <= min(4 * 1024**2, verified['size_bytes'] - 20):
            raise HTTPException(422, 'GLB inspection requires a JSON chunk up to 4 MiB.')
        try:
            metadata = inspect_document(json.loads(read(20, 19 + length)))
        except (ValueError, TypeError, AttributeError, KeyError, IndexError, RecursionError):
            raise HTTPException(422, 'The GLB contains invalid scene or animation metadata.') from None
        return dict(key=key, size_bytes=verified['size_bytes'], etag=verified['etag'], **metadata)
