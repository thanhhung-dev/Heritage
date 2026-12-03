"""Bounded inspection of uploaded bytes before exposing an asset URL."""
from pathlib import PurePosixPath
import struct
import re
import xml.etree.ElementTree as ET
from fastapi import HTTPException


def validate_svg(data):
    text = data.decode('utf-8-sig')
    if '<!doctype' in text.lower() or '<!entity' in text.lower() or re.search(r'<\?(?!xml\s)', text, re.I):
        raise ValueError('SVG document declarations are not supported.')
    root = ET.fromstring(text)
    allowed = {'svg', 'g', 'path', 'rect', 'circle', 'line', 'polyline', 'polygon', 'ellipse',
        'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'symbol', 'use', 'title', 'desc'}
    if root.tag.rsplit('}', 1)[-1] != 'svg':
        raise ValueError('Expected an SVG root element.')
    for node in root.iter():
        if node.tag.rsplit('}', 1)[-1] not in allowed:
            raise ValueError('Only static SVG shapes are supported.')
        for name, value in node.attrib.items():
            name = name.rsplit('}', 1)[-1].lower()
            if name.startswith('on') or name == 'style' or (name in {'href', 'src'} and not value.startswith('#')):
                raise ValueError('Active SVG content is not allowed.')
            if '\\' in value or '/*' in value:
                raise ValueError('Escaped SVG styling is not allowed.')
            if re.search(r'url\s*\(', value, re.I) and not re.fullmatch(r'''url\(\s*['"]?\#[\w.:-]+['"]?\s*\)''', value, re.I):
                raise ValueError('External SVG references are not allowed.')


def validate_hdr(data):
    header=data.decode('ascii',errors='ignore')
    match=re.search(r'(?:^|\n)-Y (\d+) \+X (\d+)\r?\n',header)
    if not header.startswith(('#?RADIANCE','#?RGBE')) or 'FORMAT=32-bit_rle_rgbe' not in header or not match:
        raise ValueError('Expected a Radiance HDR environment.')
    height,width=map(int,match.groups())
    if not (1 <= width <= 4096 and 1 <= height <= 2048):
        raise ValueError('HDR environment resolution exceeds 4096 by 2048.')


def inspect_asset(data, filename, size):
    extension = PurePosixPath(filename).suffix.lower()
    valid = {
        '.png': lambda: data.startswith(b'\x89PNG\r\n\x1a\n'),
        '.jpg': lambda: data.startswith(b'\xff\xd8\xff'), '.jpeg': lambda: data.startswith(b'\xff\xd8\xff'),
        '.webp': lambda: data.startswith(b'RIFF') and data[8:12] == b'WEBP',
        '.wav': lambda: data.startswith(b'RIFF') and data[8:12] == b'WAVE',
        '.ogg': lambda: data.startswith(b'OggS'),
        '.mp3': lambda: data.startswith(b'ID3') or (len(data)>1 and data[0] == 255 and data[1] & 224 == 224),
        '.mp4': lambda: data[4:8] == b'ftyp', '.m4a': lambda: data[4:8] == b'ftyp',
        '.webm': lambda: data.startswith(b'\x1aE\xdf\xa3'),
        '.glb': lambda: len(data)>=12 and data[:4] == b'glTF' and struct.unpack('<II', data[4:12]) == (2, size),
        '.sog': lambda: data.startswith(b'PK\x03\x04'), '.splat': lambda: size >= 32 and size % 32 == 0,
        '.vtt': lambda: data.decode('utf-8-sig').startswith('WEBVTT'),
    }
    if extension == '.hdr':
        validate_hdr(data)
    elif extension == '.svg':
        validate_svg(data)
    elif extension not in valid or not valid[extension]():
        raise ValueError('Uploaded bytes do not match the selected file format.')


def verify_asset(storage, ticket):
    head = storage.call('head_object', Key=ticket.staging_key)
    if head.get('ContentLength') != ticket.size_bytes or head.get('ContentType', '').split(';')[0] != ticket.content_type:
        raise HTTPException(409, 'Uploaded file size or content type changed.')
    etag = head.get('ETag')
    if not isinstance(etag, str) or not etag:
        raise HTTPException(409, 'R2 did not provide an asset version.')
    extension = PurePosixPath(ticket.filename).suffix.lower()
    limit = ticket.size_bytes if extension in {'.svg', '.vtt'} else min(ticket.size_bytes, 16384 if extension == '.hdr' else 512)
    response = storage.call('get_object', Key=ticket.staging_key, IfMatch=etag, Range=f'bytes=0-{limit-1}')
    stream = response['Body']
    try:
        data = stream.read(limit+1)
    finally:
        stream.close()
    if len(data) != limit:
        raise HTTPException(409, 'Uploaded asset changed during verification.')
    try:
        inspect_asset(data, ticket.filename, ticket.size_bytes)
    except (ValueError, UnicodeError, ET.ParseError):
        raise HTTPException(422, 'Uploaded file is invalid or contains unsupported active content.') from None
    return etag
