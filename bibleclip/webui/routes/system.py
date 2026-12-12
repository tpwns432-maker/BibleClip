"""System / app-plumbing bridge routes: bootstrap payload, persisted UI prefs,
the ⚙ app settings, GitHub update check + 패치노트 modal + in-place self-update,
and the 출력 설정 (output format) surface.

Mixed into webui.api.Api. Uses ``self.lib``, ``self._push``, ``self._update``,
and ``self._window``. Clipboard monitoring stays on the base Api.
"""
import os
import re
import sys
import json
import threading
import tempfile
import subprocess
import webbrowser

from bibleclip import i18n
from bibleclip.config import (
    __version__, RELEASES_PAGE_URL, IS_WINDOWS, get_base_dir, get_resource_dir,
    get_app_dir, GITHUB_OWNER, GITHUB_REPO, BIBLE_DIR,
)
from bibleclip.update import fetch_latest_release, parse_version
from bibleclip.core.installer import (
    download_file, stage_payload, write_windows_bat, write_mac_sh,
)

REPO_HOME_URL = f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}"


class SystemRoutes:
    # ---- Bootstrap ----

    def get_initial(self):
        """Everything the UI needs on load, in one round-trip."""
        # First successful bridge call = the local HTTP page loaded and JS+bridge
        # work. Signals the startup connection watchdog (webui.app) to stand down.
        try:
            self._booted.set()
        except Exception:
            pass
        primary = self.lib.primary_version()
        s = self.lib.settings
        last_book = s.get('last_book_num')
        last_chapter = s.get('last_chapter')
        # Fall back to the first available book/chapter of the primary version.
        books = self.lib.books(primary) if primary else []
        if not (last_book and any(b['num'] == last_book for b in books)):
            last_book = books[0]['num'] if books else None
            last_chapter = None
        if last_book is not None and not last_chapter:
            chs = self.lib.get_chapters(primary, last_book)
            last_chapter = chs[0] if chs else 1
        return {
            'versions': self.lib.versions(),
            'primary': primary,
            'viewer': list(self.lib.settings.get('viewer_versions', [])),
            'books': books,
            'last': {'version': primary, 'book': last_book, 'chapter': last_chapter},
            'dark_mode': bool(s.get('dark_mode')),
            'theme': s.get('theme') if s.get('theme') in self._THEMES else '',
            'custom_theme': self._clean_custom_theme(s.get('custom_theme')),
            'font_size': int(s.get('viewer_font_size', 11)),
            'auto_update_check': bool(s.get('auto_update_check', True)),
            'lex_lang': 'en' if s.get('lex_lang') == 'en' else 'ko',
            'ui_lang': s.get('ui_lang') or 'ko',  # i18n: front-end syncs on boot
            'reading_font': s.get('reading_font') or '',
            'subtitle_preset': s.get('subtitle_preset') or 'green',
            'show_help': bool(s.get('show_help', True)),
            # Which original-language dictionaries are installed (user-supplied
            # modules in original_lang/). When both are false the UI guides the
            # user to add a module instead of showing an empty lexicon panel.
            'lex': {'ko': self.lib.lexicon_ko is not None,
                    'en': self.lib.lexicon_en is not None},
            # 원전 분해(interlinear) 소스 후보. 한국어 개역한글S(로드 시 항상; name=''
            # = 기본)와 inline Strong's 영어 역본(KJV+ 등)을 나열한다. 프론트는 UI
            # 언어에 맞춰 기본을 고르고(영어→KJV+), 사용자가 자유롭게 바꿀 수 있다.
            'interlin_sources': self._interlin_sources(),
            'study_sources': self.lib.study_sources(),   # 영한 끊어 읽기 {en, ko}
            # 영어공부 영한 뜻풀이(original_lang/enko_dict.sqlite)가 있으면 사전 카드에 '성경 속 번역 · 일반 뜻'
            'enko': bool(getattr(self.lib, 'enko', None) is not None and self.lib.enko.available),
            # Business guard (Phase 1): premium unlocks multi-card, the chapter
            # shortcut, and notes/badge. Default True until a licensing backend
            # writes userdata/config.json with {"is_premium": false}.
            'is_premium': bool(getattr(self.lib, 'is_premium', True)),
            'search_click_navigates': bool(s.get('search_click_navigates', False)),
            'auto_copy_top_result': bool(s.get('auto_copy_top_result', False)),
            'search_sort': self._search_sort(),
            # v1.1.11 검색어 유의어 확장 (고어↔현대어). 프론트는 확장 발생 시 검색
            # 결과 메타 줄에 '유의어 확장: 이집트→애굽'을 덧붙여 이유를 밝힌다.
            'search_synonyms': bool(s.get('search_synonyms', True)),
            # v1.1.6 본문 보기 모드 (절별 대조 'interleave' / 병렬 독서 'split').
            'view_mode': 'split' if s.get('view_mode') == 'split' else 'interleave',
            # Persisted modular-card layout (None until the web UI saves one; the
            # front-end builds a sensible default when this is null).
            'web_cards_layout': s.get('web_cards_layout'),
            # v1.2.1 첫 실행 안내(tour.js) — False 면 부팅 시 자동 시작.
            'tour_done': bool(s.get('tour_done')),
            # v1.2.4 새 기능 안내를 본 버전 — 지금 버전과 다르고 안내가 있으면 업데이트 뒤 한 번 뜬다.
            'whatsnew_seen': str(s.get('whatsnew_seen') or ''),
            # 설교 장바구니 — restored on boot (FEAT-08). Backend-persisted so it
            # survives the random loopback port that orphaned localStorage.
            'cart': self.lib.cart.all(),
            'version': __version__,
        }

    def _interlin_sources(self):
        """원전 분해 소스 목록: [{name, display, lang}]. name='' = 한국어 개역한글S
        (기본), 개역개정S(넣었을 때). inline Strong's 플래그가 켜진 영어 역본(KJV+ 등)을 뒤에 잇는다."""
        out = []
        if self.lib.bethlehem_strongs is not None:
            out.append({'name': '', 'display': '개역한글S', 'lang': 'ko'})
        if getattr(self.lib, 'bethlehem_strongs_nkrv', None) is not None:
            # 개역개정S.sdb 를 넣었을 때만(저작권 자료라 앱에 없음). 개역한글S 가 없으면 이것만 뜬다.
            out.append({'name': self.lib.NKRV_STRONGS, 'display': '개역개정S', 'lang': 'ko'})
        for name, db in self.lib.dbs.items():
            if getattr(db, 'has_strongs', False):
                out.append({'name': name, 'display': name,
                            'lang': getattr(db, 'language', 'en') or 'en'})
        return out

    def save_cards_layout(self, layout):
        """Persist the web viewer's card layout (a JSON-serializable list of card
        descriptors). Thin convenience wrapper over set_app_setting so the front-
        end can call ``api.save_cards_layout(layout)`` directly. Returns {ok}."""
        return self.set_app_setting('web_cards_layout', layout)

    def get_locale(self, lang):
        """UI string table for ``lang``, for the front-end's i18n.js.

        The front-end runs from file://, where WebView2 blocks fetch() of local
        JSON — so the bridge hands JS the dict (i18n.js registers it). Returns {}
        on any failure (the front-end then falls back to the authored Korean
        text).

        Single source of truth: delegates to ``i18n._table`` — the SAME cached
        loader the Python-rendered surfaces (kill-switch page, dict popups,
        preview) use — so the front-end and backend never load/validate the
        locale files differently. ``lang`` is still validated to a short locale
        code here so it can't escape the locales/ dir."""
        import re
        if not isinstance(lang, str) or not re.fullmatch(
                r'[a-z]{2,3}(?:-[A-Za-z]{2,4})?', lang):
            return {}
        return i18n._table(lang)

    # ---- Reading fonts: bundled built-ins + user 'fonts' folder ----

    _FONT_EXTS = ('.ttf', '.otf', '.woff2', '.woff')

    # Bundled font files are named in ASCII (v1.2.1): a Korean filename inside the
    # macOS .app broke its signature once Finder copied it (the name is re-encoded
    # as NFD). The menu label — and the family saved as reading_font — stays Korean.
    _BUILTIN_FAMILY = {'NanumGothic': '나눔고딕', 'NanumMyeongjo': '나눔명조'}

    def _builtin_fonts_dir(self):
        """Bundled reading fonts shipped inside web/ (rides along the --add-data
        'web' bundle on every platform). 나눔고딕/나눔명조 (OFL, copyright-free)."""
        return os.path.join(get_resource_dir(), 'web', 'fonts', 'reading')

    def _user_fonts_dir(self):
        """User-dropped reading fonts (the same folder 'Open data folder' reveals,
        alongside bible_versions/)."""
        return os.path.join(get_base_dir(), 'fonts')

    def list_fonts(self):
        """Selectable reading fonts: bundled built-ins (나눔고딕/나눔명조) first, then
        the user's own .ttf/.otf/.woff2/.woff in the data 'fonts' folder. The
        family name is the filename stem (so a Korean filename → a Korean menu
        label). Names only — bytes are fetched on demand via get_font."""
        out, seen = [], set()
        for d, builtin in ((self._builtin_fonts_dir(), True),
                           (self._user_fonts_dir(), False)):
            try:
                names = sorted(os.listdir(d))
            except Exception:
                continue
            for f in names:
                if os.path.splitext(f)[1].lower() not in self._FONT_EXTS:
                    continue
                fam = os.path.splitext(f)[0]
                if builtin:
                    fam = self._BUILTIN_FAMILY.get(fam, fam)
                if fam in seen:
                    continue
                seen.add(fam)
                out.append({'family': fam, 'file': f, 'builtin': builtin})
        return out

    def get_font(self, file):
        """Base64 bytes for one font file so JS can inject a dynamic @font-face
        (a file:// page can't reliably @font-face an arbitrary local path). The
        name is validated to a bare filename; searched in the bundled built-in
        folder first, then the user fonts folder. Returns {'b64','mime'} or None."""
        import base64
        if not isinstance(file, str) or '/' in file or '\\' in file or '..' in file:
            return None
        ext = os.path.splitext(file)[1].lower()
        mime = {'.ttf': 'font/ttf', '.otf': 'font/otf',
                '.woff2': 'font/woff2', '.woff': 'font/woff'}.get(ext)
        if not mime:
            return None
        for d in (self._builtin_fonts_dir(), self._user_fonts_dir()):
            try:
                with open(os.path.join(d, file), 'rb') as fh:
                    data = fh.read()
                return {'b64': base64.b64encode(data).decode('ascii'), 'mime': mime}
            except Exception:
                continue
        return None

    # ---- UI preferences (persisted; shared with the desktop app) ----

    def set_dark_mode(self, on):
        self.lib.settings['dark_mode'] = bool(on)
        self.lib.settings['theme'] = 'dark' if on else 'light'
        self.lib.save_settings()
        self._broadcast_subtitle_style()
        return {'ok': True}

    # 색 테마 (docs/CUSTOM_THEME_PLAN.md). 이름·바탕은 web/js/theme.js 의 ORDER·PRESETS 와 같이.
    _THEMES = {'light', 'dark', 'paper', 'sage', 'navy', 'black', 'custom'}
    _DARK_THEMES = {'dark', 'navy', 'black'}
    # web/js/theme.js PRESETS 와 같은 기준 색(자막 창 '앱 테마' 배색이 쓴다).
    _THEME_SEEDS = {
        'light': ('#faf9fc', '#241d33', '#6d4dff'),
        'dark': ('#0f0b1a', '#ece9f5', '#6d4dff'),
        'paper': ('#f3ebdc', '#3a2e22', '#9b5b2c'),
        'sage': ('#edf2ec', '#1f2a22', '#2e7a52'),
        'navy': ('#0e1729', '#e3e9f4', '#5b9bff'),
        'black': ('#000000', '#e6e6e6', '#8e7cff'),
    }

    def _theme_colors(self):
        """지금 앱 테마의 {bg, fg, ref}. 테마를 고른 적 없으면 dark_mode 로 라이트/다크."""
        s = self.lib.settings
        t = s.get('theme') or ('dark' if s.get('dark_mode') else 'light')
        if t == 'custom':
            c = self._clean_custom_theme(s.get('custom_theme'))
            if c:
                return {'bg': c['bg'], 'fg': c['text'], 'ref': c['accent']}
            t = 'light'
        bg, fg, ref = self._THEME_SEEDS.get(t, self._THEME_SEEDS['light'])
        return {'bg': bg, 'fg': fg, 'ref': ref}
    _HEX = re.compile(r'^#[0-9a-fA-F]{6}$')

    @classmethod
    def _clean_custom_theme(cls, v):
        """{'base','bg','text','accent'} 를 검사해 소문자로. 틀리면 None."""
        if not isinstance(v, dict) or v.get('base') not in ('light', 'dark'):
            return None
        out = {'base': v['base']}
        for k in ('bg', 'text', 'accent'):
            c = v.get(k)
            if not isinstance(c, str) or not cls._HEX.match(c):
                return None
            out[k] = c.lower()
        return out

    def _sync_dark_mode(self):
        """theme 의 바탕을 dark_mode 에도 — 이전 버전·사전 창이 이 값만 본다."""
        s = self.lib.settings
        t = s.get('theme')
        if t == 'custom':
            c = self._clean_custom_theme(s.get('custom_theme'))
            if c:
                s['dark_mode'] = c['base'] == 'dark'
        elif t in self._THEMES:
            s['dark_mode'] = t in self._DARK_THEMES

    def set_font_size(self, size):
        try:
            size = int(size)
        except (TypeError, ValueError):
            size = 11
        size = max(8, min(400, size))   # Max 제한 해제(대형 스크린/방송 송출용)
        self.lib.settings['viewer_font_size'] = size
        self.lib.save_settings()
        return size

    def refresh_databases(self):
        """Rescan the bible_versions folder for newly added DB files (no restart
        needed). Returns {added:[names], versions:[...]} for the UI to refresh."""
        added = self.lib.refresh_databases()
        return {'added': added, 'versions': self.lib.versions()}

    _BIBLE_FILE_TYPES = ('Bible (*.SQLite3;*.sqlite3;*.sqlite;*.db;*.zip)', 'All files (*.*)')

    def add_bible_files(self):
        """[성경 파일 추가…]: pick .SQLite3 files (or zips holding them) in the
        native Open dialog, copy them into the data folder's bible_versions/ and
        load them. Returns {ok, added:[{name, display}], errors:[{file, code}],
        versions} — or {ok:False, error:'cancelled'|...} without a pick."""
        if self._window is None:
            return {'ok': False, 'error': 'no window'}
        try:
            import webview  # lazy: keep api.py headless-importable
            picked = self._window.create_file_dialog(
                webview.OPEN_DIALOG, allow_multiple=True, file_types=self._BIBLE_FILE_TYPES)
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        if isinstance(picked, str):
            picked = [picked]
        paths = [p for p in (picked or []) if p]
        if not paths:
            return {'ok': False, 'error': 'cancelled'}
        res = self.lib.import_bible_files(paths)
        res['versions'] = self.lib.versions()
        res['ok'] = True
        return res

    def open_bible_folder(self):
        """[성경 폴더 열기]: the data folder's bible_versions/, created if missing."""
        path = os.path.join(get_base_dir(), BIBLE_DIR)
        try:
            os.makedirs(path, exist_ok=True)
        except Exception:
            return {'ok': False}
        return self._reveal(path)

    # ---- App-wide settings (the gear ⚙ window — distinct from 출력 설정) ----

    # Whitelisted app settings. Enums carry allowed values; None = boolean;
    # 'poll_interval' is a float clamped on write.
    _APP_KEYS = {
        'auto_update_check': None,
        'search_click_navigates': None,
        'auto_copy_top_result': None,   # 검색 시 최고 점수 결과를 클립보드에 자동 복사
        'search_synonyms': None,        # v1.1.11 검색어 유의어 확장(고어↔현대어)
        # 검색 결과 정렬(화면이 계산 — docs/SEARCH_SORT_PLAN.md). 고른 것을 기억한다.
        'search_sort': {'rank', 'bible', 'freq', 'short', 'orig'},
        'lex_lang': {'ko', 'en'},
        # UI 표시 언어 (i18n). 프론트가 전환 시 기록 → Python-렌더 표면(킬스위치·사전
        # 팝업·미리보기)이 같은 언어로 출력. 새 언어 추가 시 프론트 SUPPORTED 와 동반 확장.
        'ui_lang': {'ko', 'en'},
        # v1.1.6 본문 보기 모드 (view-only): 절별 대조 / 병렬 독서 좌우 컬럼.
        'view_mode': {'interleave', 'split'},
        'reading_font': 'any',   # 읽기 글꼴 family 이름('' = 기본 Pretendard)
        # v1.2.0 자막 창 배색. 값이 바뀌면 자막 창에도 즉시 밀어야 하므로
        # set_app_setting 이 _broadcast_subtitle_style 을 부른다.
        'subtitle_preset': {'green', 'navy', 'black', 'white', 'theme'},
        'poll_interval': 'float',
        # The web card layout is an opaque, front-end-owned blob (a list of card
        # descriptors). 'any' = store whatever JSON-serializable value JS sends,
        # no server-side validation. None clears it back to the default.
        'web_cards_layout': 'any',
        'tour_done': None,       # v1.2.1 첫 실행 안내를 끝까지 보거나 건너뛰면 True
        'whatsnew_seen': 'any',  # v1.2.4 새 기능 안내를 본 버전 문자열
        'show_help': None,       # v1.2.8 버튼 옆 ? 도움말 표시(기본 켬)
        'theme': _THEMES,        # 색 테마 — 저장하면 dark_mode 도 바탕에 맞춘다
        'custom_theme': 'theme_colors',
    }

    def _search_sort(self):
        v = self.lib.settings.get('search_sort')
        return v if v in self._APP_KEYS['search_sort'] else 'rank'

    def get_app_settings(self):
        """Everything the ⚙ settings window shows."""
        s = self.lib.settings
        return {
            'auto_update_check': bool(s.get('auto_update_check', True)),
            'search_click_navigates': bool(s.get('search_click_navigates', False)),
            'lex_lang': 'en' if s.get('lex_lang') == 'en' else 'ko',
            'ui_lang': s.get('ui_lang') or 'ko',
            'reading_font': s.get('reading_font') or '',
            'subtitle_preset': s.get('subtitle_preset') or 'green',
            'poll_interval': float(s.get('poll_interval', 0.5) or 0.5),
            'auto_copy_top_result': bool(s.get('auto_copy_top_result', False)),
            'search_sort': self._search_sort(),
            'search_synonyms': bool(s.get('search_synonyms', True)),
            'view_mode': 'split' if s.get('view_mode') == 'split' else 'interleave',
            'show_help': bool(s.get('show_help', True)),
            'web_cards_layout': s.get('web_cards_layout'),
            'version': __version__,
            'repo_url': REPO_HOME_URL,
        }

    def set_app_setting(self, key, value):
        """Update one whitelisted app setting and persist. A poll-interval change
        is also applied to a running monitor live. Returns {ok, value}."""
        if key not in self._APP_KEYS:
            return {'ok': False, 'error': f'unknown key: {key}'}
        spec = self._APP_KEYS[key]
        if spec == 'float':
            try:
                value = float(value)
            except (TypeError, ValueError):
                value = 0.5
            value = round(max(0.1, min(2.0, value)), 2)
        elif spec == 'any':
            # Stored verbatim — must be JSON-serializable so it survives a
            # save/load round-trip; reject anything that isn't.
            try:
                json.dumps(value)
            except (TypeError, ValueError):
                return {'ok': False, 'error': f'value for {key} is not JSON-serializable'}
        elif spec == 'theme_colors':
            value = self._clean_custom_theme(value)
            if value is None:
                return {'ok': False, 'error': 'invalid value for custom_theme'}
        elif spec is None:
            value = bool(value)
        elif value not in spec:
            return {'ok': False, 'error': f'invalid value for {key}: {value!r}'}
        self.lib.settings[key] = value
        if key in ('theme', 'custom_theme'):
            self._sync_dark_mode()
        self.lib.save_settings()
        if key == 'poll_interval':
            self.lib.set_poll_interval(value)
        # 자막 창의 겉모습에 영향을 주는 설정이면 그 창에도 즉시 밀어준다.
        # (자막 창은 자체완결이라 설정 변경을 스스로 알 수 없다.)
        if key in ('subtitle_preset', 'reading_font', 'theme', 'custom_theme'):
            self._broadcast_subtitle_style()
        return {'ok': True, 'value': value}

    def reset_settings(self):
        """Restore every setting to its default (the "설정 초기화" button). The
        front-end reloads afterwards to re-read the fresh state."""
        self.lib.settings = dict(self.lib.DEFAULT_SETTINGS)
        self.lib.save_settings()
        return {'ok': True}

    def open_data_folder(self):
        """Open the folder that holds bible_versions/original_lang in the OS file
        manager (so the user can drop in new .db files)."""
        return self._reveal(get_base_dir())

    def _reveal(self, path):
        try:
            if IS_WINDOWS:
                os.startfile(path)  # noqa: S606 - user-initiated
            elif sys.platform == 'darwin':
                subprocess.Popen(['open', path])
            else:
                subprocess.Popen(['xdg-open', path])
            return {'ok': True}
        except Exception:
            return {'ok': False}

    def open_github(self):
        try:
            webbrowser.open(REPO_HOME_URL)
            return {'ok': True}
        except Exception:
            return {'ok': False}

    # ---- Update check (GitHub releases) ----

    def check_update(self):
        """Check GitHub for a newer release. Returns {ok, has_update, current,
        latest, notes, url, skipped} or {ok:False, error}. (Download/install of
        a frozen build is deferred to packaging — see HANDOFF.)"""
        info, error = fetch_latest_release()
        if error or not info:
            # Front-end translates via t(error_code); 'error' kept as ko fallback.
            return {'ok': False, 'error_code': 'err.update_no_response',
                    'error': error or '응답 없음'}
        self._update = info  # remembered for install_update()
        has = parse_version(info['version']) > parse_version(__version__)
        # Soft forced-update (Phase 4): when below the manifest's recommend_version
        # the UI shows a non-dismissible modal (but the app still runs — the hard
        # block is the kill switch's min_version). Fail-open.
        mandatory = False
        if has:
            try:
                from bibleclip.killswitch import recommended_version
                rec = recommended_version()
                if rec and parse_version(__version__) < parse_version(rec):
                    mandatory = True
            except Exception:
                mandatory = False
        return {
            'ok': True, 'has_update': has, 'mandatory': mandatory,
            'current': __version__, 'latest': info['version'],
            'notes': info.get('body') or '', 'url': info.get('download_url') or '',
            'skipped': self.lib.settings.get('skip_update_version') == info['version'],
        }

    # ---- 패치노트 (first-run-after-update modal, Phase 4) ----

    def _version_changes(self):
        # Bundled copy first (v1.2.1~ it ships inside the app, so it always matches
        # the running version — a macOS user drags only the .app out of the DMG).
        # A copy next to the program is the fallback for older layouts.
        import json
        found = {}
        for root in (get_resource_dir(), get_app_dir()):
            try:
                with open(os.path.join(root, 'version_changes.json'), 'r',
                          encoding='utf-8') as f:
                    d = json.load(f)
            except Exception:
                continue
            if isinstance(d, dict):
                if __version__ in d:
                    return d
                found = found or d
        return found

    def get_patch_notes(self):
        """The current version's patch notes + whether to show the modal: shown
        once after an update unless this version was dismissed with '다시 보지
        않기'. {version, notes:[...], show}."""
        notes = self._version_changes().get(__version__, [])
        seen = self.lib.settings.get('seen_version')
        dismissed = self.lib.settings.get('dismissed_patches') or []
        show = bool(notes) and __version__ != seen and __version__ not in dismissed
        return {'version': __version__, 'notes': notes, 'show': show}

    def dismiss_patch(self, forever=False):
        """Acknowledge the patch modal. `forever` also adds this version to the
        '다시 보지 않기' list so it never reappears."""
        self.lib.settings['seen_version'] = __version__
        if forever:
            lst = list(self.lib.settings.get('dismissed_patches') or [])
            if __version__ not in lst:
                lst.append(__version__)
            self.lib.settings['dismissed_patches'] = lst
        self.lib.save_settings()
        return {'ok': True}

    def open_releases_page(self):
        try:
            webbrowser.open(RELEASES_PAGE_URL)
            return {'ok': True}
        except Exception:
            return {'ok': False}

    def skip_update(self, version):
        self.lib.settings['skip_update_version'] = version
        self.lib.save_settings()
        return {'ok': True}

    def install_update(self):
        """Download the latest release and apply it in place (the desktop app's
        self-update). Runs in a worker thread; progress/result are pushed to JS
        as window.bibleclip.onUpdateProgress / onUpdateReady / onUpdateError.
        Only works in a frozen build on Windows/macOS."""
        if not getattr(sys, 'frozen', False):
            return {'ok': False, 'error_code': 'err.install_source_mode',
                    'error': '소스 실행 모드에서는 자동 설치가 안 됩니다. 릴리스 페이지를 이용하세요.'}
        info = self._update
        if not info or not info.get('download_url'):
            return {'ok': False, 'error_code': 'err.install_no_info',
                    'error': '업데이트 정보가 없습니다. 먼저 업데이트 확인을 해주세요.'}
        if not (IS_WINDOWS or sys.platform == 'darwin'):
            return {'ok': False, 'error_code': 'err.install_unsupported_os',
                    'error': '이 OS에서는 자동 설치가 지원되지 않습니다.'}
        threading.Thread(target=self._run_install, args=(info,), daemon=True).start()
        return {'ok': True, 'started': True}

    def _run_install(self, info):
        try:
            tmp = tempfile.mkdtemp(prefix='bibleclip_update_')
            zip_path = os.path.join(tmp, info.get('asset_name') or 'update.zip')

            def prog(done, total):
                pct = round(done * 100.0 / total, 1) if total else 0
                self._push('onUpdateProgress', pct, done // 1024,
                           (total // 1024) if total else 0)

            download_file(info['download_url'], zip_path, prog)
            self._push('onUpdateProgress', 100, 0, 0)

            is_mac = sys.platform == 'darwin'
            payload = 'BibleClipWeb.app' if is_mac else 'BibleClipWeb.exe'
            src = stage_payload(zip_path, os.path.join(tmp, 'extract'), payload)

            if is_mac:
                sh = os.path.join(tmp, 'updater.sh')
                write_mac_sh(sh, src, self._running_app_path(), os.getpid())
                subprocess.Popen(['/bin/bash', sh], start_new_session=True, close_fds=True)
            else:
                bat = os.path.join(tmp, 'updater.bat')
                write_windows_bat(bat, src, get_app_dir(), 'BibleClipWeb.exe')
                flags = (subprocess.CREATE_NEW_PROCESS_GROUP
                         | getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000))
                subprocess.Popen(['cmd', '/c', bat], creationflags=flags, close_fds=True)

            self._push('onUpdateReady')
            self._quit_for_update()
        except Exception as e:
            self._push('onUpdateError', str(e))

    def _running_app_path(self):
        """Full path of the running .app bundle (macOS), for in-place replace."""
        p = os.path.dirname(sys.executable)
        while p and not p.endswith('.app'):
            parent = os.path.dirname(p)
            if parent == p:
                return os.path.join(get_app_dir(), 'BibleClipWeb.app')
            p = parent
        return p

    def _quit_for_update(self):
        try:
            self.lib.stop_monitoring()
            self.lib.save_settings()
        except Exception:
            pass
        try:
            if self._window is not None:
                self._window.destroy()
        except Exception:
            pass
        os._exit(0)  # ensure the process exits so the updater can overwrite files

    def note_position(self, book, chapter):
        """Remember the last viewed book/chapter (saved to disk on window close
        or on the next settings write — cheap, no immediate disk I/O)."""
        try:
            self.lib.settings['last_book_num'] = int(book)
            self.lib.settings['last_chapter'] = int(chapter)
        except (TypeError, ValueError):
            pass

    def set_viewer_versions(self, names):
        """Replace the set of versions shown in parallel in the viewer.

        The given names are filtered to loaded versions and re-sorted by the
        persistent ``viewer_version_order`` so the on-screen order stays stable
        regardless of toggle order. At least one version is always kept.
        Returns the cleaned, ordered list."""
        order = (self.lib.settings.get('viewer_version_order')
                 or list(self.lib.dbs.keys()))
        valid = {n for n in names if n in self.lib.dbs}
        ordered = [n for n in order if n in valid]
        for n in names:           # preserve any valid name missing from order
            if n in self.lib.dbs and n not in ordered:
                ordered.append(n)
        if not ordered:
            return list(self.lib.settings.get('viewer_versions', []))
        self.lib.settings['viewer_versions'] = ordered
        self.lib.save_settings()
        return ordered

    def set_viewer_order(self, names):
        """Set the explicit display order of the viewer's versions (chip drag).

        Unlike set_viewer_versions this trusts the given order verbatim (it's a
        reorder of the already-checked set) and pushes it to the front of the
        persistent viewer_version_order. Returns the cleaned list."""
        valid = [n for n in names if n in self.lib.dbs]
        if not valid:
            return list(self.lib.settings.get('viewer_versions', []))
        self.lib.settings['viewer_versions'] = valid
        rest = [n for n in (self.lib.settings.get('viewer_version_order') or [])
                if n in self.lib.dbs and n not in valid]
        self.lib.settings['viewer_version_order'] = valid + rest
        self.lib.save_settings()
        return valid

    # ---- Output settings (the "출력 설정" tab) ----

    # Format keys the settings tab may write. Enums carry their allowed values;
    # bool keys map to None (coerced to a real bool on write).
    _FORMAT_KEYS = {
        # 정식(long)/약칭(short) 2지선다. ko/en 구분은 v1.0.6에서 폐기(각 역본이 자기
        # 모국 책이름을 쓰므로 길이만 의미가 있다) — formatter 는 startswith('long')만 본다.
        # 구 설정값(long_en/short_en)은 load_settings 가 ko 형태로 정규화한다.
        'book_name': {'long_ko', 'short_ko'},
        'chapter_verse_format': {'colon', 'korean'},
        'bracket_style': {'none', '[]', '()'},
        'ref_position': {'before', 'after'},
        'range_symbol': {'-', '~'},
        'ref_body_separator': {' - ', ': ', ' '},
        'output_mode': {'inline', 'newline'},
        'newline_show_cv': None,
        'show_version_header': None,
        'hide_reference': None,
        # FEAT-02 클립보드 매직 포맷터: 토글(bool) + 자유 템플릿 문자열('str').
        'custom_format_enabled': None,
        'custom_format_template': 'str',
    }

    def get_settings(self):
        """The format settings + output order the settings tab needs."""
        s = self.lib.settings
        return {
            'format': {k: s.get(k) for k in self._FORMAT_KEYS},
            'output_order': list(s.get('output_order', [])),
            'versions': self.lib.versions(),  # name + display for label lookups
        }

    def set_setting(self, key, value):
        """Update one whitelisted format setting and persist. Returns {ok}."""
        if key not in self._FORMAT_KEYS:
            return {'ok': False, 'error': f'unknown key: {key}'}
        allowed = self._FORMAT_KEYS[key]
        if allowed is None:               # boolean setting
            value = bool(value)
        elif allowed == 'str':            # free-text setting (sanitized + length-capped)
            value = str(value or '')[:500]
        elif value not in allowed:
            return {'ok': False, 'error': f'invalid value for {key}: {value!r}'}
        self.lib.settings[key] = value
        self.lib.save_settings()
        return {'ok': True}

    def set_output_order(self, names):
        """Replace the clipboard output order (versions used when a reference is
        caught/copied). Filtered to loaded versions, dedup, order preserved as
        given. Returns the cleaned list."""
        seen = set()
        cleaned = []
        for n in names:
            if n in self.lib.dbs and n not in seen:
                seen.add(n)
                cleaned.append(n)
        self.lib.settings['output_order'] = cleaned
        self.lib.save_settings()
        return cleaned

    def get_preview(self):
        """Formatted output for the fixed sample (요 1:1-3) under current
        settings — exactly what would land on the clipboard."""
        r = self.lib.build_output('요 1:1-3')
        if r and r.get('kind') == 'reference':
            return r['text']
        lang = i18n.resolve_ui_lang(self.lib.settings)
        if not self.lib.settings.get('output_order'):
            return i18n.t('preview.noVersions', lang)
        return i18n.t('preview.noData', lang)
