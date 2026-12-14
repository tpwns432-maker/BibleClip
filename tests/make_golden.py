"""Golden vectors shared by the desktop (Python) and Android (Kotlin) engines.

Run with:  python -X utf8 tests/make_golden.py          (rewrite tests/golden/*.json)
           python -X utf8 tests/make_golden.py --check  (fail if they are stale)

The Android app re-implements the reference parser, text cleaner and output
formatter in Kotlin (docs/ANDROID_PLAN.md). Both sides read the SAME JSON:
this script writes it from the Python engine, android/app/src/test compares the
Kotlin port against it. Fix the Python engine first, re-run this, then port.

Only the git-tracked bibles (KRV, KJV+) are used, so CI and every PC produce the
same output whatever else sits in the user's bible_versions/.

It also writes the tables the Kotlin port loads at runtime (book names, 두벌식
자판 map, default settings) to android/app/src/main/assets/core/tables.json, so
bibleclip/constants.py stays the one source instead of a hand-copied Kotlin table.
"""
import hashlib
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from bibleclip.core.engine import Engine
from bibleclip.core.library import Library
from bibleclip.data.bible_db import BibleDB
from bibleclip import constants as C
from bibleclip import korean, morph
from bibleclip import cart as cart_mod, highlights as hl_mod, notes as notes_mod
from bibleclip.webui.routes.bible import BibleRoutes
from bibleclip.text_utils import clean_text, convert_qwerty_to_hangul

GOLDEN_DIR = os.path.join(ROOT, 'tests', 'golden')
TABLES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'core', 'tables.json')
VERSIONS = ('KRV', 'KJV+')

REFERENCES = [
    '요 3:16', '요3:16', '요한복음 3장 16절', '요 3:16-18', '요 3:16,18-20', '요 3:16~18',
    '요 3：16', '요 3:16，17', '요 3 : 16 - 18', '창1:1', '창세기 1장', '창 1', '창세기 1장 1-3절',
    '시 23편 1절', '시편 23:1-6', '요일 4:8', '요이 1:1', '요삼 1:2', '요일4장8절', '요 1:1',
    '1요 4:8', '요15:4', '요2서 1:1', '삼상 17:45', '고전 13:4-7', '롬 8:28', '계 22:21',
    '마 5:3-12 말씀', '오늘 본문은 요 3:16 입니다', '요 3:16, 롬 8:28', '출 20장 1-17절',
    'John 3:16', 'john 3:16-18', '1 John 4:8', '1John 4:8', 'Gen 1:1', 'Ps 23:1', 'Rev 22:21',
    'Song 2:1', '1Th 5:17', '1 Thess 5:17', 'Matthew 5', 'dy 3:16', 'ckd 1:1', 'tl 23:1',
    '요', '3:16', 'abc', '', '   ', '사랑', '#사랑', '# 믿음 소망',
]

TEXTS = [
    '<n>[말씀이 육신이 되시다]</n> 태초에 말씀이 계시니라',
    '<pb/>지존자여 십현금과',
    'In the beginning<S>7225</S> God<S>430</S> created<S>1254</S>',
    '<f>[a]</f>본문<f>각주</f> 끝',
    '[말씀이 육신이 되시다] 태초에',
    '  여러   칸  띄움  ',
    '<J>Jesus</J> wept.',
    '',
]

QWERTY = ['dy', 'cks', 'rh', 'tkatkd', 'dyrlq', 'Dy', 'dy1', '']

