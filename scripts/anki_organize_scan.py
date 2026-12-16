"""Read-only, content-based incremental Anki inventory. No content generation."""
import hashlib
import html
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import reading_anki as anki
from reading_anki_review import fetch_notes

STATE_PATH = ROOT / 'anki_organization_state.json'
VERSION = '2026-12-10.2'

def fingerprint(fields):
    payload = json.dumps(fields, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(payload.encode()).hexdigest()

def scan():
    state = json.loads(STATE_PATH.read_text()) if STATE_PATH.exists() else {'notes': {}}
    ids = anki.invoke('findNotes', query=f'deck:"{anki.DECK}" note:"{anki.MODEL}"')
    notes = fetch_notes(sorted(ids, reverse=True))
    from scripts.anki_blocks import group_changes
    try:
        _, _, linked, edits = group_changes(notes)
        block_queue = [{'noteId': n['noteId'], 'word': html.unescape(n['fields']['Word']),
                        'reason': 'check_group' if n['noteId'] not in linked else 'sync_map_or_tag'}
                       for n in notes if n['noteId'] not in linked or n['noteId'] in edits]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        block_queue = [{'reason': 'check_index', 'detail': str(exc)}]
    media_names = set(anki.invoke('getMediaFilesNames', pattern='reading-*'))
    todo = []
    unchanged = 0
    deferred = 0
    now = datetime.now(timezone.utc).isoformat()
    for note in notes:
        fields = note['fields']
        previous = state.get('notes', {}).get(str(note['noteId']))
        digest = fingerprint(fields)
        refs = re.findall(r'src=["\']([^"\']+)', fields.get('Image', ''))
        refs += re.findall(r'\[sound:([^\]]+)\]', fields.get('Audio', ''))
        missing_media = [name for name in refs if name.startswith('reading-') and name not in media_names]
        checks = (previous or {}).get('checks', {})
        exceptions = (previous or {}).get('exceptions', [])
        phonetic_exception = any(isinstance(item, dict) and item.get('field') == 'Phonetic' and item.get('reason') for item in exceptions)
        review_missing = []
        if not fields.get('Phonetic', '').strip() and not phonetic_exception:
            review_missing.append('Phonetic')
        if not checks.get('morphologyReviewed'):
            review_missing.append('构词核查')
        if previous and previous.get('fingerprint') == digest and previous.get('status') == 'complete' and not missing_media and not review_missing:
            unchanged += 1
            continue
        if previous and previous.get('fingerprint') == digest and previous.get('retryAfter', '') > now:
            deferred += 1
            continue
        changed = [key for key, value in fields.items() if not previous or previous.get('fields', {}).get(key) != value]
        missing = [key for key in ('Meaning', 'Image', 'ImageCaption', 'ImageSource', 'Audio') if not fields.get(key)]
        if '联系已知' not in html.unescape(fields.get('Meaning', '')):
            missing.append('联系已知')
        if not fields.get('Example') and not fields.get('NaturalExample'):
            missing.append('中英例句')
        if fields.get('Example') and not fields.get('ExampleMeaning'):
            missing.append('ExampleMeaning')
        missing.extend(review_missing)
        todo.append({'noteId': note['noteId'], 'word': html.unescape(fields['Word']),
                     'reason': 'new' if not previous else 'content_changed_or_incomplete',
                     'changedFields': changed, 'missing': missing, 'missingMedia': missing_media})
    return {'version': VERSION, 'total': len(notes), 'unchanged': unchanged, 'deferred': deferred,
            'pending': len(todo), 'items': todo, 'blockPending': len(block_queue), 'blockItems': block_queue}

if __name__ == '__main__':
    try:
        result = scan()
        queue_path = ROOT / 'output' / 'anki-organize' / 'pending.json'
        if result['pending'] or result['blockPending']:
            queue_path.parent.mkdir(parents=True, exist_ok=True)
            queue_path.write_text(json.dumps(result, ensure_ascii=False, indent=2))
            result = {**result, 'queuePath': str(queue_path), 'items': result['items'][:20], 'blockItems': result['blockItems'][:20]}
            result['itemsShown'] = len(result['items'])
        elif queue_path.exists():
            queue_path.write_text(json.dumps(result, ensure_ascii=False, indent=2))
        print(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    except Exception as error:
        print(json.dumps({'status': 'unavailable', 'error': str(error)}, ensure_ascii=False))
        sys.exit(1)
