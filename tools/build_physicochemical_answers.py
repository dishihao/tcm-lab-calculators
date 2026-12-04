"""Build read-only Word underline layouts and conservative standard answers.

Only exact code/name/type/edition matches are eligible. Local provenance and
unresolved fields go to output/, while the browser receives text and answers.
"""
from __future__ import annotations
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import struct
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
ROOT = Path(__file__).resolve().parents[1]
STANDARD_LINE = re.compile(r'^\s*(?:[0-9０-９]+[.．、]\s*)?(?:标准规定|标准要求)[：:]')
STANDARD_CONTINUATION = re.compile(r'^\s*(?:[(（][0-9０-９lI]+[)）]|[①-⑳])')
RESULT_LINE = re.compile(r'^\s*(?:结果|结论|检验结论|判定)[：:]')
METHOD_HEADINGS = {'理化鉴别', '理化检查'}
REVIEWED_ANSWERS = ROOT / 'tools/physicochemical-reviewed-answers.json'


def standard_identity(filename):
    stem = Path(filename).stem
    if stem.startswith('~$'):
        return None
    match = re.match(r'^([Dd]?\d+)(.*?)(原料|成品)(?:检验(?:原始)?记(?:录)?|检验质量标准|质量标(?:准)?)', stem)
    if not match:
        return None
    code, product, kind = match.group(1, 2, 3)
    suffix = stem[match.end():]
    suffix = re.sub(r'[-\s]*副本|[.。\s]+', '', suffix)
    suffix = re.sub(r'(?<!\d)\d{1,2}$', '', suffix)
    suffix = unicodedata.normalize('NFKC', suffix)
    # Keep region and year; aliases only change synonymous wording.
    suffix = suffix.replace('上海炮规', '上海').replace('上炮', '上海').replace('浙炮', '浙江')
    suffix = suffix.replace('中国药典', '药典').replace('国家炮规', '国炮')
    suffix = re.sub(r'[()（）\s]', '', suffix)
    return code.upper(), product.strip(), kind, suffix


def split_runs(raw_runs):
    result = []
    for text, underline in raw_runs:
        for match in re.finditer(r'[_＿]{2,}|[^_＿]+|[_＿]', text):
            part = match.group()
            pieces = re.split(r'([ \t\u00a0\u3000]+)', part) if underline else [part]
            for value in pieces:
                if not value:
                    continue
                blank = bool(re.fullmatch(r'[_＿]{2,}', value) or
                             (underline and value.isspace()))
                run = {'text': value, 'blank': blank}
                if underline:
                    run['underline'] = True
                if result and result[-1].get('blank') == blank and (blank or result[-1].get('underline') == run.get('underline')):
                    result[-1]['text'] += value
                else:
                    result.append(run)
    return result


def normalize(text):
    value = unicodedata.normalize('NFKC', text)
    value = re.sub(r'\s+', '', value).replace('﹕', ':').replace('。;', ';').replace('–', '-')
    value = re.sub(r'乳状液(?=[。.]?$)', '乳状', value)
    return re.sub(r'(?<=\d)mL(?![A-Za-z])', 'ml', value)