# (label, settings overrides, output order, input text)
FORMATS = [
    ('default', {}, ['KRV'], '요 3:16'),
    ('two-versions', {}, ['KRV', 'KJV+'], '요 3:16-17'),
    ('korean-style', {'chapter_verse_format': 'korean'}, ['KRV'], '요 3:16-17'),
    ('brackets', {'bracket_style': '[]'}, ['KRV'], '롬 8:28'),
    ('parens-after', {'bracket_style': '()', 'ref_position': 'after'}, ['KRV'], '롬 8:28'),
    ('tilde', {'range_symbol': '~'}, ['KRV'], '고전 13:4-7'),
    ('sep-hyphen', {'ref_body_separator': ' - '}, ['KRV'], '창 1:1'),
    ('no-header', {'show_version_header': False}, ['KRV'], '창 1:1'),
    ('hide-ref', {'hide_reference': True}, ['KRV'], '창 1:1-2'),
    ('hide-ref-no-header', {'hide_reference': True, 'show_version_header': False}, ['KRV'], '창 1:1'),
    ('newline', {'output_mode': 'newline'}, ['KRV'], '시 23:1-3'),
    ('newline-cv', {'output_mode': 'newline', 'newline_show_cv': True}, ['KRV'], '시 23:1-3'),
    ('newline-single', {'output_mode': 'newline'}, ['KRV'], '시 23:1'),
    ('long-name', {'book_name': 'long_ko'}, ['KRV', 'KJV+'], '요 3:16'),
    ('discontinuous', {}, ['KRV'], '요 3:16,18-19'),
    ('whole-chapter', {}, ['KRV'], '시 117'),
    ('merged-verse', {}, ['KRV'], '렘 32:3-5'),
    ('strongs-stripped', {}, ['KJV+'], 'Gen 1:1'),
    ('template', {'custom_format_enabled': True,
                  'custom_format_template': '{book_full} {chap}:{verse} {content} ({version}) {x}'},
     ['KRV'], '요 3:16'),
    ('template-off', {'custom_format_enabled': False,
                      'custom_format_template': '{content}'}, ['KRV'], '요 3:16'),
    ('parallel', {'custom_format_enabled': True,
                  'custom_format_template': '{book_short} {chap}:{verse}\n{content}\n{content2}\n— {version}/{version2}'},
     ['KRV', 'KJV+'], '요 3:16-17'),
    ('parallel-one-version', {'custom_format_enabled': True,
                              'custom_format_template': '{content} / {content2}'},
     ['KRV'], '요 3:16'),
    ('missing-verse', {}, ['KRV'], '요 3:99'),
    ('partly-missing', {}, ['KRV'], '요 21:24-27'),
    ('english-input', {}, ['KRV', 'KJV+'], 'John 11:35'),
    ('keyword', {}, ['KRV'], '#사랑'),
    ('no-reference', {}, ['KRV'], '아무 글'),
    ('empty-order', {}, [], '요 3:16'),
]


# (query, version, mode, search_synonyms). Version None = the route's default.
SEARCHES = [
    ('사랑', 'KRV', 'and', True),
    ('하나님의 사랑', 'KRV', 'and', True),
    ('하나님 사랑', 'KRV', 'or', True),
    ('이집트', 'KRV', 'and', True),             # 유의어 → 애굽
    ('이집트', 'KRV', 'and', False),            # 확장 끄면 BM25 0건 → 폴백
    ('창조', 'KRV', 'and', True),               # 어간 부분일치 → 창조하시니라
    ('태초에 하나님이', 'KRV', 'and', True),
    ('여호와는 나의 목자', 'KRV', 'and', True),
    ('하나님이세상을', 'KRV', 'and', True),       # 띄어쓰기 없는 구절 → 완전일치 폴백
    ('하나님이 세상을 이처럼 사랑하샤', 'KRV', 'and', True),   # 오타 → trigram 폴백
    ('#믿음 소망', 'KRV', 'and', True),
    ('love', 'KJV+', 'and', True),
    ('In the beginning', 'KJV+', 'and', True),
    ('shepherd', None, 'and', True),
    ('zzqq', 'KRV', 'and', True),
    ('', 'KRV', 'and', True),
    ('그 또', 'KRV', 'and', True),              # 불용어만 → 토큰 없음
    # 따옴표 = 정확한 낱말(조사를 떼지 않음, 낱말 앞부분 일치) — '간과' 는 간+과 로 잘린다.
    ('"간과"', 'KRV', 'and', True),
    ('"사랑의" 하나님', 'KRV', 'and', True),
    ('“문간”', 'KRV', 'and', True),       # 굽은 따옴표, 문간과 O · 동문간 X
    ('"간과', 'KRV', 'and', True),              # 닫히지 않은 따옴표 → 보통 검색
    ('"zzqq"', 'KRV', 'and', True),             # 정확한 낱말 0건 → 폴백 없이 0건
    ('"Love"', 'KJV+', 'and', True),
    # 걸린 절 전부(검색 결과 정렬·필터 — docs/SEARCH_SORT_PLAN.md): 화면이 이 전체 목록을
    # 정렬·필터하므로 건수와 순서 전체가 데스크톱과 같아야 한다(hit_digest).
    ('여호와', 'KRV', 'and', True, 10000),       # 가장 흔한 단어 — 6천여 절
    ('사랑 믿음 소망', 'KRV', 'or', True, 10000),
    ('이집트', 'KRV', 'and', True, 10000),
    ('love', 'KJV+', 'and', True, 10000),
]


