"""성경일기 — 날짜별 자유 기록(사용자 피드백, docs: 사용법 '일기 카드').

하루 한 파일, ``<폴더>/YYYY-MM-DD.md``. 폴더는 기본이 사용자의 문서 폴더 아래
'BibleClip 일기'(설정 ``journal_dir`` 로 바꿀 수 있음) — 메모장 · 옵시디언 같은
다른 프로그램에서도 그대로 열고 고칠 수 있게 우리 형식을 덧씌우지 않는다.
쓰기는 임시 파일 → 바꿔치기(도중에 꺼져도 반쪽 파일이 남지 않게). 빈 글은 파일을 지운다.
"""
import os
import re
import sys

DATE_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")
DEFAULT_NAME = {"ko": "BibleClip 일기", "en": "BibleClip Journal"}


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


class Journal:
    """Files in one folder; every call goes to disk (다른 프로그램이 고쳐도 바로 보인다)."""

    def __init__(self, folder):
        self.folder = folder

    def _path(self, date):
        if not isinstance(date, str) or not DATE_RE.match(date):
            raise ValueError(f"bad date: {date!r}")
        return os.path.join(self.folder, date + ".md")

    def get(self, date):
        """{'date', 'text', 'exists'} — 없는 날은 빈 글."""
        p = self._path(date)
        try:
            with open(p, "r", encoding="utf-8-sig") as f:
                return {"date": date, "text": f.read(), "exists": True}
        except FileNotFoundError:
            return {"date": date, "text": "", "exists": False}

    def set(self, date, text):
        """Write the day's text (빈 글 = 파일 삭제). Returns True on success."""
        p = self._path(date)
        text = text if isinstance(text, str) else ""
        if not text.strip():
            try:
                os.remove(p)
            except FileNotFoundError:
                pass
            return True
        os.makedirs(self.folder, exist_ok=True)
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, p)
        return True

    def dates(self):
        """Days that have an entry, newest first."""
        try:
            names = os.listdir(self.folder)
        except OSError:
            return []
        return sorted((n[:-3] for n in names if n.endswith(".md") and DATE_RE.match(n[:-3])), reverse=True)
