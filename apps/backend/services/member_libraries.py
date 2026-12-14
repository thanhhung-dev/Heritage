"""Resolve permitted libraries from actual R2 prefixes, never seeded UI regions."""
import hashlib
import os
from fastapi import HTTPException
from apps.backend.integrations.r2 import R2Storage


def canonical_prefix(value: str) -> str:
    if value == '':
        return value
    if (not value.endswith('/') or value.startswith('/') or len(value) > 1024
            or any(part in {'', '.', '..'} for part in value[:-1].split('/'))
            or any(c in value for c in '\\%?#') or any(ord(c) < 32 for c in value)):
        raise HTTPException(422, 'Invalid library folder path.')
    return value


def library_storage():
    bucket = os.environ.get('R2_KNOWLEDGE_BUCKET', '').strip()
    if not bucket:
        raise HTTPException(503, 'Configure R2_KNOWLEDGE_BUCKET for member libraries.')
    try:
        return R2Storage(bucket=bucket)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, 'Object storage is unavailable for member libraries.') from exc


def scope_key(bucket: str, prefix: str) -> str:
    return hashlib.sha256(f'{bucket}\0{prefix}'.encode()).hexdigest()


def library_catalog(prefix: str = '') -> list[dict]:
    storage = library_storage()
    root = canonical_prefix(os.environ.get('MEMBER_LIBRARY_ROOT_PREFIX', ''))
    prefix = canonical_prefix(prefix or root)
    if not prefix.startswith(root):
        raise HTTPException(422, 'Folder is outside the configured library.')
    entries: dict[str, dict] = {
        prefix: {'bucket': storage.bucket, 'prefix': prefix, 'label': prefix.rstrip('/') or storage.bucket}
    }
    cursor = None
    while True:
        args = {'Prefix': prefix, 'Delimiter': '/', 'MaxKeys': 1000}
        if cursor:
            args['ContinuationToken'] = cursor
        page = storage.call('list_objects_v2', **args)
        for row in page.get('CommonPrefixes', []):
            folder_prefix = row.get('Prefix', '')
            if folder_prefix and folder_prefix not in entries:
                entries[folder_prefix] = {
                    'bucket': storage.bucket,
                    'prefix': folder_prefix,
                    'label': folder_prefix.rstrip('/'),
                }
        cursor = page.get('NextContinuationToken')
        if not cursor:
            return sorted(entries.values(), key=lambda item: (item['prefix'] != prefix, item['prefix']))


def validate_library_scopes(scopes) -> list[dict]:
    if not scopes:
        return []
    storage = library_storage()
    root = canonical_prefix(os.environ.get('MEMBER_LIBRARY_ROOT_PREFIX', ''))
    result = {}
    for scope in scopes:
        prefix = canonical_prefix(scope.prefix)
        if scope.bucket != storage.bucket or not prefix.startswith(root):
            raise HTTPException(422, 'Library belongs to a different bucket or root.')
        if prefix and not storage.call('list_objects_v2', Prefix=prefix, MaxKeys=1).get('Contents'):
            raise HTTPException(422, 'The selected library folder no longer exists.')
        result[scope_key(storage.bucket, prefix)] = {
            'bucket': storage.bucket,
            'prefix': prefix,
            'label': prefix.rstrip('/') or storage.bucket,
        }
    return sorted(result.values(), key=lambda item: item['prefix'])