def search_case(dbs, q, ver, mode, expand, limit=200):
    """routes.bible.search over exactly ``dbs`` — the reply the Android bridge must give.
    A non-default ``limit`` also pins the whole hit order as a digest (sha256 of
    'book:chapter:verse' lines) — the full list is what the sort/filter UI works on."""
    lib = make_library(dbs, {'search_synonyms': expand}, [])
    lib.settings['viewer_versions'] = ['KRV']
    r = object.__new__(BibleRoutes)
    r.lib = lib
    out = r.search(q, ver, limit, mode)
    hits = out.pop('hits')
    out['hit_count'] = len(hits)
    out['hit_refs'] = [[h['book'], h['chapter'], h['verse']] for h in hits[:60]]
    out['hit_heads'] = hits[:3]
    inp = {'q': q, 'version': ver, 'mode': mode, 'synonyms': expand}
    if limit != 200:
        inp['limit'] = limit
        lines = ''.join(f"{h['book']}:{h['chapter']}:{h['verse']}\n" for h in hits)
        out['hit_digest'] = hashlib.sha256(lines.encode('utf-8')).hexdigest()
    return {'in': inp, 'out': out}


# ---- 노트 · 형광펜 · 장바구니 (userdata stores) ----
# The same op script runs here and in android/.../UserDataTest.kt; both record each
# op's return value and the store's file afterwards. ts is pinned (NOW).
NOW = '2026-10-31T12:00:00'