def match_answers(runs, standard_paragraphs):
    """Require the complete record paragraph, including all method conditions."""
    blanks = [i for i, run in enumerate(runs) if run.get('blank')]
    answers = [''] * len(blanks)
    text = ''.join(run['text'] for run in runs)
    if re.search(r'型号|编号|批号|检验人|复核人|配制批|配置批', text):
        return answers
    paragraphs = [
        re.sub(r'\(《中国药典》[^()]*\)$', '', normalize(p).rstrip('。.'))
        for p in standard_paragraphs if p.strip() and not re.search(r'[_＿]{2,}', p)
    ]
    tokens = []
    blank_number = 0
    for run in runs:
        if run.get('blank'):
            tokens.append(f'\x01{blank_number}\x02')
            blank_number += 1
        else:
            tokens.append(normalize(run['text']))
    tagged = ''.join(tokens)
    # Remove only a recognizable extra actual-mass entry after a fixed nominal
    # quantity. Do not discard reagent, concentration, layer or wavelength text.
    tagged = re.sub(r'(\d+(?:\.\d+)?(?:g|ml))\(\x01\d+\x02(?:g|ml)?\)', r'\1', tagged)
    tagged = re.sub(r'(粉末|粗粉|细粉)\(\x01\d+\x02\)(?=\d+(?:\.\d+)?g)', r'\1', tagged)
    # Actual weighed masses are batch data even if a standard supplies a nominal mass.
    excluded = set()
    for j, index in enumerate(blanks):
        right = normalize(''.join(r['text'] for r in runs[index + 1:index + 3]))
        if re.match(r'^[)）]?g(?:[,，)。；;]|$)', right, re.I):
            excluded.add(j)
    sentence = tagged.rstrip('。.')
    indices = [int(n) for n in re.findall(r'\x01(\d+)\x02', sentence)]
    if not indices:
        return answers
    sentence = re.sub(r'^\d*(?:钠盐|钙盐|铁盐|亚铁盐|硫酸盐|磷酸盐):?(?=\(\d+\))', '', sentence)
    sentence = re.sub(r'^(?:\(\d+\)|\d+(?:\.\d+)+(?=供试品制备|取本品|本品)|\d+[.、])', '', sentence)
    # Only explicit record prompts may be removed from the method text.
    sentence = re.sub(r'^(?:测定法|检验结果|实验方法及结果|观察到|供试品制备)[:;]', '', sentence)
    parts = re.split(r'(\x01\d+\x02)', sentence)
    if sum(len(p) for p in parts if not p.startswith('\x01')) < 8:
        return answers
    prefix = r'(?<!\w)(?:取)?' if sentence.startswith('本品粉末') else r'(?<!\w)'
    pattern = prefix + ''.join('([^。；;]{1,80}?)' if p.startswith('\x01') else re.escape(p) for p in parts)
    if not sentence.endswith(';'):
        pattern += r'(?=[。；;]|$)'
    choices = {match.groups() for p in paragraphs for match in re.finditer(pattern, p)}
    if len(choices) == 1:
        for index, value in zip(indices, next(iter(choices))):
            if index not in excluded:
                answers[index] = value
    return answers


def read_word_text(path):
    if path.read_bytes()[:4] == b'PK\x03\x04':
        with zipfile.ZipFile(path) as archive:
            root = ET.fromstring(archive.read('word/document.xml'))
        return '\n'.join(''.join(n.text or '' for n in p.iter(W + 't')) for p in root.iter(W + 'p'))
    import olefile
    with olefile.OleFileIO(path) as ole:
        wd = ole.openstream('WordDocument').read()
        flags = struct.unpack_from('<H', wd, 10)[0]
        table = ole.openstream('1Table' if flags & 0x0200 else '0Table').read()
        offset, length = struct.unpack_from('<II', wd, 0x1A2)
        clx = table[offset:offset + length]
        pos = 0
        while pos < len(clx):
            tag = clx[pos]; pos += 1
            if tag == 1:
                pos += 2 + struct.unpack_from('<H', clx, pos)[0]
                continue
            if tag != 2:
                break
            size = struct.unpack_from('<I', clx, pos)[0]; pos += 4
            pcdt = clx[pos:pos + size]
            count = (size - 4) // 12
            cps = struct.unpack_from('<' + 'I' * (count + 1), pcdt, 0)
            chunks = []
            for i in range(count):
                fc = struct.unpack_from('<I', pcdt, 4 * (count + 1) + i * 8 + 2)[0]
                compressed = bool(fc & 0x40000000)
                start = (fc & 0x3fffffff) // (2 if compressed else 1)
                chars = cps[i + 1] - cps[i]
                chunks.append(wd[start:start + chars * (1 if compressed else 2)].decode('cp1252' if compressed else 'utf-16le'))
            return ''.join(chunks)
    raise ValueError('No readable Word piece table')


