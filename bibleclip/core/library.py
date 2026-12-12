"""Library: the UI-agnostic core of BibleClip.

Owns every piece of non-UI state and logic — loaded bible databases, the
original-language data (Strong's bible + lexicons), user settings, the
reference→formatted-output pipeline, search, and clipboard monitoring.

Both the CustomTkinter desktop app (`bibleclip.ui`) and the future web UI
consume this same object; nothing here imports tkinter or touches a window,
so a `Library()` can be constructed and exercised headlessly.
"""
import os
import re
import json

from bibleclip.config import (
    BASE_DIR, SETTINGS_FILE, LEGACY_SETTINGS_FILE, BIBLE_DIR,
    resolve_data_dir, data_dirs,
)
from bibleclip.core.engine import Engine
from bibleclip.core.formatter import Formatter
from bibleclip.userconfig import load_user_config
from bibleclip.core.clipboard_monitor import ClipboardMonitor
from bibleclip.data.bible_db import BibleDB
from bibleclip.data.original_lang import (
    find_original_lang_file, BethlehemDB, Lexicon, parse_korean_strongs,
    parse_english_strongs, parse_wonjun_verse, strip_korean_strongs,
)


class Library:
    # 원전 분해 소스 이름: 개역개정S(original_lang/개역개정S.sdb). '' = 개역한글S(기본).
    NKRV_STRONGS = '개역개정S'

    DEFAULT_SETTINGS = {
        'book_name': 'short_ko',         # short_ko, long_ko, short_en, long_en
        'chapter_verse_format': 'colon',  # colon, korean
        'bracket_style': 'none',          # none, [], ()
        'ref_position': 'before',         # before, after
        'range_symbol': '-',              # -, ~
        'ref_body_separator': ' ',        # ' ' (space), ' - ' (hyphen), ': ' (colon)
        'show_version_header': True,
        'hide_reference': False,
        'output_mode': 'inline',          # inline, newline
        'newline_show_cv': False,         # show chapter:verse on each line
        # v1.1.6 본문 보기 모드 (view-only; 복사/클립보드 출력과 무관):
        #   'interleave' = 절별 대조(한 카드 안에 역본을 절마다 세로 교차, 기존 기본)
        #   'split'      = 병렬 독서(역본별 좌우 컬럼 분할 + 절 앵커 양방향 스크롤 동기화)
        'view_mode': 'interleave',
        # FEAT-02 클립보드 매직 포맷터: 켜면 표준 조립 대신 사용자 매크로 템플릿으로
        # 복사 서식을 100% 커스터마이즈. 태그: {book_full}{book_short}{chap}{verse}{content}{version}
        'custom_format_enabled': False,
        'custom_format_template': '',
        'output_order': [],               # ordered list of version names
        'viewer_versions': [],            # checked versions in viewer (ordered subset)
        'viewer_version_order': [],       # full viewer ordering (checked + unchecked)
        'viewer_font_size': 11,
        'auto_update_check': True,
        'skip_update_version': '',
        'seen_version': None,            # last version whose patch-note modal was acknowledged
        'dismissed_patches': [],         # versions with "다시 보지 않기" checked
        'lex_lang': 'ko',                 # default dictionary language (ko/en)
        # UI 표시 언어 (i18n) 및 커스텀 읽기 글꼴 — 반드시 여기 있어야 load_settings 가
        # 디스크 값을 받아들인다(없으면 'k in self.settings' 가 False → 저장돼도 드롭되어
        # 재시작마다 기본값으로 되돌아가던 버그). reading_font='' = 기본 Pretendard.
        'ui_lang': 'ko',                  # UI display language (ko/en) — persisted
        'reading_font': '',               # custom reading font family ('' = default)
        # v1.2.0 자막(PPT) 창 배색 프리셋. ⚠️ 앱이 저장하는 키는 반드시 여기 있어야
        # load_settings 가 받아들인다(v1.1.4 에서 설정이 재시작마다 초기화되던 원인).
        'subtitle_preset': 'green',       # green|navy|black|white|theme
        'auto_copy_top_result': False,    # 검색 최고 점수 결과 자동 클립보드 복사
        # v1.1.11 검색어 유의어 확장(고어↔현대어). 켜면 '이집트'로 검색해도 개역한글의
        # '애굽'이 걸린다(끄면 0건). 사전은 web/data/bible_synonyms.json — 앱이 가진
        # 한국어 역본들의 절 단위 병렬 대응에서 추출. 검색 전용(표시/복사와 무관).
        'search_synonyms': True,
        'search_sort': 'rank',            # 검색 결과 정렬 rank|bible|freq|short|orig (docs/SEARCH_SORT_PLAN.md)
        'poll_interval': 0.5,             # clipboard polling interval (seconds)
        'search_click_navigates': False,  # search hit click also jumps the viewer
        'dark_mode': False,
        # 색 테마(docs/CUSTOM_THEME_PLAN.md). ''=예전 설정 — dark_mode 로 라이트/다크.
        # 저장할 때 dark_mode 도 바탕에 맞춰 같이 쓴다(이전 버전으로 돌아가도 밝음/어두움 유지).
        'theme': '',                      # light|dark|paper|sage|navy|black|custom
        'custom_theme': None,             # {'base','bg','text','accent'} "직접 만들기"
        'memo_dir': '',
        'show_help': True,                # v1.2.8 버튼 옆 ? 도움말 표시                   # 메모 폴더(''=문서\BibleClip 메모 — 처음 쓸 때 정해 적어 둠)
        'geometry': '1100x780',
        'last_book_num': None,            # remember last viewed book/chapter
        'last_chapter': None,
        'viewer_hsash': [],               # horizontal 3-panel sash x positions
        'viewer_vsash': None,             # vertical (panels/log) sash y position
        'lex_popup_size': '440x480',      # size for new independent dict windows
        'web_geometry': None,             # {w,h,x,y} for the web UI window (web-only;
                                          # kept separate from tk 'geometry')
        'web_cards_layout': None,         # web-only: serialized card layout for the
                                          # modular multi-card viewer (list of card
                                          # descriptors; None until the web UI saves one)
        # v1.2.1 첫 실행 안내(web/js/tour.js)를 봤는지. False 면 시작할 때 자동으로 뜬다.
        # 이 키가 없는 기존 설정 파일 = 이미 쓰던 사람 → load_settings 가 True 로 둔다.
        'tour_done': False,
        'whatsnew_seen': '',   # v1.2.4 새 기능 안내(tour.js WHATSNEW)를 본 마지막 버전
    }

    def __init__(self, user_dir=None, engine=None):
        """user_dir · engine 은 웹판 서버만 쓴다(docs/WEB_PLAN.md). 데스크톱 · 테스트는 Library().
        user_dir: 이 사람의 설정 · 노트 · 형광펜을 두는 폴더(없으면 데이터 폴더 = 지금 그대로).
        engine: 이미 성경을 읽어 둔 Library — 역본 · 원어를 다시 읽지 않고 나눠 쓴다."""
        self.user_dir = user_dir
        self.dbs = {}
        self.bethlehem_strongs = None  # 개역한글S — KRV-based, drives middle panel
        # 개역개정S — 같은 형식(개역개정 본문 + Strong 번호). 사용자가 original_lang 에 넣었을 때만.
        # 저작권 자료라 앱에 넣어 배포하지 않는다. 원전 분해 소스 이름 NKRV_STRONGS 로 고른다.
        self.bethlehem_strongs_nkrv = None
        self.bethlehem_wonjun = None   # 원전분해 — kept for potential future use
        self.lexicon_ko = None
        self.lexicon_en = None
        self.enko = None   # 영한 뜻풀이(영어공부 카드) — original_lang/enko_dict.sqlite (core/enko.py)
        self.settings = dict(self.DEFAULT_SETTINGS)
        self._monitor = None

        # Per-install business config (premium flag etc.). Fail-soft; default
        # permissive (full features) until a licensing backend exists.
        self.user_config = load_user_config()
        self.is_premium = bool(self.user_config.get('is_premium', True))

        # 묵상 노트 store (userdata/user_notes.json). Fail-soft.
        from bibleclip.notes import Notes
        self.notes = Notes(user_dir)

        # 절 내부 단어 하이라이트 store (userdata/user_highlights.json, v1.1.12).
        # 노트와 같은 절 앵커 사용자 콘텐츠지만 역본별로 갈린다. Fail-soft.
        from bibleclip.highlights import Highlights
        self.highlights = Highlights(user_dir)

        # 설교 장바구니 store (userdata/sermon_cart.json) — survives restart
        # (FEAT-08). localStorage was unreliable (random loopback port → origin
        # changes each launch), so persistence is backend-side. Fail-soft.
        from bibleclip.cart import Cart
        self.cart = Cart(user_dir)

        if engine is not None:
            self.dbs = engine.dbs
            self.bethlehem_strongs = engine.bethlehem_strongs
            self.bethlehem_strongs_nkrv = engine.bethlehem_strongs_nkrv
            self.bethlehem_wonjun = engine.bethlehem_wonjun
            self.lexicon_ko = engine.lexicon_ko
            self.lexicon_en = engine.lexicon_en
            self.enko = engine.enko
        else:
            self.load_databases()
            self.load_bethlehem()
        self.load_settings()

    def reload_user_config(self):
        """Re-read userdata/config.json (e.g. after a backend writes it) and
        refresh the premium flag. Returns the new is_premium value."""
        self.user_config = load_user_config()
        self.is_premium = bool(self.user_config.get('is_premium', True))
        return self.is_premium

    # ---- Database loading ----

    def load_databases(self):
        if not data_dirs(BIBLE_DIR):
            os.makedirs(resolve_data_dir(BIBLE_DIR), exist_ok=True)
            return
        self._scan_databases()

    def _scan_databases(self):
        """Load every DB not loaded yet from ALL bible_versions folders (see
        config.data_dirs). The first folder wins on a name clash, so a user's
        copy next to the app overrides the bundled one. Returns the new names."""
        added = []
        for db_dir in data_dirs(BIBLE_DIR):
            for fname in sorted(os.listdir(db_dir)):
                if not fname.lower().endswith(('.sqlite3', '.sqlite', '.db')):
                    continue
                if os.path.splitext(fname)[0] in self.dbs:
                    continue
                try:
                    db = BibleDB(os.path.join(db_dir, fname))
                    self.dbs[db.name] = db
                    added.append(db.name)
                except Exception as e:
                    print(f"Error loading {fname}: {e}")
        return added

    def load_bethlehem(self):
        """Load KRV-with-Strong's + lexicons from the original_lang folder(s).
        Each file is looked up across every candidate folder (bundled + user)."""
        # The macOS build ships it as KRV_S.sdb (an ASCII name keeps the .app's
        # signature intact through a Finder copy); 개역한글S.sdb everywhere else.
        strongs_path = find_original_lang_file('개역한글S.sdb', 'KRV_S.sdb')
        if strongs_path:
            try:
                self.bethlehem_strongs = BethlehemDB(strongs_path)
            except Exception as e:
                print(f"개역한글S load error: {e}")
        nkrv_path = find_original_lang_file('개역개정S.sdb', 'NKRV_S.sdb')
        if nkrv_path:
            try:
                self.bethlehem_strongs_nkrv = BethlehemDB(nkrv_path)
            except Exception as e:
                print(f"개역개정S load error: {e}")
        wonjun_path = find_original_lang_file('원전분해.sdb')
        if wonjun_path:
            try:
                self.bethlehem_wonjun = BethlehemDB(wonjun_path)
            except Exception as e:
                print(f"원전분해 load error: {e}")
        for fname, attr in (('HebGrkKo.dct', 'lexicon_ko'),
                            ('HebGrkEn.dct', 'lexicon_en')):
            p = find_original_lang_file(fname)
            if p:
                try:
                    setattr(self, attr, Lexicon(p))
                except Exception as e:
                    print(f"{fname} load error: {e}")
        enko_path = find_original_lang_file('enko_dict.sqlite')
        if enko_path:
            try:
                from bibleclip.core.enko import EnKoDict
                self.enko = EnKoDict(enko_path)
            except Exception as e:
                print(f"enko_dict load error: {e}")

    def bethlehem_ready(self):
        return bool((self.bethlehem_strongs or self.bethlehem_strongs_nkrv)
                    and (self.lexicon_ko or self.lexicon_en))

    def _korean_strongs(self, source=None):
        """원전 분해에 쓸 한국어 Strong 역본: source == NKRV_STRONGS 면 개역개정S, 아니면 개역한글S.
        고른 쪽이 없으면 있는 쪽으로(둘 다 없으면 None)."""
        if source == self.NKRV_STRONGS:
            return self.bethlehem_strongs_nkrv or self.bethlehem_strongs
        return self.bethlehem_strongs or self.bethlehem_strongs_nkrv

    def refresh_databases(self):
        """Rescan the bible_versions folder for new DB files.

        Returns the list of newly loaded version names (so a UI can refresh its
        own version lists).
        """
        return self._scan_databases()

    _BIBLE_EXTS = ('.sqlite3', '.sqlite', '.db')
    _MAX_BIBLE_BYTES = 512 * 1024 * 1024   # one bible is ~5–50MB; caps a zip bomb

    def import_bible_files(self, paths):
        """Copy bible DB files — or the DBs inside .zip files — into the data
        folder's bible_versions/ and load them ([성경 파일 추가…], v1.2.1).

        Each one is checked before it is copied: it has to open as a bible
        (info/books/verses tables, with verses) and its name must not clash with
        a loaded version or a file already there (case-insensitively, as on the
        macOS/Windows file systems). Zip members are taken by their bare
        filename, so nothing is written outside the folder.
        Returns {'added': [{'name', 'display'}], 'errors': [{'file', 'code'}]},
        code = exists | invalid | empty_zip | read_error | copy_error."""
        import shutil
        import tempfile
        dest = os.path.join(BASE_DIR, BIBLE_DIR)
        os.makedirs(dest, exist_ok=True)
        taken = {n.casefold() for n in self.dbs}
        taken |= {os.path.splitext(f)[0].casefold() for f in os.listdir(dest)}
        errors = []
        tmp = tempfile.mkdtemp(prefix='bibleclip_add_')
        try:
            cands = []   # (filename, path on disk)
            for p in paths:
                label = os.path.basename(p)
                if label.lower().endswith('.zip'):
                    try:
                        found = self._extract_bibles(p, tmp)
                    except Exception:
                        errors.append({'file': label, 'code': 'read_error'})
                        continue
                    if not found:
                        errors.append({'file': label, 'code': 'empty_zip'})
                    cands += found
                else:
                    cands.append((label, p))
            for fname, src in cands:
                key = os.path.splitext(fname)[0].casefold()
                if key in taken:
                    errors.append({'file': fname, 'code': 'exists'})
                    continue
                if not fname.lower().endswith(self._BIBLE_EXTS) or not self._is_bible_db(src):
                    errors.append({'file': fname, 'code': 'invalid'})
                    continue
                try:
                    shutil.copyfile(src, os.path.join(dest, fname))
                except Exception:
                    errors.append({'file': fname, 'code': 'copy_error'})
                    continue
                taken.add(key)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        added = [{'name': n, 'display': self.dbs[n].display_name}
                 for n in self._scan_databases()]
        return {'added': added, 'errors': errors}

    def _extract_bibles(self, zip_path, tmp):
        """Pull the bible DB members out of a zip into fresh folders under tmp.
        [(filename, extracted path)]; bare names only (no zip-slip)."""
        import shutil
        import tempfile
        import zipfile
        out = []
        with zipfile.ZipFile(zip_path) as zf:
            for info in zf.infolist():
                if info.is_dir() or info.filename.startswith('__MACOSX/'):
                    continue
                base = info.filename.replace('\\', '/').rsplit('/', 1)[-1]
                if not (info.flag_bits & 0x800):   # no UTF-8 flag: Korean zips are cp949
                    try:
                        base = base.encode('cp437').decode('cp949')
                    except Exception:
                        pass
                if (not base or base.startswith('.') or os.sep in base or ':' in base
                        or not base.lower().endswith(self._BIBLE_EXTS)
                        or info.file_size > self._MAX_BIBLE_BYTES):
                    continue
                path = os.path.join(tempfile.mkdtemp(dir=tmp), base)
                with zf.open(info) as r, open(path, 'wb') as w:
                    shutil.copyfileobj(r, w)
                if os.path.getsize(path) <= self._MAX_BIBLE_BYTES:
                    out.append((base, path))
        return out

    @staticmethod
    def _is_bible_db(path):
        """Opens as a MyBible-style bible: info/books/verses tables, verses present."""
        import pathlib
        import sqlite3
        try:
            uri = pathlib.Path(path).absolute().as_uri() + '?mode=ro'
            conn = sqlite3.connect(uri, uri=True)
        except Exception:
            return False
        try:
            tables = {r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'")}
            if not {'info', 'books', 'verses'} <= tables:
                return False
            return conn.execute("SELECT 1 FROM verses LIMIT 1").fetchone() is not None
        except Exception:
            return False
        finally:
            conn.close()

    # ---- Settings ----

    def load_settings(self):
        """Load + validate settings from disk. UI concerns (window geometry)
        are left to the caller, which reads ``self.settings['geometry']``."""
        path = os.path.join(self.user_dir or BASE_DIR, SETTINGS_FILE)
        # One-time migration: if the new file doesn't exist yet but the legacy
        # autobible_settings.json does, read from it. The next save_settings
        # writes the new file; the legacy file is left untouched (rollback-safe).
        if not os.path.exists(path) and not self.user_dir:
            legacy = os.path.join(BASE_DIR, LEGACY_SETTINGS_FILE)
            if os.path.exists(legacy):
                path = legacy
        if os.path.exists(path):
            try:
                with open(path, 'r', encoding='utf-8') as f:
                    saved = json.load(f)
                for k, v in saved.items():
                    if k in self.settings:
                        self.settings[k] = v
                if 'tour_done' not in saved:
                    self.settings['tour_done'] = True
            except Exception:
                pass

        # Validate output_order. When empty (fresh install), default to a
        # Korean version so clipboard monitoring produces output immediately
        # instead of silently doing nothing.
        valid_order = [n for n in self.settings['output_order'] if n in self.dbs]
        if not valid_order and self.dbs:
            versions = list(self.dbs.keys())
            korean_pref = [v for v in ('KRV', 'NRKV', 'KNRSV') if v in versions]
            valid_order = [korean_pref[0] if korean_pref else versions[0]]
        self.settings['output_order'] = valid_order

        # Validate viewer_versions; default to KRV (or next-best Korean) when empty.
        valid_viewer = [n for n in self.settings.get('viewer_versions', []) if n in self.dbs]
        # Migration from v1.0.0: previous default was alphabetical ['KNRSV'].
        # If the saved choice is exactly that default and KRV is available, switch.
        if valid_viewer == ['KNRSV'] and 'KRV' in self.dbs:
            valid_viewer = ['KRV']
        if not valid_viewer and self.dbs:
            versions = list(self.dbs.keys())
            korean_pref = [v for v in ('KRV', 'NRKV', 'KNRSV') if v in versions]
            valid_viewer = [korean_pref[0] if korean_pref else versions[0]]
        self.settings['viewer_versions'] = valid_viewer

        # Validate viewer_version_order: must contain all loaded DBs in some order.
        saved_order = [n for n in self.settings.get('viewer_version_order', []) if n in self.dbs]
        for n in self.dbs:
            if n not in saved_order:
                saved_order.append(n)
        if not saved_order:
            saved_order = list(self.dbs.keys())
        self.settings['viewer_version_order'] = saved_order

        # Normalize the legacy 4-value book_name (long_ko/short_ko/long_en/
        # short_en) down to the 2-value form the v1.0.6 formatter actually uses
        # (each version renders its own native book name → only length matters).
        bn = str(self.settings.get('book_name', 'short_ko'))
        self.settings['book_name'] = 'long_ko' if bn.startswith('long') else 'short_ko'

        # Clamp font size. The cap MUST match set_font_size's 8–400 (v1.0.6 lifted
        # it for big-screen/방송 송출). It was left at 30 here, so any size >30 the
        # user saved was silently clamped back to 30 on the next launch — the
        # "글씨 크기가 재시작하면 되돌아온다" bug.
        try:
            self.settings['viewer_font_size'] = int(self.settings.get('viewer_font_size', 11))
        except (TypeError, ValueError):
            self.settings['viewer_font_size'] = 11
        self.settings['viewer_font_size'] = max(8, min(400, self.settings['viewer_font_size']))

    def save_settings(self):
        """Persist settings to disk. The caller is responsible for stamping any
        UI-only fields (e.g. ``settings['geometry']``) before calling."""
        path = os.path.join(self.user_dir or BASE_DIR, SETTINGS_FILE)
        try:
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(self.settings, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    # ---- Read API (UI-agnostic) ----

    def versions(self):
        """[{'name', 'display', 'lang'}] for every loaded version, in load order.
        lang = the DB's info.language as written ('' when the DB has none — the
        UI then guesses from the name's script); used to group version menus."""
        return [{'name': name, 'display': db.display_name,
                 'lang': str(db.info.get('language') or '').strip().lower()}
                for name, db in self.dbs.items()]

    def books(self, version):
        """[{'num', 'short', 'long'}] for one version (canonical book order)."""
        db = self.dbs.get(version)
        if not db:
            return []
        return [{'num': bn, 'short': short, 'long': long_}
                for bn, short, long_ in db.book_list]

    def primary_version(self):
        """Best default version: first checked viewer version, else first DB."""
        for n in self.settings.get('viewer_versions', []):
            if n in self.dbs:
                return n
        return next(iter(self.dbs), None)

    def book_aliases(self):
        """``{normalized_name: book_num}`` gathered from EVERY loaded version's own
        book list (short + long names). Lets the reference parser recognize a
        version's OWN abbreviations (e.g. ESV '1Ths', which isn't in the static
        English map) — and, as more language modules drop into bible_versions/,
        their book names too, with zero hardcoding. Built from whatever .SQLite3
        files are present and cached; auto-rebuilt when the loaded set changes."""
        names = frozenset(self.dbs)
        if getattr(self, '_alias_key', None) != names:
            amap = {}
            for db in self.dbs.values():
                for bn, short, long_ in getattr(db, 'book_list', []):
                    for nm in (short, long_):
                        k = Engine._norm_book(nm)
                        if k and k != '?' and k not in amap:
                            amap[k] = bn
            self._merge_alias_overrides(amap)
            self._book_aliases = amap
            self._alias_key = names
        return self._book_aliases

    def _merge_alias_overrides(self, amap):
        """Merge user fixes from ``bible_versions/aliases_override.json`` on top of
        the auto-built map (manual entries WIN). For odd DBs whose book names are
        wrong/blank, a human can map a name → a book number OR a known abbrev:

            { "1 Ths": "1thess",  "ルツ記": "ruth",  "創世記": 10 }

        Keys starting with '_' are treated as comments. Picked up on (re)build —
        i.e. after a restart or a DB rescan. Fail-soft: any error → no overrides."""
        overrides = self.load_alias_overrides()
        if not overrides:
            return
        from bibleclip.constants import ENGLISH_BOOK_MAP
        for raw, val in overrides.items():
            if not isinstance(raw, str) or raw.startswith('_'):
                continue
            key = Engine._norm_book(raw)
            if not key:
                continue
            # value: a book number, or a known name/abbrev to resolve to one.
            bn = None
            if isinstance(val, bool):
                bn = None
            elif isinstance(val, int):
                bn = val
            elif isinstance(val, str):
                v = val.strip()
                if v.isdigit():
                    bn = int(v)
                else:
                    vk = Engine._norm_book(v)
                    bn = amap.get(vk) or ENGLISH_BOOK_MAP.get(vk)
            if bn is not None:
                amap[key] = bn   # manual override wins

    def parse_reference(self, text):
        return Engine.parse_reference(text, self.book_aliases())

    # ---- User alias overrides (앱 내 약칭 관리 UI 백엔드) ----
    # The UI reads/writes the SAME bible_versions/aliases_override.json the
    # auto-built alias map merges (manual entries win). After any write we drop
    # the cache key so book_aliases() rebuilds with the new entry on next parse.

    # Valid alias: digits, if present, only as a LEADING run (1요, 1Jn) — a digit
    # in the middle/end is rejected (요1·벧1 would clash with chapter numbers in
    # "요1 5:4"). At least one letter (한글/라틴) is required.
    _ALIAS_RE = re.compile(r'^\d*\s*[가-힣A-Za-z][^\d]*$')

    def _alias_overrides_path(self):
        return os.path.join(resolve_data_dir(BIBLE_DIR), 'aliases_override.json')

    def load_alias_overrides(self):
        """The raw override dict from disk (fail-soft {})."""
        try:
            with open(self._alias_overrides_path(), 'r', encoding='utf-8') as f:
                d = json.load(f)
            return d if isinstance(d, dict) else {}
        except Exception:
            return {}

    def _write_alias_overrides(self, data):
        try:
            path = self._alias_overrides_path()
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            return True
        except Exception:
            return False

    def _resolve_override_value(self, val):
        """An override value (book number, or a name/abbrev to resolve) → book_num
        or None."""
        from bibleclip.constants import ENGLISH_BOOK_MAP
        if isinstance(val, bool):
            return None
        if isinstance(val, int):
            return val
        if isinstance(val, str):
            v = val.strip()
            if v.isdigit():
                return int(v)
            vk = Engine._norm_book(v)
            return self.book_aliases().get(vk) or ENGLISH_BOOK_MAP.get(vk)
        return None

    def list_alias_overrides(self):
        """User-defined aliases for the management UI:
        ``[{alias, book_num, book_name}]`` (comment keys '_…' skipped)."""
        out = []
        for k, v in self.load_alias_overrides().items():
            if not isinstance(k, str) or k.startswith('_'):
                continue
            bn = self._resolve_override_value(v)
            name = self._display_book_name(bn) if bn else None
            out.append({'alias': k, 'book_num': bn, 'book_name': name or '?'})
        return out

    def add_alias_override(self, alias, book_num):
        """Add/replace one alias → book mapping. Validates the number rule and the
        target book. Returns {ok} or {ok:False, error_code}."""
        alias = (alias or '').strip()
        if not alias or len(alias) > 20 or not self._ALIAS_RE.match(alias):
            return {'ok': False, 'error_code': 'alias.errFormat'}
        try:
            bn = int(book_num)
        except (TypeError, ValueError):
            return {'ok': False, 'error_code': 'alias.errBook'}
        if Engine._canon(bn) is None:
            return {'ok': False, 'error_code': 'alias.errBook'}
        data = self.load_alias_overrides()
        data[alias] = bn
        if not self._write_alias_overrides(data):
            return {'ok': False, 'error_code': 'alias.errWrite'}
        self._alias_key = None   # force book_aliases() rebuild
        return {'ok': True}

    def remove_alias_override(self, alias):
        """Delete one alias (exact, then normalized-match fallback). {ok}."""
        alias = (alias or '').strip()
        data = self.load_alias_overrides()
        removed = False
        if alias in data:
            del data[alias]
            removed = True
        else:
            nk = Engine._norm_book(alias)
            for k in list(data):
                if isinstance(k, str) and not k.startswith('_') and Engine._norm_book(k) == nk:
                    del data[k]
                    removed = True
        if removed:
            if not self._write_alias_overrides(data):
                return {'ok': False, 'error_code': 'alias.errWrite'}
            self._alias_key = None
        return {'ok': removed}

    def get_chapters(self, version, book_num):
        db = self.dbs.get(version)
        return db.get_chapters(book_num) if db else []

    def get_chapter(self, version, book_num, chapter):
        """Return [(verse, text), ...] for one chapter of one version."""
        db = self.dbs.get(version)
        return db.get_verses(book_num, chapter) if db else []

    def search(self, version, keyword):
        db = self.dbs.get(version)
        return db.search(keyword) if db else []

    def lookup_english(self, phrase):
        """영어공부 카드에서 누른 영어 구절의 영한 뜻풀이 — {'query', 'word', 'bible': [[한국어, 횟수]…],
        'general': [한국어…], 'source'} 또는 None(자료가 없거나 못 찾음). core/enko.py."""
        if self.enko is None or not self.enko.available:
            return None
        return self.enko.lookup(phrase)

    def lookup_strong(self, code, lang='ko'):
        """Raw lexicon entry (pseudo-HTML markup) for a Strong's code, or None.

        Rendering the markup is a UI concern (tk: original_lang.render_dict_html;
        web: a markup→HTML converter)."""
        lex = self.lexicon_en if lang == 'en' else self.lexicon_ko
        return lex.lookup(code) if lex else None

    def search_strong(self, code):
        """Reverse Strong's lookup over the Strong-tagged KRV (개역한글S): every
        verse whose original text carries `code` ('H3068'/'G26'). Returns
        [{book_num, chapter, verse, text}] with clean (tag-stripped) Korean text,
        or [] when the tagged bible isn't loaded. Copyright-clean (KRV + PD
        Strong's numbering only) — the basis of the original-language search."""
        src = self._korean_strongs()
        if not src or not code:
            return []
        return [{'book_num': ob, 'chapter': ch, 'verse': v,
                 'text': strip_korean_strongs(bt)}
                for ob, ch, v, bt in src.search_by_strong(code)]

    def interlinear(self, book_num, chapter, version=None):
        """[(verse, [(word, code), ...]), ...] for one chapter.

        Default source is the Strong's-tagged KRV (개역한글S). When `version` names
        a loaded bible that carries inline Strong's numbers (KJV+ → strong_numbers
        flag), the breakdown is built from THAT version's own English words instead
        — identical shape, so the 원전 분해 card and dict routing stay version-
        agnostic. The H/G prefix for KJV+ comes from the testament (parse_english_
        strongs), matching the codes in HebGrkEn/Ko.dct.
        `version` == NKRV_STRONGS ('개역개정S') → 개역개정S.sdb 의 개역개정 단어로(있을 때)."""
        db = self.dbs.get(version) if version else None
        if db is not None and getattr(db, 'has_strongs', False):
            return [(verse, parse_english_strongs(raw, book_num))
                    for verse, raw in db.get_chapter_raw(book_num, chapter)]
        src = self._korean_strongs(version)
        if not src:
            return []
        return [(verse, parse_korean_strongs(btext))
                for verse, btext in src.get_chapter_verses(book_num, chapter)]

    def morphology(self, code, book_num, chapter, verse):
        """Morphological analysis entries for one Strong's code in one verse,
        from 원전분해.sdb: [{'lemma','translit','pos','gloss'}, ...] (possibly
        empty when the data isn't loaded or the word isn't present)."""
        if not (self.bethlehem_wonjun and verse and book_num):
            return []
        try:
            rows = self.bethlehem_wonjun.get_chapter_verses(book_num, chapter)
        except Exception:
            return []
        btext = next((t for vn, t in rows if vn == verse), None)
        if not btext:
            return []
        return [{'lemma': w['lemma'], 'translit': w['translit'],
                 'pos': w['pos'], 'gloss': w['gloss']}
                for w in parse_wonjun_verse(btext) if w['code'] == code]

    # ---- 영한 끊어 읽기 (bibleclip/core/study.py) ----

    # 한국어 쪽: (본문 역본 키, Strong 역본 속성, 화면 이름). 본문과 Strong 역본이 둘 다 있어야 쓴다.
    STUDY_KO = (('NRKV', 'bethlehem_strongs_nkrv', '개역개정'),
                ('KRV', 'bethlehem_strongs', '개역한글'))

    def study_sources(self):
        """{'en': [{name, display}], 'ko': [{name, display}]} — 영어는 Strong 번호가 붙은 영어 역본
        (BSB 를 앞에), 한국어는 본문 + Strong 역본이 함께 있는 것(개역개정 → 개역한글)."""
        en = [n for n, db in self.dbs.items()
              if getattr(db, 'has_strongs', False) and getattr(db, 'language', '') == 'en']
        en.sort(key=lambda n: (n != 'BSB', n))
        ko = [{'name': key, 'display': label} for key, attr, label in self.STUDY_KO
              if key in self.dbs and getattr(self, attr, None) is not None]
        return {'en': [{'name': n, 'display': n} for n in en], 'ko': ko}

    def study_table(self, en, ko):
        """미리 계산한 의미 덩어리 표(core/study_chunks.py) — original_lang/study_chunks_<en>_<ko>.sqlite
        (예: study_chunks_BSB_KRV.sqlite)가 있으면 StudyChunks, 없으면 None. 한 번 찾으면 기억한다."""
        cache = self.__dict__.setdefault('_study_tables', {})
        if (en, ko) not in cache:
            from bibleclip.core.study_chunks import StudyChunks
            from bibleclip.data.original_lang import find_original_lang_file
            t = StudyChunks(find_original_lang_file(f'study_chunks_{en}_{ko}.sqlite'))
            cache[(en, ko)] = t if t.available and t.info.get('en') == en and t.info.get('ko') == ko else None
        return cache[(en, ko)]

    def study_chapter(self, book_num, chapter, en=None, ko=None, fine=True, chunk=False):
        """한 장의 끊어 읽기: [{'n': 절, 'chunks': [{'en': [[낱말, code]…], 'ko': [[조각, code, 띄움]…]}…]}]
        (core/study.align_units). chunk=True 면 미리 계산한 의미 덩어리 표가 있을 때 그것을(없으면 낱말 단위).
        en/ko 를 안 주거나 없는 이름이면 study_sources 의 첫 것. 쓸 수 있는 짝이 없으면 []."""
        from bibleclip.core.study import align_units
        from bibleclip.data.original_lang import parse_english_strongs, parse_korean_strongs
        src = self.study_sources()
        en_names = [x['name'] for x in src['en']]
        ko_names = [x['name'] for x in src['ko']]
        if not en_names or not ko_names:
            return []
        en = en if en in en_names else en_names[0]
        ko = ko if ko in ko_names else ko_names[0]
        if chunk:
            t = self.study_table(en, ko)
            got = t.chapter(book_num, chapter) if t else None
            if got is not None:
                return [{'n': v, 'chunks': got[v]} for v in sorted(got)]
        attr = next(a for k, a, _ in self.STUDY_KO if k == ko)
        sdb = getattr(self, attr)
        ko_text = dict(self.dbs[ko].get_verses(book_num, chapter))
        ko_pieces = {v: parse_korean_strongs(t) for v, t in sdb.get_chapter_verses(book_num, chapter)}
        out = []
        for v, raw in self.dbs[en].get_chapter_raw(book_num, chapter):
            chunks = align_units(parse_english_strongs(raw, book_num), ko_text.get(v, ''),
                                 ko_pieces.get(v, []), fine=fine)
            out.append({'n': v, 'chunks': chunks})
        return out

    # ---- Reference → output pipeline ----

    def build_output(self, text):
        """Turn clipboard text into a structured result, or None.

        Returns one of:
          {'kind': 'keyword', 'keyword': str}
          {'kind': 'reference', 'book_num', 'chapter', 'verses', 'short_name',
           'text' (multi-version formatted string), 'n_parts'}
          None  — no reference matched, or matched but no loaded version had it.
        """
        text = (text or '').strip()
        if not text:
            return None

        if text.startswith('#'):
            keyword = text[1:].strip()
            if keyword:
                return {'kind': 'keyword', 'keyword': keyword}
            return None

        refs = Engine.parse_reference(text, self.book_aliases())
        if not refs:
            return None
        book_num, short_name, long_name, chapter, verses = refs[0]

        text_out, n_parts = self.format_reference(book_num, chapter, verses)
        if not text_out:
            return None
        # 토스트/활동로그 라벨은 주 출력 역본의 *자기* 책이름으로(본문과 일치). 영어
        # 역본이면 'Ruth'처럼 나오고, 파서가 돌려준 한국어 정식맵 값은 폴백으로만 쓴다.
        display_name = self._display_book_name(book_num) or short_name
        return {
            'kind': 'reference',
            'book_num': book_num,
            'chapter': chapter,
            'verses': verses,
            'short_name': display_name,
            'text': text_out,
            'n_parts': n_parts,
        }

    def _display_book_name(self, book_num, order=None):
        """Book name for toast/log labels — taken from the PRIMARY version of
        ``order`` (defaults to the configured ``output_order``) so it matches the
        copied text's language (ESV → 'Ruth', not the parser's canonical Korean).
        Honors the 정식/약칭 (long/short) setting. A caller that copied with an
        explicit version set (the viewer's manual copy) passes that order so the
        label's version matches the text it produced. None when no version
        supplies a usable name."""
        if order is None:
            order = self.settings.get('output_order') or []
        primary = order[0] if order else self.primary_version()
        db = self.dbs.get(primary)
        if db and book_num in db.books:
            short, long_ = db.books[book_num]
            name = long_ if str(self.settings.get('book_name', 'short')).startswith('long') else short
            if name and name != '?':
                return name
        return None

    def format_reference(self, book_num, chapter, verses, order=None):
        """Format one reference across a list of versions.

        ``order`` defaults to the configured ``output_order`` (clipboard
        output); callers may pass an explicit list (e.g. the viewer's versions
        for manual copy). ``verses`` may be a list or empty/None for the whole
        chapter. Returns ``(text, n_parts)`` — ``('', 0)`` when nothing matched."""
        if order is None:
            order = self.settings.get('output_order') or []
        if not order:
            return '', 0
        s = self.settings
        fmt = Formatter(s, self.dbs)
        # Gather valid (db, verse_data) columns in the given order.
        cols = []
        for ver_name in order:
            db = self.dbs.get(ver_name)
            if db is None or book_num not in db.books:
                continue
            if verses:
                verse_data = [(v, db.get_verse_text(book_num, chapter, v)) for v in verses]
            else:
                verse_data = db.get_verses(book_num, chapter)
            verse_data = [(v, t) for v, t in verse_data if t]
            if verse_data:
                cols.append((db, verse_data))
        if not cols:
            return '', 0

        # FEAT-05 병렬 복사 부스터: 커스텀 템플릿이 둘째 역본 태그({content2}/{version2})를
        # 쓰고 역본이 2개 이상이면, 앞 두 역본을 ONE 블록으로 결합(한/영 한 세트). 그 외엔
        # 기존 역본별 블록(\n\n join) 그대로.
        template = (s.get('custom_format_template') or '')
        if (s.get('custom_format_enabled') and template.strip()
                and ('{content2}' in template or '{version2}' in template)
                and len(cols) >= 2):
            return fmt.format_parallel(book_num, chapter, cols[0], cols[1]), 2

        parts = []
        for db, verse_data in cols:
            actual_verses = [v for v, _ in verse_data]
            result = fmt.format_version_output(db, book_num, chapter, actual_verses, verse_data)
            if result:
                parts.append(result)
        if not parts:
            return '', 0
        return '\n\n'.join(parts), len(parts)

    # ---- Clipboard monitoring ----

    def start_monitoring(self, read_fn, write_fn, on_reference, on_keyword):
        self.stop_monitoring()
        interval = (self.settings.get('poll_interval')
                    or ClipboardMonitor.POLL_INTERVAL)
        self._monitor = ClipboardMonitor(read_fn, write_fn, self.build_output,
                                         on_reference, on_keyword,
                                         poll_interval=interval)
        self._monitor.start()

    def stop_monitoring(self):
        if self._monitor is not None:
            self._monitor.stop()
            self._monitor = None

    def set_poll_interval(self, seconds):
        """Re-tune a running monitor's polling interval (no restart needed)."""
        if self._monitor is not None:
            self._monitor.poll_interval = seconds

    def notify_clipboard_written(self, text):
        """Tell an active monitor that `text` was just placed on the clipboard
        by other code, so it isn't re-detected as fresh input."""
        if self._monitor is not None:
            self._monitor.last = text
