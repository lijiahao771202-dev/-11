"""Compile curated, note-ID-based word maps into Anki. Preview by default."""
import argparse
from collections import defaultdict
from datetime import datetime
from html import escape, unescape
from itertools import groupby
import json
from pathlib import Path
import re
import sys
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import reading_anki as anki
from reading_anki_review import fetch_notes, require_notes

INDEX = ROOT / 'anki_blocks.json'
PREFIX = '词汇组块::'
ZONE = ZoneInfo('Asia/Shanghai')
SCHEDULE = ('cardId', 'note', 'ord', 'deckName', 'modelName', 'due', 'reps', 'lapses', 'queue', 'interval', 'type', 'factor', 'left', 'flags')


def store(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    tmp.replace(path)


def plain(value):
    return ' '.join(unescape(re.sub(r'<[^>]*>', ' ', value)).split())


def example(fields):
    if fields['Example']:
        return plain(fields['Example']), plain(fields['ExampleMeaning'])
    lines = re.split(r'<(?:br\s*/?|div\b[^>]*)>', fields['NaturalExample'], flags=re.I)
    lines = [plain(s) for s in lines if plain(s)]
    return (lines + ['', ''])[:2]


def tag(group):
    return PREFIX + group['topic'] + '::' + re.sub(r'\s+', '', group['title'])


def index_notes(notes):
    groups = json.loads(INDEX.read_text(encoding='utf8'))['groups']
    lookup = {n['noteId']: n for n in notes}
    links = defaultdict(list)
    ids, tags = set(), set()
    for g in groups:
        if (not re.fullmatch('[a-z0-9-]+', g['id']) or g['id'] in ids or tag(g) in tags or
                not g['anchor'].strip() or not g['topic'].strip() or not g['title'].strip() or
                any(c in tag(g) for c in ' \t\r\n*"') or not 2 <= len(g['nodes']) <= 12):
            raise ValueError(f"组块编号、名称、锚点或规模需要检查：{g['id']}")
        ids.add(g['id']); tags.add(tag(g))
        seen = set()
        for node in g['nodes']:
            key = node['noteId']
            if key in seen or key not in lookup or plain(lookup[key]['fields']['Word']) != node['term']:
                raise ValueError(f"笔记缺失、重复或词形已变：{key} {node['term']}，请核对原卡。")
            if not all(node[k].strip() for k in ('term', 'branch', 'gloss', 'relation')):
                raise ValueError(f'组块关系待补：{key}')
            seen.add(key)
            links[key].append((g, node))
    for key, entries in links.items():
        if sum(node.get('primary') is True for _, node in entries) != 1:
            raise ValueError(f'{key} 必须有且只有一个主组块')
        entries.sort(key=lambda item: item[1].get('primary') is not True)
    return groups, lookup, links


def tree(group, current, lookup):
    out = ['<div class="rv-tree">']
    for branch, members in groupby(group['nodes'], key=lambda n: n['branch']):
        out.append(f'<div class="rv-limb"><h3>{escape(branch)}</h3>')
        for node in members:
            key = node['noteId']
            fields = lookup[key]['fields']
            en, zh = example(fields)
            here = ' rv-here' if key == current else ''
            out.append(f'<details class="rv-twig{here}"><summary><span class="rv-node-en" lang="en">'
                       f'{escape(node["term"])}</span><span class="rv-node-zh">{escape(node["gloss"])}</span>'
                       f'</summary><div class="rv-detail">{escape(node["relation"])}')
            if en:
                out.append(f'<p lang="en">{escape(en)}</p>')
            if zh:
                out.append(f'<small>{escape(zh)}</small>')
            if fields['Source']:
                out.append(f'<small>{escape(plain(fields["Source"]))}</small>')
            out.append('</div></details>')
        out.append('</div>')
    out.append('</div>')
    return ''.join(out)


def render(key, entries, lookup):
    g, node = entries[0]
    parts = [tree(g, key, lookup)]
    related = []
    for other, _ in entries[1:]:
        related.append(escape(other['title']))
        parts.append('<details class="rv-other"><summary>' + escape(other['title']) + '</summary>'
                     '<p class="rv-anchor">' + escape(other['anchor']) + '</p>' + tree(other, key, lookup) + '</details>')
    return {'PrimaryBlock': escape(g['title']), 'RelatedBlocks': ' · '.join(related), 'MapId': g['id'],
            'KnownAnchor': escape(g['anchor']), 'RelationNote': escape(node['relation']), 'MapPreview': ''.join(parts)}


def group_changes(notes):
    groups, lookup, links = index_notes(notes)
    edits = {}
    for key, entries in links.items():
        note = lookup[key]
        expected = render(key, entries, lookup)
        fields = {k:v for k,v in expected.items() if note['fields'].get(k, '') != v}
        tags = {tag(g) for g,_ in entries}
        old = {t for t in note['tags'] if t.startswith(PREFIX)}
        if fields or tags != old:
            edits[key] = {'fields': fields, 'add': sorted(tags-old), 'remove': sorted(old-tags)}
    return groups, lookup, links, edits


def model():
    return {k: anki.invoke(k, modelName=anki.MODEL) for k in ('modelTemplates','modelStyling','modelFieldNames')}


def check_model(saved, *, migrated=False):
    templates = saved['modelTemplates']
    front = templates[anki.CARD_NAME]['Front']
    back = templates[anki.CARD_NAME]['Back']
    css = saved['modelStyling']['css'].strip()
    valid = back == anki.BACK and css == anki.CSS.strip() and set(anki.FIELDS) <= set(saved['modelFieldNames'])
    if not migrated:
        valid |= back == anki.V3_BACK and css in (anki.V3_CSS.strip(), anki.CSS.strip())
    if len(templates) != 1 or not valid or front != anki.FRONT:
        raise ValueError('实际笔记模板与项目版本不一致，已保留原样，请先核对自定义内容。')


def cards(notes):
    ids = [c for n in notes for c in n['cards']]
    result = {}
    for offset in range(0, len(ids), 12):
        for item in anki.invoke('cardsInfo', cards=ids[offset:offset+12]):
            result[item['cardId']] = item
    if set(result) != set(ids):
        raise ValueError('未能完整读回卡片')
    return result


def kept(note):
    return (note['cards'], {k:v for k,v in note['fields'].items() if k not in anki.BLOCK_FIELDS},
            {t for t in note['tags'] if not t.startswith(PREFIX)})


def apply_changes(folder, lookup, edits, snapshot):
    before = cards(lookup.values())
    store(folder/'backup.json', {'model':snapshot, 'notes':list(lookup.values()),
          'schedule': [{k:c[k] for k in SCHEDULE} for c in before.values()]})
    if model() != snapshot:
        raise ValueError('模板已变动，请重新预览。')
    anki.ensure_model()
    check_model(model(), migrated=True)
    for key, change in edits.items():
        old = lookup[key]
        live = require_notes([key])[0]
        if (kept(old) != kept(live) or set(old['tags']) != set(live['tags']) or
                any(old['fields'].get(k, '') != live['fields'].get(k, '') for k in anki.BLOCK_FIELDS)):
            raise ValueError(f'{key} 在预览后发生变化，已暂停。')
        if change['fields']:
            anki.invoke('updateNoteFields', note={'id':key, 'fields':change['fields']})
        for action, part in [('addTags','add'), ('removeTags','remove')]:
            if change[part]:
                anki.invoke(action, notes=[key], tags=' '.join(change[part]))
        readback = require_notes([key])[0]
        if (kept(old) != kept(readback) or readback['fields'] != {**live['fields'], **change['fields']} or
                set(readback['tags']) != (set(live['tags']) | set(change['add'])) - set(change['remove'])):
            raise ValueError(f'{key} 写入后原卡内容或组块不符，请检查。')
        with (folder/'verified-ids.txt').open('a') as log:
            print(key,file=log)
    return before


def verify(notes, before, groups, links, folder):
    check_model(model(), migrated=True)
    after = cards(notes)
    by_id = {n['noteId']:n for n in notes}
    for c in after.values():
        key = c['note']
        if before and any(c[k] != before[c['cardId']][k] for k in SCHEDULE):
            raise ValueError(f'{key} 复习状态有变化，请核对。')
        f = by_id[key]['fields']
        question, answer = [c[k].split('</style>')[-1] for k in ('question','answer')]
        if ('rv-block' in question or 'class="rv-block"' not in answer or f['PrimaryBlock'] not in answer or
                f['RelationNote'] not in answer or f['MapPreview'] not in answer or
                answer.count('rv-twig rv-here') != len(links[key])):
            raise ValueError(f'{key} 卡片渲染与组块数据不符')
    for g in groups:
        actual = set(anki.invoke('findNotes', query=f'deck:"{anki.DECK}" tag:"{tag(g)}"'))
        if actual != {node['noteId'] for node in g['nodes']}:
            raise ValueError(f"标签检索与预期不符：{tag(g)}")
    store(folder/'report.json', {'notes':len(notes),'cards':len(after),'groups':len(groups),
          'crossLinked':sum(len(items)>1 for items in links.values()),'scheduleCompared':bool(before),
          'checked':datetime.now(ZONE).isoformat(timespec='seconds'),
          'tags':{tag(g):len(g['nodes']) for g in groups}, 'verifiedCardIds':sorted(after)})


def refresh_tracking(notes):
    # Only extend a pre-existing, clean content review. Never mark new or edited content as reviewed.
    from scripts.anki_organize_scan import STATE_PATH, fingerprint
    if not STATE_PATH.exists():
        return
    state = json.loads(STATE_PATH.read_text())
    changed = False
    for n in notes:
        old = state['notes'].get(str(n['noteId']))
        if not old or old.get('status') != 'complete' or old.get('fingerprint') != fingerprint(old['fields']):
            continue
        base = lambda f: {k:v for k,v in f.items() if k not in anki.BLOCK_FIELDS}
        if base(old['fields']) == base(n['fields']) and old['fields'] != n['fields']:
            old.update(fields=n['fields'], fingerprint=fingerprint(n['fields']),
                       blockVerifiedAt=datetime.now(ZONE).isoformat(timespec='seconds'))
            changed = True
    if changed:
        store(STATE_PATH, state)


def main():
    from scripts.anki_organize_scan import fingerprint
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--apply', type=Path, metavar='PREVIEW', help='Apply exactly the reviewed preview JSON')
    mode.add_argument('--verify', action='store_true', help='Verify Anki-rendered cards and tags without writing to Anki')
    args = parser.parse_args()
    snapshot = model()
    check_model(snapshot)
    ids = anki.invoke('findNotes',query=f'deck:"{anki.DECK}" note:"{anki.MODEL}"')
    notes = fetch_notes(sorted(ids))
    groups, lookup, links, edits = group_changes(notes)
    pending = [{'noteId':key,'term':plain(n['fields']['Word'])} for key,n in lookup.items() if key not in links]
    preview = {'index':fingerprint(json.loads(INDEX.read_text())), 'model':fingerprint(snapshot),
               'target':fingerprint([anki.BACK,anki.CSS,anki.FIELDS]),'pending':pending,
               'edits':[{**change, 'noteId':k, 'before':fingerprint(lookup[k]), 'term':plain(lookup[k]['fields']['Word'])}
                        for k,change in edits.items()]}
    print(f'原卡 {len(notes)}，组块 {len(groups)}，已编排 {len(links)}，需同步 {len(edits)}，待编排 {len(pending)}',flush=True)
    folder = ROOT/'output'/'anki-blocks'/datetime.now(ZONE).strftime('%Y%m%d-%H%M%S-%f')
    if not args.apply and not args.verify:
        store(folder/'preview.json',preview)
        print(folder/'preview.json')
        return
    if pending and args.verify:
        raise ValueError('还有未编排的原卡，请核对预览的 pending 清单。')
    if any(lookup[item['noteId']]['fields'].get('PrimaryBlock') for item in pending):
        raise ValueError('已有归属的笔记从索引消失，请恢复或重新分组。')
    before = None
    if args.apply:
        if json.loads(args.apply.read_text()) != preview:
            raise ValueError('预览已过期，请重新读取差异。')
        before = apply_changes(folder, lookup, edits, snapshot)
        notes = require_notes(list(lookup))
        if any(kept(lookup[n['noteId']]) != kept(n) for n in notes):
            raise ValueError('原字段、卡号或原标签有变化，请核查。')
        groups, lookup, links, edits = group_changes(notes)
    if edits:
        raise ValueError(f'还有未写入的组块变化：{len(edits)}')
    linked_notes = [n for n in notes if n['noteId'] in links]
    verify(linked_notes, before, groups, links, folder)
    if args.apply:
        refresh_tracking(linked_notes)
    if pending:
        print('还有未编排的新卡，需另行处理：', len(pending))
    print('已核对原卡正反面和标签',folder/'report.json')


if __name__ == '__main__':
    main()
