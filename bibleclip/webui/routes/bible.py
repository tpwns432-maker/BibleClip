"""Bible content bridge routes: navigation data, keyword/reference/Strong's
search, and the lexicon (사전) surface.

Mixed into webui.api.Api. Uses ``self.lib`` and ``self._popup_factory``.
``copy_reference`` deliberately stays on the base Api (it touches the optional
``pyperclip`` backend, which tests monkeypatch on the api module).
"""
import re

from bibleclip import i18n, korean
from bibleclip.data import synonyms
from bibleclip.webui.dicthtml import _TAGS_RE, _dict_page_html, parse_entry


class BibleRoutes:
    # ---- Navigation data ----

    def get_books(self, version):
        return self.lib.books(version)

    def get_chapters(self, version, book):
        return self.lib.get_chapters(version, int(book))

    def get_chapter(self, version, book, chapter):
        book, chapter = int(book), int(chapter)
        db = self.lib.dbs.get(version)
        short = long_ = '?'
        if db and book in db.books:
            short, long_ = db.books[book]
        verses = [{'n': n, 'text': t}
                  for n, t in self.lib.get_chapter(version, book, chapter)]
        return {
            'ref': {'version': version, 'book': book,
                    'short': short, 'long': long_, 'chapter': chapter},
            'verses': verses,
        }

    def get_interlinear(self, book, chapter, version=None):
        """Strong's-tagged words per verse. Defaults to the KRV 개역한글S breakdown;
        when `version` is a Strong-tagged bible (KJV+), uses that version's own
        English words so the 원전 분해 card follows the displayed translation."""
        return [{'n': n, 'words': [{'w': w, 'code': c} for (w, c) in words]}
                for n, words in self.lib.interlinear(int(book), int(chapter), version)]

    def get_study(self, book, chapter, en=None, ko=None, mode='chunk'):
        """영어공부(영한 끊어 읽기) 한 장: [{n, chunks: [{en: [[낱말, code]], ko: [[조각, code, 띄움]]}]}].
        mode 'chunk'(의미 덩어리 표, 없으면 낱말 단위) · 'word'(Strong 조각 단위) · 'phrase'(문장부호 단위)."""
        return self.lib.study_chapter(int(book), int(chapter), en or None, ko or None,
                                      fine=(mode != 'phrase'), chunk=(mode == 'chunk'))

    # ---- Reference + Strong's search ----

    def resolve_reference(self, text):
        """Parse a free-text reference (창 1:1, 창세기 1장 1절, 요 1:1-2,4) into a
        navigable target, or None. {book_num, short, long, chapter, verses}.
        Powers the unified jump bar (통합 검색바, Phase 2)."""
        refs = self.lib.parse_reference(text or '')
        if not refs:
            return None
        book_num, short, long_, chapter, verses = refs[0]
        return {'book_num': book_num, 'short': short, 'long': long_,
                'chapter': chapter, 'verses': verses}

    # ---- User alias overrides (앱 내 약칭 관리 UI) ----

    def get_aliases(self):
        """User-defined book aliases: [{alias, book_num, book_name}]."""
        return self.lib.list_alias_overrides()

    def add_alias(self, alias, book_num):
        """Add/replace an alias → book mapping (number-rule validated). {ok} or
        {ok:False, error_code}."""
        return self.lib.add_alias_override(alias, book_num)

    def remove_alias(self, alias):
        """Delete a user alias. {ok}."""
        return self.lib.remove_alias_override(alias)

    def search_strong(self, code):
        """Reverse Strong's cross-query: KRV verses containing the original-
        language word with this code. {code, count, hits:[{book_num, ref,
        chapter, verse, text}]}. Powers the original-language search (the
        copyright-clean replacement for the removed lexicon-based lookup)."""
        code = (code or '').strip().upper()
        rows = self.lib.search_strong(code)
        primary = self.lib.primary_version()
        shortmap = ({b['num']: b['short'] for b in self.lib.books(primary)}
                    if primary else {})
        hits = [{'book_num': r['book_num'],
                 'ref': f"{shortmap.get(r['book_num'], r['book_num'])} "
                        f"{r['chapter']}:{r['verse']}",
                 'chapter': r['chapter'], 'verse': r['verse'], 'text': r['text']}
                for r in rows]
        return {'code': code, 'count': len(hits), 'hits': hits}

    # ---- Keyword search ----

    def _search_version(self):
        ver = self.lib.primary_version()
        if ver and ver in self.lib.dbs:
            return ver
        for v in ('KRV', 'NRKV', 'KNRSV'):
            if v in self.lib.dbs:
                return v
        return next(iter(self.lib.dbs), None)

    def search(self, keyword, version=None, limit=200, mode='and'):
        """Keyword search in one version (defaults to the primary/Korean one).

        ``mode`` ('and'/'or') drives v1.0.5 띄어쓰기 다중 키워드 검색(역색인 집합연산);
        검색어에 공백이 없으면 무시되고 기존 검색으로 폴백된다. ``matched_tokens`` 는
        결과 하이라이트용 — 조사 제거된 어근 토큰(`korean.tokenize`, 검색이 실제로
        매칭한 단위와 동일). 프론트가 본문에서 부분일치로 강조한다('창조'→'창조하시니라').
        Returns {keyword, version, display, mode, matched_tokens, hits:[...]}."""
        keyword = (keyword or '').strip().lstrip('#').strip()
        mode = 'or' if str(mode).lower() == 'or' else 'and'
        # 하이라이트 토큰: 조사 제거된 어근. tokenize 가 비면(아주 짧은 질의 등) 원문 사용.
        # 따옴표("간과") 안 낱말은 조사를 떼지 않은 그대로 강조한다.
        matched_tokens = [t for t, _ in korean.query_terms(keyword)] or ([keyword] if keyword else [])
        if not keyword:
            return {'keyword': '', 'version': None, 'display': '', 'mode': mode,
                    'matched_tokens': [], 'highlight_tokens': [],
                    'expanded': {}, 'hits': []}
        ver = version if (version and version in self.lib.dbs) else self._search_version()
        db = self.lib.dbs.get(ver)
        if not db:
            return {'keyword': keyword, 'version': None, 'display': '', 'mode': mode,
                    'matched_tokens': matched_tokens,
                    'highlight_tokens': list(matched_tokens),
                    'expanded': {}, 'hits': []}
        # v1.1.11 유의어 확장(고어↔현대어)은 설정 토글로 켜고 끈다. 확장이 실제로 일어난
        # 토큰은 프론트에 함께 돌려준다 — 하이라이트에 넣어야 '이집트'로 검색해 나온 절에서
        # 본문의 '애굽'이 강조되고(왜 이 절인지 보임), 메타 줄에 이유도 밝힐 수 있다.
        expand = bool(self.lib.settings.get('search_synonyms', True))
        rows = db.search(keyword, limit=limit, mode=mode, expand_synonyms=expand)
        expanded = synonyms.shared().expand_all(matched_tokens) if expand else {}
        # `matched_tokens` 는 기존 계약을 그대로 지킨다(조사 제거된 어근 = 질의어 자체).
        # 확장어는 별개 필드로 나눈다: `highlight_tokens` = 질의어 + 확장어(프론트 강조용),
        # `expanded` = {질의어: [확장어...]}(메타 줄에 '왜 이 절인지' 표기용).
        hl = list(matched_tokens)
        for alts in expanded.values():
            for w in alts:
                if w not in hl:
                    hl.append(w)
        hits = [{'book': b, 'chapter': c, 'verse': v,
                 'short': db.books[b][0] if b in db.books else '?', 'text': t}
                for (b, c, v, t) in rows]
        return {'keyword': keyword, 'version': ver, 'display': db.display_name,
                'mode': mode, 'matched_tokens': matched_tokens,
                'highlight_tokens': hl,
                'expanded': {k: list(v) for k, v in expanded.items()}, 'hits': hits}

    # ---- Lexicon ----

    def lookup_english(self, phrase):
        """영어공부 카드의 영어 낱말 → 영한 뜻풀이(성경 속 번역 + 일반 뜻) 또는 None."""
        return self.lib.lookup_english(str(phrase or '')[:200])

    def lookup_strong(self, code, lang='ko', book=None, chapter=None, verse=None):
        """Full lexicon entry for a Strong's code: {code, headword, reading,
        html, morph}. ``morph`` (형태소 분석) is filled when verse context is
        given. Returns None only when there's neither a dict entry nor morph."""
        markup = self.lib.lookup_strong(code, lang)
        morph = []
        if book and chapter and verse:
            morph = self.lib.morphology(code, int(book), int(chapter), int(verse))
        if not markup:
            if morph:
                return {'code': code, 'headword': '', 'reading': '',
                        'html': '', 'morph': morph}
            return None
        entry = parse_entry(markup)
        entry['code'] = code
        entry['morph'] = morph
        return entry

    def hover_summary(self, code, book=None, chapter=None, verse=None):
        """Short preview for a Strong's word (hover tooltip): the original-
        language headword (shown large by the UI) + reading + a short gloss
        line. Prefers verse morphology, falls back to the lexicon entry.
        {code, headword, reading, lines:[...]}."""
        headword = reading = ''
        lines = []
        if book and chapter and verse:
            morph = self.lib.morphology(code, int(book), int(chapter), int(verse))
            if morph:
                w = morph[0]
                headword = w['lemma']
                reading = w['translit']
                parts = []
                if w['pos']:
                    parts.append(w['pos'])
                if w['gloss'] and w['gloss'] != '_':
                    parts.append(w['gloss'])
                if parts:
                    lines.append(' · '.join(parts))
        if not headword and not lines:
            markup = self.lib.lookup_strong(code, 'ko') or self.lib.lookup_strong(code, 'en')
            if markup:
                e = parse_entry(markup)
                headword, reading = e['headword'], e['reading']
                txt = _TAGS_RE.sub('', e['html']).replace('^', ' ')
                txt = re.sub(r'\s+', ' ', txt).strip()
                if txt:
                    lines.append(txt[:80] + ('…' if len(txt) > 80 else ''))
        return {'code': code, 'headword': headword, 'reading': reading, 'lines': lines}

    def open_dict_window(self, code, lang=None, book=None, chapter=None,
                         verse=None, theme='light'):
        """Open an independent native window with the dict entry (right-click
        behaviour). Fetches BOTH ko/en entries so the popup can offer an in-window
        한국어/English 선택 리스트(둘 다 설치됐을 때). The default shown language
        follows the program language(ui); ``lang`` (the surface's current choice)
        takes precedence when given. No-op without a factory."""
        if self._popup_factory is None:
            return {'ok': False}
        ui = i18n.resolve_ui_lang(self.lib.settings)
        entries = {lg: self.lookup_strong(code, lg, book, chapter, verse)
                   for lg in ('ko', 'en')}
        initial = lang if lang in ('ko', 'en') else ui   # 기본 = 프로그램 언어
        html = _dict_page_html(code, entries, theme, ui, initial)
        try:
            self._popup_factory(i18n.t('dict.popupTitle', ui, code=code), html)
        except Exception:
            return {'ok': False}
        return {'ok': True}