def paragraph_runs(paragraph):
    raw = []
    for run in paragraph.iter(W + 'r'):
        text = ''.join((n.text or '') if n.tag == W + 't' else '\t' if n.tag == W + 'tab' else '\n'
                       for n in run if n.tag in (W + 't', W + 'tab', W + 'br'))
        u = run.find(W + 'rPr/' + W + 'u')
        raw.append((text, u is not None and u.get(W + 'val') not in ('none', '0')))
    return split_runs(raw)


def canonical(text):
    return re.sub(r'[\s_＿]+', '', text)


def resolve_block(block, paragraphs):
    """Use the section heading and ordered lines to disambiguate repeated fields."""
    title = canonical(block['title'])
    anchors = [i for i, (text, _) in enumerate(paragraphs) if canonical(text) == title]
    if not anchors:
        first = canonical(block['lines'][0])
        anchors = [i - 1 for i, (text, _) in enumerate(paragraphs) if canonical(text) == first]
    solutions = []
    for anchor in anchors:
        cursor, selected = anchor + 1, []
        for line in block['lines']:
            found = next((i for i in range(cursor, min(len(paragraphs), anchor + 100))
                          if canonical(paragraphs[i][0]) == canonical(line)), None)
            if found is None:
                break
            selected.append(paragraphs[found][1])
            cursor = found + 1
        if len(selected) == len(block['lines']):
            solutions.append((cursor - anchor, selected))
    if not solutions:
        return None
    shortest = min(size for size, _ in solutions)
    unique = {json.dumps(runs, ensure_ascii=False): runs for size, runs in solutions if size == shortest}
    return next(iter(unique.values())) if len(unique) == 1 else None


def read_asset(name, constant):
    source = (ROOT / 'assets' / name).read_text(encoding='utf-8')
    return json.loads(re.search(rf'const {constant} = (.*);', source).group(1))


def read_method_documents(roots):
    documents = {}
    for folder in roots:
        for path in sorted(folder.glob('CP*_理化检验方法.docx')):
            match = re.fullmatch(r'CP(\d{5})_(.+)_理化检验方法\.docx', path.name)
            if not match:
                continue
            code, product = match.groups()
            paragraphs = [line.strip() for line in read_word_text(path).splitlines()]
            blocks, notices = [], []
            for line in paragraphs:
                if line in METHOD_HEADINGS:
                    blocks.append({'title': line, 'lines': []})
                elif line.startswith('核对提示'):
                    notices.append(line.removeprefix('核对提示').strip())
                elif blocks and line and not line.startswith('核对文件'):
                    blocks[-1]['lines'].append(line)
            if not blocks or any(not block['lines'] for block in blocks):
                continue
            basis = next((re.split(r'执行依据\s*', line, maxsplit=1)[1]
                          for line in paragraphs if line.startswith(f'CP{code}') and '执行依据' in line), '')
            references = [line.removeprefix('核对文件').strip() for line in paragraphs if line.startswith('核对文件')]
            identities = set()
            for ref in re.split(r'[；;]', '；'.join(references)):
                # “含量” describes a section in the record, not an edition.
                name = re.sub(r'[（(]含量[）)]', '', ref.strip())
                identity = standard_identity(name)
                if identity and identity[:3] == (code, product, '成品') and re.search(r'检验(?:原始)?记', name):
                    identities.add(identity)
            if code in documents:
                raise ValueError(f'Duplicate finished material code in method documents: {code}')
            documents[code] = {'id': f'cp-method-{code}', 'code': code, 'product': product, 'basis': basis,
                               'sourceFile': path.name, 'blocks': blocks, 'notices': notices, 'identities': identities}
    return list(documents.values())


def index_method_notes(documents):
    notes = defaultdict(list)
    for document in documents:
        methods = [line for block in document['blocks'] for line in block['lines']]
        for identity in document['identities']:
            notes[identity].append((document['sourceFile'], methods))
    return {identity: sources[0] for identity, sources in notes.items() if len(sources) == 1}


