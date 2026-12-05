"""Bounded GLB metadata inspection. Never decode geometry or execute asset content."""
import math
import re


def inspect_document(document):
    if not isinstance(document, dict) or document.get('asset', {}).get('version') != '2.0':
        raise ValueError('A glTF 2 document is required.')
    nodes = document.get('nodes', [])
    cameras = document.get('cameras', [])
    animations = document.get('animations', [])
    accessors = document.get('accessors', [])
    if not all(isinstance(items, list) for items in (nodes, cameras, animations, accessors)):
        raise ValueError('Invalid glTF metadata arrays.')
    def valid_index(index, items):
        return type(index) is int and 0 <= index < len(items)
    camera_nodes = {index for index, node in enumerate(nodes) if isinstance(node, dict) and (
        valid_index(node.get('camera'), cameras) or re.search('cam', str(node.get('name', '')), re.I))}
    # Animation on a parent moves its child camera too. Iteration tolerates cyclic input safely.
    ancestors = set(camera_nodes)
    parents = {}
    for index, node in enumerate(nodes):
        for child in node.get('children', []) if isinstance(node, dict) else []:
            if valid_index(child, nodes):
                parents.setdefault(child, set()).add(index)
    pending = list(ancestors)
    while pending:
        for parent in parents.get(pending.pop(), set()):
            if parent not in ancestors:
                ancestors.add(parent)
                pending.append(parent)
    clips = []
    for index, animation in enumerate(animations):
        if not isinstance(animation, dict):
            raise ValueError('Invalid animation metadata.')
        duration = 0
        moving = False
        samplers = animation.get('samplers', [])
        for channel in animation.get('channels', []):
            target = channel.get('target', {})
            if target.get('node') in ancestors and target.get('path') in {'translation', 'rotation', 'scale'}:
                moving = True
        for sampler in samplers:
            accessor_index = sampler.get('input')
            if valid_index(accessor_index, accessors):
                maximum = accessors[accessor_index].get('max', [])
                if len(maximum) == 1 and type(maximum[0]) in (int, float) and math.isfinite(maximum[0]):
                    duration = max(duration, maximum[0])
        clips.append(dict(name=str(animation.get('name') or f'animation_{index}'), duration_sec=duration or None, animated_camera=moving))
    # Match the existing viewer's named-camera-clip, then longest-clip preference.
    selected = next((clip for clip in clips if re.search(r'cam|path|fly|orbit|dolly', clip['name'], re.I)),
        max(clips, key=lambda clip: clip['duration_sec'] or 0, default=None))
    return dict(mesh_count=len(document.get('meshes', [])), camera_count=len(camera_nodes), animations=clips,
        camera_path_eligible=bool(selected and selected['animated_camera']),
        duration_sec=selected['duration_sec'] if selected else None,
        clip_name=selected['name'] if selected else None)
