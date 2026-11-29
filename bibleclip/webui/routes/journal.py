"""성경일기 카드 bridge routes (bibleclip.journal).

데스크톱 전용 — 웹판(WebApi.ALLOWED)과 안드로이드(Bridge.kt)에는 없어 null 이
돌아가고, 화면은 그 플랫폼에서 '＋ 일기' 를 숨긴다. Mixed into webui.api.Api.
"""
import os

from bibleclip.journal import Journal, default_dir


class JournalRoutes:
    def _journal_dir(self):
        """설정 journal_dir, 없으면 문서 폴더의 기본 이름. 처음 정해지면 설정에 적어
        둔다 — 나중에 프로그램 언어를 바꿔도 폴더가 'BibleClip Journal' 로 갈라지지 않게."""
        d = self.lib.settings.get("journal_dir")
        if isinstance(d, str) and d.strip():
            return d
        d = default_dir("en" if self.lib.settings.get("ui_lang") == "en" else "ko")
        self.lib.settings["journal_dir"] = d
        self.lib.save_settings()
        return d

    def _journal(self):
        return Journal(self._journal_dir())

    def get_journal(self, date):
        """{ok, date, text, exists, dir} — 그날 글(없으면 빈 글)."""
        try:
            r = self._journal().get(date)
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        except OSError as e:
            return {"ok": False, "error": str(e), "dir": self._journal_dir()}
        r.update(ok=True, dir=self._journal_dir())
        return r

    def set_journal(self, date, text):
        """Save (빈 글 = 그날 파일 삭제). {ok} / {ok:False, error}."""
        try:
            self._journal().set(date, text)
            return {"ok": True}
        except (ValueError, OSError) as e:
            return {"ok": False, "error": str(e)}

    def list_journal_dates(self):
        """글이 있는 날짜들, 최신 먼저."""
        return self._journal().dates()

    def open_journal_folder(self):
        d = self._journal_dir()
        try:
            os.makedirs(d, exist_ok=True)
        except OSError:
            return {"ok": False}
        return self._reveal(d)

    def choose_journal_folder(self):
        """폴더 고르기 창 → 일기 폴더로 기억. {ok, dir} / {ok:False, error:'cancelled'}."""
        if self._window is None:
            return {"ok": False, "error": "no window"}
        try:
            import webview  # lazy: keep api.py headless-importable
            picked = self._window.create_file_dialog(webview.FOLDER_DIALOG, directory=self._journal_dir())
        except Exception as e:
            return {"ok": False, "error": str(e)}
        if isinstance(picked, (list, tuple)):
            picked = picked[0] if picked else None
        if not picked:
            return {"ok": False, "error": "cancelled"}
        self.lib.settings["journal_dir"] = picked
        self.lib.save_settings()
        return {"ok": True, "dir": picked}

    def journal_ref_text(self, text):
        """'요 3:16' 같은 한 줄 → 출력 설정대로 만든 본문(일기에 넣기 · Ctrl+Enter).
        클립보드는 건드리지 않는다. {ok, text, short_name, chapter, verses} / {ok:False}."""
        r = self.lib.build_output(text)
        if not r or r.get("kind") != "reference" or not r.get("text"):
            return {"ok": False}
        return {"ok": True, "text": r["text"], "short_name": r.get("short_name"),
                "book_num": r.get("book_num"), "chapter": r.get("chapter"), "verses": r.get("verses")}

    def journal_verses_text(self, book, chapter, verses, versions=None):
        """절 메뉴 '일기에 넣기' — 그 절을 카드가 보여 주는 역본으로(복사와 같은 모양). {ok, text}."""
        order = [v for v in versions if v in self.lib.dbs] if versions else None
        text, _ = self.lib.format_reference(int(book), int(chapter), [int(v) for v in (verses or [])], order)
        return {"ok": bool(text), "text": text or ""}
