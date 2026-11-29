"""Headless test for 메모장 (bibleclip.memo + webui.routes.memo).

Run with:  python -X utf8 tests/test_memo.py

Every Memos points at a temporary folder; the route tests use a stub library
whose settings never reach disk, so nothing touches the real 문서 폴더.
"""
import os
import sys
import tempfile
import time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bibleclip.memo import Memos, default_dir, title_name, valid_name  # noqa: E402
from bibleclip.webui.routes.memo import MemoRoutes  # noqa: E402

NOW = datetime(2026, 11, 29, 14, 30)


def test_title_name():
    assert title_name("요한복음 묵상\n본문…") == "요한복음 묵상"
    assert title_name("\n\n  # 주일 설교  \n") == "주일 설교"            # 빈 줄 건너뛰고 # 제거
    assert title_name("a/b:c*d?e\"f<g>h|i") == "a b c d e f g h i"    # 파일에 못 쓰는 글자
    assert title_name("끝에 점...") == "끝에 점"                       # Windows 는 끝 점을 못 씀
    assert title_name("...말줄임으로 시작") == "말줄임으로 시작"         # 앞 점 = 숨은 파일 · '..' 
    assert len(title_name("가" * 200)) == 60
    assert title_name("", NOW) == "2026-11-29 14-30"
    assert title_name("   \n\t\n", NOW) == "2026-11-29 14-30"
    assert title_name("CON") == "CON_"                                  # Windows 예약 이름
    for bad in ["../x", "a/b", "", " a", ".hidden", "a\\b", None, "x" * 201]:
        assert not valid_name(bad), bad
    assert valid_name("Obsidian 에서 만든 메모")
    print("title_name / valid_name OK")


def test_store(td):
    m = Memos(os.path.join(td, "메모"))                 # 아직 없는 폴더 — 처음 저장할 때 만든다
    assert m.list() == []
    # 새 메모 → 이름 = 첫 줄
    n = m.save(None, "요한복음 묵상\n요 3:16", NOW)
    assert n == "요한복음 묵상"
    assert m.get(n) == {"name": n, "text": "요한복음 묵상\n요 3:16", "exists": True}
    # 첫 줄을 고치면 파일 이름도 따라간다(옛 파일은 없어짐)
    n2 = m.save(n, "요한복음 3장 묵상\n요 3:16", NOW)
    assert n2 == "요한복음 3장 묵상" and not os.path.exists(os.path.join(m.folder, n + ".md"))
    # 같은 제목의 다른 메모 → (2)
    o = m.save(None, "요한복음 3장 묵상\n다른 메모", NOW)
    assert o == "요한복음 3장 묵상 (2)"
    # 그 메모를 다시 저장해도 (2) 그대로(자기 자신과는 안 겹침), (3) 으로 밀리지 않음
    assert m.save(o, "요한복음 3장 묵상\n다른 메모 고침", NOW) == o
    # 첫 줄이 비면 날짜 · 시각
    d = m.save(None, "\n\n제목 없이 적은 글", NOW)
    assert d == "제목 없이 적은 글"
    e = m.save(None, "   ", NOW)
    assert e is None                                     # 빈 글은 파일을 만들지 않음
    # 빈 글로 저장 = 그 메모 삭제
    assert m.save(d, "", NOW) is None and not os.path.exists(os.path.join(m.folder, d + ".md"))
    assert not any(f.endswith(".tmp") for f in os.listdir(m.folder))
    # 목록: 최근 고친 것 먼저, .md 아닌 파일 · 숨은 파일은 빠짐
    time.sleep(0.05)
    m.save(n2, "요한복음 3장 묵상\n맨 나중에 고침", NOW)
    open(os.path.join(m.folder, "그림.png"), "w").close()
    open(os.path.join(m.folder, ".hidden.md"), "w").close()
    names = [x["name"] for x in m.list()]
    assert names[0] == "요한복음 3장 묵상" and set(names) == {"요한복음 3장 묵상", "요한복음 3장 묵상 (2)"}
    # 다른 프로그램이 BOM 붙여 저장 · CRLF 도 그대로 읽힌다(줄바꿈은 \n 으로)
    with open(os.path.join(m.folder, "메모장에서.md"), "w", encoding="utf-8-sig", newline="") as f:
        f.write("한 줄\r\n두 줄")
    assert m.get("메모장에서")["text"] == "한 줄\n두 줄"
    assert m.get("없는 메모") == {"name": "없는 메모", "text": "", "exists": False}
    m.delete("메모장에서")
    assert not os.path.exists(os.path.join(m.folder, "메모장에서.md"))
    print("store: save/rename/unique/delete/list OK")


