"""Headless test for 성경일기 (bibleclip.journal + webui.routes.journal).

Run with:  python -X utf8 tests/test_journal.py

Every Journal points at a temporary folder; the route tests use a stub library
whose settings never reach disk, so nothing touches the real 문서 폴더.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bibleclip.journal import Journal, default_dir  # noqa: E402
from bibleclip.webui.routes.journal import JournalRoutes  # noqa: E402


def test_store(td):
    j = Journal(os.path.join(td, "일기"))           # 아직 없는 폴더 — 처음 쓸 때 만든다
    assert j.get("2026-11-29") == {"date": "2026-11-29", "text": "", "exists": False}
    assert j.dates() == []
    j.set("2026-11-29", "# 묵상\n요 3:16\r\n하나님이 세상을\n")
    r = j.get("2026-11-29")
    # 읽을 때 CRLF 는 화면(textarea)처럼 \n 으로 — 메모장이 고친 파일도 같은 글
    assert r["exists"] and r["text"] == "# 묵상\n요 3:16\n하나님이 세상을\n"
    j.set("2026-11-27", "어제 그제")
    assert j.dates() == ["2026-11-29", "2026-11-27"]                         # 최신 먼저
    assert not any(n.endswith(".tmp") for n in os.listdir(j.folder))         # 임시 파일 남지 않음
    # 빈 글 = 그날 파일 삭제(공백만 있어도)
    j.set("2026-11-27", "  \n ")
    assert j.dates() == ["2026-11-29"]
    j.set("2026-11-26", "")                                                  # 없는 날 지우기도 문제없음
    # 다른 프로그램이 BOM 붙여 저장해도 읽힌다
    with open(os.path.join(j.folder, "2026-11-25.md"), "w", encoding="utf-8-sig") as f:
        f.write("메모장")
    assert j.get("2026-11-25")["text"] == "메모장"
    # 날짜 아닌 이름 · 다른 파일은 목록에서 빠진다
    open(os.path.join(j.folder, "notes.md"), "w").close()
    open(os.path.join(j.folder, "2026-13-01.md"), "w").close()
    assert j.dates() == ["2026-11-29", "2026-11-25"]
    print("store: get/set/delete/dates OK")


def test_bad_dates(td):
    j = Journal(td)
    for bad in ["../evil", "2026-1-1", "2026-11-29.md", "", None, "2026-11-32", "x/2026-11-29"]:
        try:
            j.get(bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted {bad!r}")
        try:
            j.set(bad, "x")
        except ValueError:
            pass
        else:
            raise AssertionError(f"wrote {bad!r}")
    assert os.listdir(td) == []
    print("store: rejects non-date names (no path escape) OK")


class _Lib:
    def __init__(self, journal_dir=""):
        self.settings = {"journal_dir": journal_dir, "ui_lang": "ko"}
        self.saved = 0
        self.dbs = {}

    def save_settings(self):
        self.saved += 1

    def build_output(self, text):
        if text.strip() == "요 3:16":
            return {"kind": "reference", "text": "요한복음 3:16\n하나님이 세상을…", "short_name": "요",
                    "book_num": 500, "chapter": 3, "verses": [16]}
        if text.startswith("#"):
            return {"kind": "keyword", "keyword": text[1:]}
        return None


class _Api(JournalRoutes):
    def __init__(self, lib):
        self.lib = lib
        self._window = None


def test_routes(td):
    api = _Api(_Lib(os.path.join(td, "j")))
    r = api.get_journal("2026-11-29")
    assert r["ok"] and r["text"] == "" and r["dir"] == os.path.join(td, "j")
    assert api.set_journal("2026-11-29", "오늘")["ok"]
    assert api.get_journal("2026-11-29")["text"] == "오늘"
    assert api.list_journal_dates() == ["2026-11-29"]
    assert api.get_journal("../x")["ok"] is False
    assert api.set_journal("nope", "x")["ok"] is False
    # 구절 → 본문, 구절 아닌 것은 ok False(키워드도)
    t = api.journal_ref_text("요 3:16")
    assert t["ok"] and t["text"].startswith("요한복음 3:16") and t["verses"] == [16]
    assert api.journal_ref_text("사랑")["ok"] is False
    assert api.journal_ref_text("#사랑")["ok"] is False
    assert api.choose_journal_folder()["ok"] is False                    # 창 없음(헤드리스)
    print("routes: get/set/list/ref_text OK")


def test_default_dir_is_remembered():
    lib = _Lib("")
    api = _Api(lib)
    d = api._journal_dir()
    assert d == default_dir("ko") and d.endswith("BibleClip 일기")
    assert lib.settings["journal_dir"] == d and lib.saved == 1
    lib.settings["ui_lang"] = "en"                                       # 언어를 바꿔도 폴더는 그대로
    assert api._journal_dir() == d and lib.saved == 1
    assert default_dir("en").endswith("BibleClip Journal")
    print("routes: default folder fixed on first use OK")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as td:
        test_store(td)
    with tempfile.TemporaryDirectory() as td:
        test_bad_dates(td)
    with tempfile.TemporaryDirectory() as td:
        test_routes(td)
    test_default_dir_is_remembered()
    print("\nALL JOURNAL TESTS PASSED")
