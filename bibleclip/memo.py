"""메모장 — 메모마다 .md 파일 하나(사용자 피드백, 사용법 '메모 카드').

폴더는 기본이 사용자의 문서 폴더 아래 'BibleClip 메모'(설정 ``memo_dir`` 로 바꿀
수 있음). 파일 이름은 메모 첫 줄(제목)을 따르고, 첫 줄이 비면 날짜 · 시각.
우리 형식을 덧씌우지 않아 메모장 · 옵시디언에서 그대로 열고 고칠 수 있다.
쓰기는 임시 파일 → 바꿔치기(도중에 꺼져도 반쪽 파일이 남지 않게). 빈 글은 파일을 지운다.
"""
import os
import re
import sys
from datetime import datetime

DEFAULT_NAME = {"ko": "BibleClip 메모", "en": "BibleClip Notes"}
MAX_NAME = 60
_BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
_RESERVED = {"CON", "PRN", "AUX", "NUL"} | {f"COM{i}" for i in range(1, 10)} | {f"LPT{i}" for i in range(1, 10)}


def documents_dir():
    """The user's Documents folder (Windows: the real one, OneDrive 이동 포함)."""
    if sys.platform == "win32":
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(260)
            # CSIDL_PERSONAL = 5 — '문서'를 OneDrive 로 옮겨 둔 경우도 그 위치를 준다.
            if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0 and buf.value:
                return buf.value
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Documents")


def default_dir(lang="ko"):
    return os.path.join(documents_dir(), DEFAULT_NAME.get(lang, DEFAULT_NAME["ko"]))


def title_name(text, now=None):
    """메모 글 → 파일 이름(확장자 없음). 첫 줄(앞의 # 제거)에서 파일에 못 쓰는 글자를
    빼고 60자로 자른다. 첫 줄이 비면 '2026-11-29 14-30'."""
    first = ""
    for line in (text or "").splitlines():
        if line.strip():
            first = line
            break
    name = _BAD.sub(" ", first.strip().lstrip("#").strip())
    # 앞의 점은 숨은 파일 · '..' 이 되므로, 끝의 점 · 공백은 Windows 가 못 쓰므로 뗀다.
    name = re.sub(r"\s+", " ", name).strip(". ")[:MAX_NAME].rstrip(". ")
    if not name:
        name = (now or datetime.now()).strftime("%Y-%m-%d %H-%M")
    if name.upper() in _RESERVED:
        name += "_"
    return name


def valid_name(name):
    """파일 이름 하나(폴더 밖으로 못 나감). 바깥 프로그램이 만든 이름도 받아 준다."""
    return (isinstance(name, str) and name.strip() == name and 0 < len(name) <= 200
            and not name.startswith(".") and not _BAD.search(name))


class Memos:
    """Files in one folder; every call goes to disk (다른 프로그램이 고쳐도 바로 보인다)."""

    def __init__(self, folder):
        self.folder = folder

    def _path(self, name):
        if not valid_name(name):
            raise ValueError(f"bad memo name: {name!r}")
        return os.path.join(self.folder, name + ".md")

    def get(self, name):
        """{'name', 'text', 'exists'}."""
        p = self._path(name)
        try:
            with open(p, "r", encoding="utf-8-sig") as f:
                return {"name": name, "text": f.read(), "exists": True}
        except FileNotFoundError:
            return {"name": name, "text": "", "exists": False}

    def _unique(self, base, keep=None):
        """base 가 다른 메모와 겹치면 'base (2)'. keep(지금 이 메모의 이름)은 겹침으로 안 친다."""
        same = lambda a, b: a is not None and os.path.normcase(a) == os.path.normcase(b)  # noqa: E731
        cand, n = base, 2
        while os.path.exists(self._path(cand)) and not same(keep, cand):
            cand = f"{base} ({n})"
            n += 1
        return cand

    def save(self, name, text, now=None):
        """메모 저장. name = 지금 이 메모의 파일 이름(새 메모면 None). 첫 줄이 바뀌었으면
        파일 이름도 따라 바꾼다. 빈 글이면 파일을 지우고 None. Returns the (new) name."""
        text = text if isinstance(text, str) else ""
        if name is not None:
            self._path(name)   # validate before anything touches disk
        if not text.strip():
            if name is not None:
                try:
                    os.remove(self._path(name))
                except FileNotFoundError:
                    pass
            return None
        os.makedirs(self.folder, exist_ok=True)
        want = title_name(text, now)
        if name is not None and os.path.normcase(want) == os.path.normcase(name):
            new = name if want == name else want    # 대소문자만 바뀐 경우도 따라간다
        else:
            new = self._unique(want, keep=name)
        old = self._path(name) if name is not None else None
        p = self._path(new)
        if old and old != p and os.path.exists(old):
            os.replace(old, p)
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, p)
        return new

    def delete(self, name):
        try:
            os.remove(self._path(name))
        except FileNotFoundError:
            pass
        return True

    def list(self):
        """[{name, mtime}] — 최근 고친 것 먼저."""
        try:
            entries = list(os.scandir(self.folder))
        except OSError:
            return []
        out = []
        for e in entries:
            if e.is_file() and e.name.endswith(".md") and valid_name(e.name[:-3]):
                try:
                    out.append({"name": e.name[:-3], "mtime": e.stat().st_mtime})
                except OSError:
                    pass
        out.sort(key=lambda m: m["mtime"], reverse=True)
        return out