NOTE_OPS = [
    ['set', 500, 3, 16, '  첫 노트  '], ['get', 500, 3, 16], ['get', 500, 3, 99],
    ['set', 500, 3, 17, '둘째'], ['set', 10, 1, 1, '창세기'], ['set', 500, 4, 1, '다음 장'],
    ['for_chapter', 500, 3], ['all'],
    ['set', 500, 3, 17, '   '], ['get', 500, 3, 17], ['delete', 10, 1, 1], ['delete', 1, 1, 1],
    ['set', '500', '3', '18', '문자열 인자'], ['all'],
]
_MANY = [{'s': i * 2, 'e': i * 2 + 1} for i in range(70)]
HL_OPS = [
    ['set_verse', 500, 3, 16, 'KRV', [
        {'s': 5, 'e': 2}, {'s': 0, 'e': 4, 'c': 'g', 't': '하나님이'},
        {'s': 2, 'e': 6, 'c': 'x', 't': 'abc'}, {'s': -1, 'e': 3}, {'s': '7', 'e': 9.8},
        {'s': 10, 'e': 12, 'ts': '2020-01-01T00:00:00', 't': 7}, 'junk', {'s': 3, 'e': 4},
        {'e': 20}, {'s': 30, 'e': 31, 'c': 'p', 't': 'x' * 500},
    ]],
    ['get', 500, 3, 16, 'KRV'], ['get', 500, 3, 16, 'NONE'],
    ['set_verse', 500, 3, 16, 'KJV+', [{'s': 0, 'e': 2, 'c': 'b'}]],
    ['set_verse', 500, 3, 17, 'KRV', [{'s': 1, 'e': 2}]],
    ['set_verse', 1, 1, 1, 'A:B', _MANY],
    ['for_chapter', 500, 3, 'KRV'], ['for_chapter', 500, 3, 'KJV+'], ['for_chapter', 1, 1, 'A:B'],
    ['all'],
    ['set_verse', 500, 3, 17, 'KRV', []], ['clear_verse', 500, 3, 16, 'KJV+'], ['all'],
]
CART_OPS = [
    ['replace', [
        {'book_num': 500, 'chapter': 3, 'verses': [16, 17], 'short_name': '요'},
        {'book': '10', 'chapter': '1', 'verses': ['1', 'x', 2.0]},
        {'chapter': 1}, 'junk', {'book_num': None, 'book': 20, 'chapter': 2},
        {'book_num': 230, 'chapter': 23, 'short_name': None},
    ]],
    ['all'], ['replace', []], ['all'],
]
LOADS = [   # (store, raw file text) → what the store holds after loading it
    ('notes', '[1, 2]'), ('notes', '{"500:3:16": {"text": "a", "ts": "t"}}'), ('notes', 'not json'),
    ('highlights', '{"500:3:16:KRV": [{"s": 0, "e": 1}], "bad": "x", "n": null}'),
    ('cart', '{}'), ('cart', '[{"book_num": 1, "chapter": 2}, 5]'),
]


class _FixedNow:
    @staticmethod
    def now():
        class _T:
            def isoformat(self, timespec=None):
                return NOW
        return _T()


def userdata_golden():
    import tempfile
    tmp = tempfile.mkdtemp(prefix='bibleclip_golden_')
    files = {'notes': os.path.join(tmp, notes_mod.NOTES_FILE),
             'highlights': os.path.join(tmp, hl_mod.HIGHLIGHTS_FILE),
             'cart': os.path.join(tmp, cart_mod.CART_FILE)}
    mods = {'notes': notes_mod, 'highlights': hl_mod, 'cart': cart_mod}
    saved = {k: (m._path, getattr(m, 'datetime', None)) for k, m in mods.items()}
    try:
        for k, m in mods.items():
            m._path = (lambda f: (lambda: f))(files[k])
            if hasattr(m, 'datetime'):
                m.datetime = _FixedNow

        def run(store, ops):
            results = []
            for op in ops:
                name, args = op[0], op[1:]
                if name == 'for_chapter':          # route shape: int keys → JSON strings
                    r = {str(k): v for k, v in getattr(store, name)(*args).items()}
                else:
                    r = getattr(store, name)(*args)
                results.append(json.loads(json.dumps(r)))
            return results

        def final(k):
            with open(files[k], encoding='utf-8') as f:
                return json.load(f)

        out = {'now': NOW}
        out['notes'] = {'ops': NOTE_OPS, 'results': run(notes_mod.Notes(), NOTE_OPS), 'final': final('notes')}
        out['highlights'] = {'ops': HL_OPS, 'results': run(hl_mod.Highlights(), HL_OPS),
                             'final': final('highlights')}
        out['cart'] = {'ops': CART_OPS, 'results': run(cart_mod.Cart(), CART_OPS), 'final': final('cart')}
        loads = []
        for k, raw in LOADS:
            with open(files[k], 'w', encoding='utf-8') as f:
                f.write(raw)
            st = {'notes': notes_mod.Notes, 'highlights': hl_mod.Highlights, 'cart': cart_mod.Cart}[k]()
            loads.append({'store': k, 'file': raw, 'loaded': st.items if k == 'cart' else st.data})
        out['loads'] = loads
        return out
    finally:
        for k, m in mods.items():
            m._path = saved[k][0]
            if saved[k][1] is not None:
                m.datetime = saved[k][1]
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def load_dbs():
    return {v: BibleDB(os.path.join(ROOT, 'bible_versions', f'{v}.SQLite3')) for v in VERSIONS}