def standard_method(text, product):
    text = STANDARD_LINE.sub('', text).strip()
    # Some standard paragraphs introduce a named list of products before the
    # procedure. Remove the label only when it explicitly includes this product.
    prefix = re.match(r'^([\u3400-\u9fff]{1,12}(?:、[\u3400-\u9fff]{1,12})*)\s*(?=取本品|取供试品)', text)
    if prefix and product in prefix.group(1).split('、'):
        return text[prefix.end():]
    return text


def embedded_standard_lines(block):
    standards = []
    in_standard = False
    for line in block['lines']:
        runs = line['runs']
        text = ''.join(run['text'] for run in runs)
        if any(run['blank'] for run in runs):
            in_standard = False
        elif STANDARD_LINE.match(text) or (in_standard and STANDARD_CONTINUATION.match(text)):
            standards.append(text)
            in_standard = True
        else:
            in_standard = False
    return standards


def apply_reviewed_answers(template, layout, note, reviews, used_sources):
    for review in reviews:
        if template['sourceFile'] != review['record']:
            continue
        block = layout['blocks'][review['block']]
        runs = block['lines'][review['line']]['runs']
        if ''.join(run['text'] for run in runs) != review['text']:
            continue
        source = review['source']
        if source == '本记录的标准规定':
            available = embedded_standard_lines(block)
        else:
            available = note[1] if note and source == note[0] else []
        if review['evidence'] not in available:
            continue
        fields = [(runs[int(index)], value) for index, value in review['answers'].items()]
        if any(not run['blank'] or (run['answer'] and run['answer'] != value)
               or normalize(value) not in normalize(review['evidence']) for run, value in fields):
            continue
        for run, value in fields:
            if not run['answer']:
                run['answer'] = value
                layout['filled'] += 1
                used_sources[source] = None


def supplement_layouts(templates, layouts, documents):
    notes = index_method_notes(documents)
    reviewed = json.loads(REVIEWED_ANSWERS.read_text(encoding='utf-8')) if REVIEWED_ANSWERS.is_file() else {}
    for template in templates:
        layout = layouts[template['id']]
        if not layout['layoutVerified']:
            continue
        note = notes.get(standard_identity(template['sourceFile']))
        used_sources = {}
        for block in layout['blocks']:
            lines = [line['runs'] for line in block['lines']]
            texts = [''.join(run['text'] for run in runs) for runs in lines]
            embedded = embedded_standard_lines(block)
            sources = [('本记录的标准规定', embedded)]
            if note:
                sources.append(note)
            sources = [(name, [standard_method(text, template['baseProduct']) for text in methods])
                       for name, methods in sources if methods]
            standards = [p for _, methods in sources for p in methods]
            if not standards:
                continue
            for index, runs in enumerate(lines):
                text = texts[index]
                if STANDARD_LINE.match(text) or RESULT_LINE.match(text):
                    continue
                candidates = [runs]
                # A Word paragraph may break in the middle of a procedure.
                # Use both adjacent lines only when the first has no sentence ending.
                if (index + 1 < len(lines) and not text.rstrip().endswith(('。', '；', ';', '.', '：', ':'))
                        and texts[index + 1] not in embedded and not STANDARD_LINE.match(texts[index + 1])
                        and not RESULT_LINE.match(texts[index + 1])):
                    joined = runs + lines[index + 1]
                    if runs and runs[-1]['blank'] and re.match(r'^\s*[（(]\s*《?中国药典', texts[index + 1]):
                        # Do not treat the citation printed on the next line as the answer.
                        candidates = [joined]
                    else:
                        candidates.append(joined)
                for candidate in candidates:
                    blanks = [run for run in candidate if run['blank']]
                    if not blanks or all(run['answer'] for run in blanks):
                        continue
                    values = match_answers(candidate, standards)
                    if any(run['answer'] and value and normalize(run['answer']) != normalize(value)
                           for run, value in zip(blanks, values)):
                        continue
                    positions = [i for i, (run, value) in enumerate(zip(blanks, values))
                                 if value and not run['answer']]
                    if not positions:
                        continue
                    for name, methods in sources:
                        local_values = match_answers(candidate, methods)
                        if all(local_values[i] == values[i] for i in positions):
                            used_sources[name] = None
                            break
                    for i in positions:
                        blanks[i]['answer'] = values[i]
                    layout['filled'] += len(positions)
        apply_reviewed_answers(template, layout, note, reviewed.get(template['id'], ()), used_sources)
        if used_sources:
            sources = dict.fromkeys(filter(None, layout['standardFile'].split('；')))
            sources.update(used_sources)
            layout['standardFile'] = '；'.join(sources)
            if layout['status'] == 'review':
                layout['status'] = 'partial'