def test_bad_names(td):
    m = Memos(td)

    def refused(fn):
        try:
            fn()
        except ValueError:
            return True
        return False

    for bad in ["../evil", "a/b", ".x", ""]:
        assert refused(lambda: m.get(bad)), bad
        assert refused(lambda: m.save(bad, "x")), bad
        assert refused(lambda: m.delete(bad)), bad
    assert refused(lambda: m.get(None)) and refused(lambda: m.delete(None))
    # 첫 줄에 경로가 들어 있어도 이름은 폴더 안 파일 하나로만 된다
    assert m.save(None, "../../evil\n") == ".. .. evil" or os.path.dirname(m._path(m.save(None, "x/../y"))) == td
    assert os.listdir(td) and all(f.endswith(".md") for f in os.listdir(td))
    assert not os.path.exists(os.path.join(os.path.dirname(td), "evil.md"))
    print("store: rejects path-escaping names OK")


class _Lib:
    def __init__(self, memo_dir=""):
        self.settings = {"memo_dir": memo_dir, "ui_lang": "ko"}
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


class _Api(MemoRoutes):
    def __init__(self, lib):
        self.lib = lib
        self._window = None


def test_routes(td):
    api = _Api(_Lib(os.path.join(td, "m")))
    r = api.save_memo(None, "첫 메모\n내용")
    assert r == {"ok": True, "name": "첫 메모"}
    g = api.get_memo("첫 메모")
    assert g["ok"] and g["exists"] and g["text"] == "첫 메모\n내용" and g["dir"] == os.path.join(td, "m")
    assert api.save_memo("첫 메모", "고친 제목\n내용")["name"] == "고친 제목"
    assert [m["name"] for m in api.list_memos()] == ["고친 제목"]
    assert api.save_memo("고친 제목", "")["name"] is None and api.list_memos() == []
    assert api.get_memo("../x")["ok"] is False
    assert api.save_memo("../x", "y")["ok"] is False
    t = api.memo_ref_text("요 3:16")
    assert t["ok"] and t["text"].startswith("요한복음 3:16") and t["verses"] == [16]
    assert api.memo_ref_text("사랑")["ok"] is False
    assert api.memo_ref_text("#사랑")["ok"] is False
    assert api.choose_memo_folder()["ok"] is False                       # 창 없음(헤드리스)
    print("routes: save/get/list/ref_text OK")


def test_default_dir_is_remembered():
    lib = _Lib("")
    api = _Api(lib)
    d = api._memo_dir()
    assert d == default_dir("ko") and d.endswith("BibleClip 메모")
    assert lib.settings["memo_dir"] == d and lib.saved == 1
    lib.settings["ui_lang"] = "en"                                       # 언어를 바꿔도 폴더는 그대로
    assert api._memo_dir() == d and lib.saved == 1
    assert default_dir("en").endswith("BibleClip Notes")
    print("routes: default folder fixed on first use OK")


if __name__ == "__main__":
    test_title_name()
    with tempfile.TemporaryDirectory() as td:
        test_store(td)
    with tempfile.TemporaryDirectory() as td:
        test_bad_names(td)
    with tempfile.TemporaryDirectory() as td:
        test_routes(td)
    test_default_dir_is_remembered()
    print("\nALL MEMO TESTS PASSED")