def make_library(dbs, overrides, order):
    """A Library over exactly ``dbs`` — no disk scan, no settings/alias files."""
    lib = object.__new__(Library)
    lib.dbs = dbs
    lib.settings = dict(Library.DEFAULT_SETTINGS, **overrides)
    lib.settings['output_order'] = list(order)
    lib._alias_key = None
    lib.load_alias_overrides = lambda: {}
    return lib


def tables():
    return {
        'korean_book_map': {k: list(v) for k, v in C.KOREAN_BOOK_MAP.items()},
        'english_book_map': C.ENGLISH_BOOK_MAP,
        'qwerty_to_hangul': C.QWERTY_TO_HANGUL,
        'choseong': C.CHOSEONG, 'jungseong': C.JUNGSEONG, 'jongseong': C.JONGSEONG,
        'complex_jungseong': [[a, b, c] for (a, b), c in C.COMPLEX_JUNGSEONG.items()],
        'complex_jongseong': [[a, b, c] for (a, b), c in C.COMPLEX_JONGSEONG.items()],
        'english_versions': sorted(C.ENGLISH_VERSIONS),
        'default_settings': Library.DEFAULT_SETTINGS,
    }


def build():
    # The shipped desktop build has no Kiwi (morph.py disables it in frozen
    # builds), and neither has Android — pin the golden to that path even when
    # kiwipiepy happens to be installed on this machine.
    morph._kiwi, morph._kiwi_tried = None, True
    dbs = load_dbs()
    lib = make_library(dbs, {}, [])
    aliases = lib.book_aliases()
    engine = [{'in': t,
               'out': [list(r[:4]) + [list(r[4])] for r in Engine.parse_reference(t, aliases)]}
              for t in REFERENCES]
    engine_plain = [{'in': t, 'out': [list(r[:4]) + [list(r[4])] for r in Engine.parse_reference(t)]}
                    for t in REFERENCES]
    formats = []
    for label, over, order, text in FORMATS:
        out = make_library(dbs, over, order).build_output(text)
        formats.append({'label': label, 'settings': over, 'order': order, 'in': text, 'out': out})
    golden = lambda name: os.path.join(GOLDEN_DIR, name)
    return {
        TABLES: tables(),
        golden('engine.json'): {'aliases': dict(sorted(aliases.items())), 'with_aliases': engine,
                                'without_aliases': engine_plain},
        golden('text.json'): {'clean_text': [{'in': t, 'out': clean_text(t)} for t in TEXTS],
                              'qwerty': [{'in': t, 'out': convert_qwerty_to_hangul(t)} for t in QWERTY]},
        golden('format.json'): {'cases': formats},
        golden('userdata.json'): userdata_golden(),
        golden('search.json'): {
            'tokenize': [{'in': t, 'out': korean.tokenize(t)} for t in REFERENCES + TEXTS + [
                '하나님의 사랑은', '「여호와는」, 나의 목자시니…', '그리고 또한 및', '으로서', '포도주를']],
            'cases': [search_case(dbs, *c) for c in SEARCHES],
        },
    }


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=1) + '\n'


def main(check=False):
    stale = []
    files = build()
    for path, obj in files.items():
        name = os.path.relpath(path, ROOT).replace(os.sep, '/')
        text = dump(obj)
        if check:
            try:
                with open(path, encoding='utf-8') as f:
                    if f.read() != text:
                        stale.append(name)
            except FileNotFoundError:
                stale.append(name)
        else:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
    if stale:
        print('stale golden files (run: python -X utf8 tests/make_golden.py):', ', '.join(stale))
        return 1
    print('golden ' + ('up to date' if check else 'written') + ': '
          + ', '.join(os.path.relpath(p, ROOT).replace(os.sep, '/') for p in files))
    return 0


if __name__ == '__main__':
    sys.exit(main('--check' in sys.argv[1:]))