def write_method_catalog(documents, templates):
    by_identity = defaultdict(list)
    for template in templates:
        by_identity[standard_identity(template['sourceFile'])].append(template['id'])
    catalog = []
    for document in sorted(documents, key=lambda item: item['code']):
        data = {key: value for key, value in document.items() if key != 'identities'}
        data['recordIds'] = sorted({record for identity in document['identities'] for record in by_identity[identity]})
        catalog.append(data)
    asset = ROOT / 'assets/physicochemical-methods.js'
    asset.write_text('/* Generated from the finished physicochemical method documents. */\n'
                     + 'const PHYSICOCHEMICAL_METHODS = '
                     + json.dumps(catalog, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
    print(json.dumps({'methods': len(catalog), 'withoutRecord': sum(not method['recordIds'] for method in catalog)}))


def write_layouts(layouts):
    asset = ROOT / 'assets/physicochemical-answers.js'
    asset.write_text('/* Generated by tools/build_physicochemical_answers.py from Word underlines and matched standards. */\n'
                     + 'const PHYSICOCHEMICAL_ANSWER_LAYOUTS = '
                     + json.dumps({'version': 1, 'templates': layouts}, ensure_ascii=False, separators=(',', ':')) + ';\n',
                     encoding='utf-8')
    print(json.dumps({'templates': len(layouts), 'layoutVerified': sum(v['layoutVerified'] for v in layouts.values()),
                      'standards': sum(bool(v['standardFile']) for v in layouts.values()),
                      'filled': sum(v['filled'] for v in layouts.values()), 'blankCount': sum(v['blankCount'] for v in layouts.values()),
                      'recordsWithAnswers': sum(v['filled'] > 0 for v in layouts.values())}, ensure_ascii=False))


def build(inventory, standard_roots, documents=()):
    templates = read_asset('physicochemical-templates.js', 'PHYSICOCHEMICAL_TEMPLATES')
    records, standards = {}, {}
    for path in inventory.glob('*.json'):
        meta = json.loads(path.read_text(encoding='utf-8-sig'))
        if isinstance(meta, dict) and meta.get('sourceFile') and meta.get('status') == 'ok':
            records[(meta['kind'], meta['sourceFile'])] = (path, meta)
    for directory in standard_roots:
        for path in directory.glob('*.doc*'):
            identity = standard_identity(path.name)
            if identity:
                standards.setdefault(identity, []).append(path)
    layouts, audit = {}, []
    for template in templates:
        entry = records.get((template['kind'], template['sourceFile']))
        candidates = standards.get(standard_identity(template['sourceFile']), []) if standard_identity(template['sourceFile']) else []
        # Duplicates are acceptable only if byte-identical; choose no arbitrary variant.
        candidates_by_hash = {hashlib.sha256(p.read_bytes()).hexdigest(): p for p in candidates}
        standard = next(iter(candidates_by_hash.values())) if len(candidates_by_hash) == 1 else None
        paragraphs, read_error = [], ''
        if standard:
            try:
                paragraphs = re.split(r'[\r\n\x07\x0b]+', read_word_text(standard))
            except Exception as exc:
                read_error = str(exc)
        blocks, missing, filled, blank_count = [], [], 0, 0
        lookup, ordered_paragraphs, width_px = {}, [], 664
        if entry:
            path, meta = entry
            # A stale cache cannot silently redefine the source fields.
            source_path = Path(meta['sourcePath'])
            if source_path.is_file() and hashlib.sha256(source_path.read_bytes()).hexdigest().upper() == meta['sha256Before'].upper():
                doc = ET.parse(path.with_suffix('.xml'))
                sections = list(doc.iter(W + 'sectPr'))
                if sections:
                    page, margins = sections[-1].find(W + 'pgSz'), sections[-1].find(W + 'pgMar')
                    if page is not None and margins is not None:
                        width_px = round((int(page.get(W + 'w')) - int(margins.get(W + 'left', 0))
                                          - int(margins.get(W + 'right', 0))) / 15, 3)
                for p in doc.iter(W + 'p'):
                    runs = paragraph_runs(p)
                    ordered_paragraphs.append((''.join(r['text'] for r in runs), runs))
                    lookup.setdefault(canonical(''.join(r['text'] for r in runs)), []).append(runs)
        for block in template['blocks']:
            lines = []
            resolved = resolve_block(block, ordered_paragraphs)
            for line_index, text in enumerate(block['lines']):
                matches = lookup.get(canonical(text), [])
                unique = {json.dumps(r, ensure_ascii=False): r for r in matches}
                if resolved:
                    runs = json.loads(json.dumps(resolved[line_index]))
                elif len(unique) == 1:
                    runs = json.loads(next(iter(unique)))
                else:
                    runs = split_runs([(text, False)])
                    missing.append(text)
                values = match_answers(runs, paragraphs) if resolved or len(unique) == 1 else [''] * sum(r['blank'] for r in runs)
                for run in runs:
                    if run['blank']:
                        value = values.pop(0)
                        run['answer'] = value
                        blank_count += 1
                        filled += bool(value)
                lines.append({'runs': runs})
            blocks.append({'title': block['title'], 'lines': lines})
        status = 'verified' if standard and paragraphs and not missing else 'partial' if filled else 'review'
        layouts[template['id']] = {'blocks': blocks, 'standardFile': standard.name if standard and paragraphs else '',
                                  'status': status, 'filled': filled, 'blankCount': blank_count,
                                  'layoutVerified': not missing, 'widthPx': width_px}
        audit.append({'id': template['id'], 'record': template['sourceFile'], 'standard': str(standard) if standard else '',
                      'standardCandidates': [str(p) for p in candidates], 'readError': read_error,
                      'missingLines': missing, 'filled': filled, 'blankCount': blank_count, 'status': status})
    supplement_layouts(templates, layouts, documents)
    write_layouts(layouts)
    if documents:
        write_method_catalog(documents, templates)
    for entry in audit:
        layout = layouts[entry['id']]
        entry.update(filled=layout['filled'], status=layout['status'], answerSource=layout['standardFile'])
    report = ROOT / 'output/physicochemical-qa/answer-mapping.json'
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inventory', type=Path, default=ROOT / 'output/record-table-inventory')
    parser.add_argument('--standards', type=Path, action='append', default=[])
    parser.add_argument('--method-notes', type=Path, action='append', default=[],
                        help='Folders of method documents that reference the exact inspection record')
    parser.add_argument('--supplement-existing', action='store_true',
                        help='Add verified answers to the saved Word underline layouts')
    args = parser.parse_args()
    documents = read_method_documents(args.method_notes)
    if args.supplement_existing:
        if args.standards:
            parser.error('--standards requires a full build with the original Word inventory')
        templates = read_asset('physicochemical-templates.js', 'PHYSICOCHEMICAL_TEMPLATES')
        layouts = read_asset('physicochemical-answers.js', 'PHYSICOCHEMICAL_ANSWER_LAYOUTS')['templates']
        supplement_layouts(templates, layouts, documents)
        write_layouts(layouts)
        if documents:
            write_method_catalog(documents, templates)
    elif args.standards:
        build(args.inventory, args.standards, documents)
    else:
        parser.error('--standards is required for a full build')
