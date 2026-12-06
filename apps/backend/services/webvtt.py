"""Validate bounded WebVTT without inventing cue timings or text."""
import re

TIMESTAMP = re.compile(r'^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$')


def seconds(value):
    match = TIMESTAMP.fullmatch(value)
    if not match:
        raise ValueError('Use WebVTT timestamps HH:MM:SS.mmm or MM:SS.mmm.')
    hours, minutes, whole, fraction = match.groups()
    result = int(hours or 0)*3600 + int(minutes)*60 + int(whole) + int(fraction)/1000
    if result > 604800:
        raise ValueError('Cue timing exceeds seven days.')
    return result


def validate_vtt(content):
    if len(content.encode('utf-8')) > 2*1024**2 or '\x00' in content:
        raise ValueError('Caption content is invalid or exceeds 2 MiB.')
    normalized = content.lstrip('\ufeff').replace('\r\n', '\n').replace('\r', '\n')
    blocks = re.split(r'\n\s*\n', normalized.strip())
    if not blocks or not re.fullmatch(r'WEBVTT(?:[ \t].*)?', blocks[0].split('\n')[0]):
        raise ValueError('Caption content must start with WEBVTT.')
    previous = -1.0
    count = 0
    for block in blocks[1:]:
        lines = block.split('\n')
        if not block.strip() or lines[0].startswith('NOTE'):
            continue
        index = 0 if '-->' in lines[0] else 1
        if index >= len(lines):
            raise ValueError('A cue is missing its timing line.')
        match = re.fullmatch(r'(\S+)\s+-->\s+(\S+)(?:\s+.*)?', lines[index])
        if not match or not '\n'.join(lines[index+1:]).strip():
            raise ValueError('Each cue requires valid timing and text.')
        start, end = map(seconds, match.groups())
        if start >= end or start < previous:
            raise ValueError('Cue ends must follow starts, and cues must be ordered by start time.')
        previous = start
        count += 1
        if count > 10000:
            raise ValueError('Caption content exceeds 10,000 cues.')
    return normalized.rstrip() + '\n'
