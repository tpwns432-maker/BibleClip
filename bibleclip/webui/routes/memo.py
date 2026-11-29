"""메모 카드 bridge routes (bibleclip.memo).

데스크톱 전용 — 웹판(WebApi.ALLOWED)과 안드로이드(Bridge.kt)에는 없어 null 이
돌아가고, 화면은 그 플랫폼에서 '＋ 메모' 를 숨긴다. Mixed into webui.api.Api.
"""
import os

from bibleclip.memo import Memos, default_dir


class MemoRoutes:
    def _memo_dir(self):
        """설정 memo_dir, 없으면 문서 폴더의 기본 이름. 처음 정해지면 설정에 적어
        둔다 — 나중에 프로그램 언어를 바꿔도 폴더가 'BibleClip Notes' 로 갈라지지 않게."""
        d = self.lib.settings.get("memo_dir")
        if isinstance(d, str) and d.strip():
            return d
        d = default_dir("en" if self.lib.settings.get("ui_lang") == "en" else "ko")
        self.lib.settings["memo_dir"] = d
        self.lib.save_settings()
        return d

    def _memos(self):
        return Memos(self._memo_dir())

    def get_memo(self, name):
        """{ok, name, text, exists, dir}."""
        try:
            r = self._memos().get(name)
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        except OSError as e:
            return {"ok": False, "error": str(e), "dir": self._memo_dir()}
        r.update(ok=True, dir=self._memo_dir())
        return r

    def save_memo(self, name, text):
        """name = 지금 메모의 파일 이름(새 메모 None). {ok, name}(빈 글이면 name None)."""
        try:
            return {"ok": True, "name": self._memos().save(name or None, text)}
        except (ValueError, OSError) as e:
            return {"ok": False, "error": str(e)}

    def delete_memo(self, name):
        try:
            return {"ok": self._memos().delete(name)}
        except (ValueError, OSError) as e:
            return {"ok": False, "error": str(e)}

    def list_memos(self):
        """[{name, mtime}] 최근 고친 것 먼저."""
        return self._memos().list()

    def open_memo_folder(self):
        d = self._memo_dir()
        try:
            os.makedirs(d, exist_ok=True)
        except OSError:
            return {"ok": False}
        return self._reveal(d)

    def choose_memo_folder(self):
        """폴더 고르기 창 → 메모 폴더로 기억. {ok, dir} / {ok:False, error:'cancelled'}."""
        if self._window is None:
            return {"ok": False, "error": "no window"}
        try:
            import webview  # lazy: keep api.py headless-importable
            picked = self._window.create_file_dialog(webview.FOLDER_DIALOG, directory=self._memo_dir())
        except Exception as e:
            return {"ok": False, "error": str(e)}
        if isinstance(picked, (list, tuple)):
            picked = picked[0] if picked else None
        if not picked:
            return {"ok": False, "error": "cancelled"}
        self.lib.settings["memo_dir"] = picked
        self.lib.save_settings()
        return {"ok": True, "dir": picked}

    def memo_ref_text(self, text):
        """'요 3:16' 같은 한 줄 → 출력 설정대로 만든 본문(Ctrl+Enter). 클립보드는 안 건드린다.
        {ok, text, short_name, book_num, chapter, verses} / {ok:False}."""
        r = self.lib.build_output(text)
        if not r or r.get("kind") != "reference" or not r.get("text"):
            return {"ok": False}
        return {"ok": True, "text": r["text"], "short_name": r.get("short_name"),
                "book_num": r.get("book_num"), "chapter": r.get("chapter"), "verses": r.get("verses")}

    def memo_verses_text(self, book, chapter, verses, versions=None):
        """절 메뉴 '메모에 넣기' — 그 절을 카드가 보여 주는 역본으로(복사와 같은 모양). {ok, text}."""
        order = [v for v in versions if v in self.lib.dbs] if versions else None
        text, _ = self.lib.format_reference(int(book), int(chapter), [int(v) for v in (verses or [])], order)
        return {"ok": bool(text), "text": text or ""}
