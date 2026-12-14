"""버튼 옆 ? 도움말 글 — 원고와 생성기 (docs/HELP_CATALOG.md 를 앱 글로 옮긴 것).

여기를 고친 뒤:  python -X utf8 tools/help_text.py
  · web/locales/ko.json · en.json 의 help.* 키를 다시 쓴다(다른 키는 그대로).
  · web/js/help.js 의 GROUPS 블록(/*GROUPS*/ … /*END*/)을 다시 쓴다.

GROUPS: ? 하나가 여는 묶음(순서대로). "#x" = 소제목(SECS). 나머지 = 항목 id.
ITEMS : id → (ko 이름, ko 설명, en 이름, en 설명). 설명의 \n 은 줄바꿈.
묶음이 아닌 id 는 그 자리에 ? 하나(설정 창 · 출력 설정의 줄마다).
"""
import json
import os
import re

SECS = {
    "terms": ("먼저 알아 둘 말", "Good to know"),
    "rail": ("왼쪽 아이콘 줄", "Left icon bar"),
    "top": ("위쪽 줄 · 업데이트", "Top bar · updates"),
    "subtitle": ("자막 창", "Subtitle window"),
    "keys": ("단축키", "Keyboard shortcuts"),
    "common": ("모든 카드", "All cards"),
}

TITLES = {
    "main": ("BibleClip 둘러보기", "BibleClip at a glance"),
    "controls": ("카드 · 역본 도구", "Cards · versions"),
    "card.bible": ("성경 본문 카드", "Scripture card"),
    "card.interlinear": ("원전 분해 카드", "Interlinear card"),
    "card.lexicon": ("사전 카드", "Lexicon card"),
    "card.study": ("영어공부 카드", "English Study card"),
    "card.memo": ("메모 카드", "Notes card"),
    "search": ("검색", "Search"),
    "log": ("클립보드 로그", "Clipboard log"),
    "cart": ("장바구니", "Cart"),
    "notes": ("묵상 노트 모아보기", "Meditation notes"),
    "order": ("출력 순서 · 복사에 사용할 역본", "Output order · versions to copy"),
}

COMMON = ["#common", "c.move", "c.select", "c.close"]
GROUPS = {
    "main": ["#terms", "t.monitor", "t.strong", "t.bibleN",
             "#rail", "r.viewer", "r.output", "r.search", "r.log", "r.cart", "r.notes",
             "r.subtitle", "r.tour", "r.theme", "r.settings", "r.dot",
             "#top", "top.monitor", "top.status", "top.update", "top.install", "top.releases",
             "top.skip", "top.close", "top.whatsnew", "top.forced",
             "#subtitle", "sub.flip", "sub.f9",
             "#keys", "k.f2", "k.f9", "k.f11", "k.lr", "k.scroll", "k.esc", "k.ctrlenter"],
    "controls": ["ctl.chips", "ctl.veradd", "ctl.bible", "ctl.inter", "ctl.study", "ctl.lex",
                 "ctl.memo", "ctl.font"],
    "card.bible": ["b.history", "b.book", "b.chapter", "b.lock", "b.click", "b.drag", "b.hl",
                   "b.ctx", "b.note", "b.notewin"] + COMMON,
    "card.interlinear": ["i.source", "c.link", "i.code", "i.ctx"] + COMMON,
    "card.lexicon": ["l.lang", "l.link", "l.code"] + COMMON,
    "card.study": ["s.link", "s.nav", "s.versions", "s.tip", "s.word"] + COMMON,
    "card.memo": ["m.list", "m.new", "m.capture", "m.copy", "m.folder", "m.status", "m.ctrlenter"] + COMMON,
    "search": ["se.input", "se.exact", "se.ver", "se.mode", "se.sort", "se.scope", "se.books", "se.dist",
               "se.row", "se.more"],
    "log": ["lg.what", "lg.row", "lg.add"],
    "cart": ["ca.row", "ca.x", "ca.clear", "ca.extract", "ca.popout", "ca.subtitle"],
    "notes": ["no.row", "no.reload", "no.copy"],
    "order": ["o.list", "o.add", "o.file", "o.folder", "o.refresh", "o.preview"],
}

ITEMS = {
    # ---- 먼저 알아 둘 말
    "t.monitor": ("모니터링",
        "BibleClip이 클립보드(복사한 내용)를 지켜보다가, 구절 표기를 복사하면 그 본문으로 바꿔 주는 기능입니다. 위쪽 [모니터링 시작]으로 켭니다.",
        "Monitoring",
        "BibleClip watches the clipboard and, when you copy a reference, replaces it with the verse text. Turn it on with [Start monitoring] at the top."),
    "t.strong": ("원어 번호 (스트롱 번호)",
        "성경 원어 낱말마다 붙인 고유 번호입니다. H는 구약 히브리어, G는 신약 헬라어입니다. 예) H7225 = '태초', G26 = '사랑(아가페)'.",
        "Original-language number (Strong's)",
        "A fixed number for every original-language word. H = Old Testament Hebrew, G = New Testament Greek. e.g. H7225 = 'beginning', G26 = 'love (agape)'."),
    "t.bibleN": ("bible-1, bible-2",
        "본문 카드의 이름입니다. 카드 제목 옆 숫자와 같습니다. 원어 · 사전 · 영어공부 카드의 '연결'에서 이 이름으로 따라갈 카드를 고릅니다.",
        "bible-1, bible-2",
        "Names of the Bible cards — the number next to each card title. The 'link' menu of the interlinear, lexicon and study cards uses these names."),
    # ---- 왼쪽 아이콘 줄
    "r.viewer": ("성경 보기", "성경 카드들이 놓인 기본 화면으로 돌아갑니다.",
        "Bible", "Back to the main screen with your cards."),
    "r.output": ("출력 설정",
        "구절을 복사할 때 클립보드에 어떤 모양으로 넣을지 정합니다. 책 이름 · 장절 표기 · 괄호 · 줄바꿈과, 모니터링 · 검색 · 장바구니에서 복사할 역본과 순서를 고릅니다. 항목마다 ?가 있습니다.",
        "Output Settings",
        "Choose how copied verses look on the clipboard (book name, chapter:verse style, brackets, line breaks) and which versions are copied from monitoring, search and the cart. Each row has its own ?."),
    "r.search": ("검색",
        "낱말 · 구절 · 원어 번호로 성경을 찾습니다. 모니터링 중에는 다른 앱에서 #사랑처럼 #을 붙여 복사해도 이 화면이 열리며 검색됩니다.",
        "Search",
        "Find words, references or original-language numbers. While monitoring, copying #love (with #) in another app also opens this screen and searches."),
    "r.log": ("클립보드 로그",
        "이번에 복사한 구절(모니터링 · 본문 클릭 · 검색)이 최신 것부터 쌓입니다. 줄을 누르면 그 구절로 가면서 다시 복사됩니다. 앱을 닫으면 비워집니다.",
        "Clipboard Log",
        "Verses copied this session (monitoring, card clicks, search), newest first. Click a row to jump there and copy it again. Cleared when the app closes."),
    "r.cart": ("장바구니",
        "설교 · 발표에 쓸 구절을 모아 두는 곳입니다. 검색 결과나 로그의 ＋로 담고, 한꺼번에 복사하거나 자막 창에 순서대로 띄웁니다.",
        "Cart",
        "Collect verses for a sermon or talk. Add them with ＋ in search results or the log, copy them all at once, or show them in order on the subtitle window."),
    "r.notes": ("묵상 노트",
        "본문 절마다 적어 둔 묵상 노트를 성경 순서로 모아 봅니다. 줄을 누르면 그 절로 갑니다.",
        "Meditation Notes",
        "All the notes you wrote on verses, in Bible order. Click a row to go to that verse."),
    "r.subtitle": ("자막 창 열기",
        "예배 화면(빔프로젝터)에 띄울 자막 창을 엽니다. 장바구니에 담은 구절이 순서대로 큰 글씨로 나오고, 글줄은 뜻이 끊기지 않게 나뉩니다. 장바구니에 없는 구절은 F9로 바로 띄웁니다. 자막에는 맨 앞 역본 하나만 나옵니다.",
        "Open subtitle window",
        "Opens a window for the projector. Verses in the cart appear in order in large text, broken into lines where the meaning allows. Use F9 to show a verse that is not in the cart. Only the first version is shown."),
    "r.tour": ("사용 안내 다시 보기",
        "처음 실행할 때 나온 둘러보기 안내를 다시 봅니다. 안내 중에는 → · Enter 다음, ← 이전, Esc 끝내기.",
        "Replay the tour",
        "Shows the first-run tour again. During the tour: → or Enter next, ← back, Esc quit."),
    "r.theme": ("테마 전환 (☀/🌙)",
        "밝은 화면과 어두운 화면을 오갑니다. 종이 · 숲 같은 테마를 쓰다가 누르면 기본 밝게/어둡게로 바뀝니다. 원래 테마는 설정 › 테마에서 다시 고르세요(직접 만든 색은 지워지지 않습니다).",
        "Toggle Theme (☀/🌙)",
        "Switches between light and dark. If you use a theme like Paper or Sage, this switches to plain light/dark; pick your theme again in Settings › Theme (custom colors are kept)."),
    "r.settings": ("설정 (⚙)",
        "언어 · 화면 · 읽기 · 클립보드 · 검색 등 앱 전체 설정 창을 엽니다. 항목마다 ?가 있습니다.",
        "Settings (⚙)",
        "Opens app-wide settings: language, look, reading, clipboard, search. Each row has its own ?."),
    "r.dot": ("아이콘의 빨간 점", "열어 보지 않은 새 항목이 있다는 표시입니다.",
        "Red dot on an icon", "There is something new you have not opened yet."),
    # ---- 위쪽 줄
    "top.monitor": ("모니터링 시작 / 중지",
        "켜 두면 다른 프로그램(한글 · 워드 · 카톡)에서 '요 3:16'을 복사할 때 클립보드가 저절로 본문 '요 3:16 하나님이 세상을…'으로 바뀝니다. 그대로 Ctrl+V 하면 본문이 붙습니다. '요 3'처럼 장만 복사하면 그 장 전체가 들어갑니다. 본문 카드도 그 구절로 이동합니다.\n주의: 문장 안에 구절 표기가 섞인 글('오늘 본문은 요 3:16')을 복사해도 본문으로 바뀝니다. 일반 글을 복사할 때는 모니터링을 끄세요.",
        "Start / stop monitoring",
        "While on, copying 'John 3:16' in another program (Word, a chat app…) turns the clipboard into the verse text, ready to paste with Ctrl+V. Copying just 'John 3' gives the whole chapter. The Bible card jumps there too.\nNote: text that merely contains a reference ('today we read John 3:16') is also replaced. Turn monitoring off when copying ordinary text."),
    "top.status": ("상태 표시", "지금 클립보드를 지켜보고 있는지(모니터링 중 / 대기 중) 보여 줍니다.",
        "Status", "Shows whether the clipboard is being watched (monitoring / idle)."),
    "top.update": ("업데이트 확인", "새 버전이 있는지 확인합니다. 있으면 아래에 업데이트 줄이 나옵니다.",
        "Check for Updates", "Checks for a newer version. If there is one, an update bar appears."),
    "top.install": ("지금 업데이트",
        "새 버전을 내려받아 앱을 닫고 바꿔 끼운 뒤 다시 엽니다. 설정과 성경 파일은 그대로 남습니다.",
        "Update Now",
        "Downloads the new version, closes the app, swaps it in and reopens. Settings and Bible files are kept."),
    "top.releases": ("릴리스 페이지",
        "새 버전 설명과 설치 파일이 있는 웹 페이지를 엽니다. 직접 받아 설치할 때 씁니다.",
        "Releases Page", "Opens the web page with release notes and installers, for installing by hand."),
    "top.skip": ("이 버전 건너뛰기", "이 버전은 다시 알리지 않습니다. 그다음 버전이 나오면 다시 알립니다.",
        "Skip This Version", "Stops reminding you about this version. You will be told about the next one."),
    "top.close": ("업데이트 줄 ✕", "이번만 닫습니다. 다음에 앱을 열거나 확인하면 다시 나옵니다.",
        "Update bar ✕", "Hides the bar for now. It comes back next time you open the app or check."),
    "top.whatsnew": ("새 기능 창",
        "업데이트 뒤 처음 열면 나옵니다. [새 기능 둘러보기]로 바뀐 점을 안내받거나 [확인] · [다시 보지 않기]로 닫습니다.",
        "What's new",
        "Appears the first time after an update. Take the tour of what changed, or close it with [OK] / [Don't show again]."),
    "top.forced": ("필수 업데이트 창", "이 버전은 더 쓸 수 없어 업데이트해야 합니다. 닫을 수 없습니다.",
        "Required update", "This version can no longer be used and must be updated. It cannot be dismissed."),
    # ---- 자막 창
    "sub.flip": ("넘기기",
        "자막 창을 한 번 누른 뒤 → 또는 PageDown은 다음, ← 또는 PageUp은 이전입니다. 긴 구절은 여러 장으로 나뉘고 오른쪽 아래에 '1 / 3'처럼 나옵니다. 장을 다 넘기면 장바구니의 다음 구절로 갑니다.",
        "Next / previous",
        "Click the subtitle window once, then → or PageDown for next, ← or PageUp for previous. Long verses are split into pages ('1 / 3'). After the last page it moves to the next verse in the cart."),
    "sub.f9": ("F9 (맥 ⌘J)", "자막에 띄울 구절을 바로 입력합니다. 예) 마 18:19-20",
        "F9 (Mac ⌘J)", "Type a verse to show on the subtitle window right away, e.g. Matt 18:19-20."),
    # ---- 단축키
    "k.f2": ("F2 (맥 ⌘K)",
        "빠른 이동: 구절을 쳐서 바로 갑니다. 예) 요 3:16 · 22(지금 장의 22절) · 22-24 · 44장 · 44:22(지금 책). 낱말을 치면 가장 알맞은 구절로 갑니다.",
        "F2 (Mac ⌘K)",
        "Quick jump: type where to go. e.g. John 3:16 · 22 (verse 22 of this chapter) · 22-24 · 44:22 (this book). A word jumps to the best match."),
    "k.f9": ("F9 (맥 ⌘J)", "자막 창에 띄울 구절 입력.", "F9 (Mac ⌘J)", "Type a verse for the subtitle window."),
    "k.f11": ("F11 (맥 ⌘Enter)",
        "고른 카드를 발표 화면(전체 화면)으로. 위에 '창세기 3장'처럼 지금 위치가 늘 보입니다. 발표 중에는 절을 눌러도 복사되지 않습니다(우클릭과 끌어서 고르기는 됨). ＋ / −로 글자 크기, Esc로 끝내기.",
        "F11 (Mac ⌘Enter)",
        "Presents the selected card full screen, with the current place shown on top. Clicking a verse does not copy while presenting (right-click and drag-select still work). ＋ / − change the text size, Esc ends."),
    "k.lr": ("← →", "고른 카드의 이전 장 / 다음 장.", "← →", "Previous / next chapter of the selected card."),
    "k.scroll": ("↑ ↓ · PageUp/Down · 휠", "고른 카드를 몇 줄 / 한 화면씩 부드럽게 스크롤합니다.",
        "↑ ↓ · PageUp/Down · wheel", "Smoothly scrolls the selected card by a few lines / a screen."),
    "k.esc": ("Esc", "열린 메뉴 · 설정 창 · 입력창을 닫습니다.", "Esc", "Closes an open menu, settings window or input box."),
    "k.ctrlenter": ("Ctrl+Enter", "메모: 커서 줄의 구절을 본문으로 · 묵상 노트: 저장.",
        "Ctrl+Enter", "Notes card: turn the reference on the current line into text · Note: save."),
    # ---- 도구 줄
    "ctl.chips": ("역본 칩",
        "본문 카드에 함께 보여 줄 역본들입니다. 모든 본문 카드에 같이 적용되고, 본문 절을 눌러 복사할 때도 이 역본들이 복사됩니다. 끌어서 순서를 바꾸고 ✕로 뺍니다(하나는 꼭 남아야 함). 맨 앞 역본은 책 · 장 이름, 검색 기본 역본, 자막에 쓰입니다.",
        "Version chips",
        "Versions shown together on the Bible cards — all cards use them, and clicking a verse copies these versions. Drag to reorder, ✕ to remove (at least one stays). The first one names books and chapters, is the default for search, and is used for subtitles."),
    "ctl.veradd": ("＋ (역본 추가)", "본문에 함께 보일 역본을 하나 더합니다.",
        "＋ (add version)", "Adds one more version to show on the Bible cards."),
    "ctl.bible": ("＋ 본문", "성경 본문 카드를 하나 더 엽니다(최대 4개). 카드마다 다른 책 · 장을 볼 수 있습니다.",
        "＋ Text", "Opens another Scripture card (up to 4). Each card can show a different place."),
    "ctl.inter": ("＋ 원어",
        "원전 분해 카드를 엽니다. 연결한 본문 카드의 절을 원어 낱말과 원어 번호로 나눠 보여 줍니다.",
        "＋ Original", "Opens an interlinear card: the linked Bible card's verses split into original-language words with their numbers."),
    "ctl.study": ("＋ 영어공부",
        "영어 성경을 뜻 덩어리로 끊고 밑에 한국어 짝을 놓아 함께 읽는 카드를 엽니다.",
        "＋ English Study", "Opens a card that splits English verses into meaning chunks with the Korean pair under each."),
    "ctl.lex": ("＋ 사전",
        "원어 사전 카드를 엽니다. 원전 분해 · 영어공부 카드에서 낱말을 누르면 여기에 뜻이 나옵니다.",
        "＋ Lexicon", "Opens a lexicon card. Click a word in an interlinear or study card to see its meaning here."),
    "ctl.memo": ("＋ 메모",
        "본문 옆에 메모 카드를 엽니다(하나만). 첫 줄이 제목이 되고, 쓰는 대로 문서 폴더의 'BibleClip 메모'에 메모마다 파일로 저장됩니다.",
        "＋ Notes", "Opens a Notes card (one at a time). The first line is the title; each note is saved as its own file in Documents › 'BibleClip Notes' as you type."),
    "ctl.font": ("A− / A+", "본문 글자를 작게 / 크게 합니다.", "A− / A+", "Smaller / larger text."),
    # ---- 카드 공통
    "c.move": ("머리말 · 가장자리 끌기",
        "머리말을 끌면 카드를 원하는 자리로 옮깁니다. 가장자리나 모서리를 끌면 크기가 바뀝니다. 다른 카드나 화면 가장자리 가까이 가면 자석처럼 붙습니다.",
        "Drag the header · edges",
        "Drag the header to move the card anywhere; drag an edge or corner to resize. Cards snap to each other and to the screen edges."),
    "c.select": ("카드 누르기",
        "누른 카드는 맨 앞으로 나오고 테두리가 생깁니다. 키보드 ← → · ↑ ↓ · F2 · F11은 이 카드에 적용됩니다.",
        "Click a card", "The card comes to the front with a border. ← → · ↑ ↓ · F2 · F11 act on it."),
    "c.close": ("✕", "카드를 닫습니다.", "✕", "Closes the card."),
    "c.link": ("연결",
        "어느 본문 카드(bible-1, bible-2 …)를 따라갈지 고릅니다. 본문이 넘어가면 함께 넘어갑니다.",
        "Link", "Which Bible card (bible-1, bible-2 …) to follow. When it moves, this card moves too."),
    # ---- 본문 카드
    "b.history": ("◀ ▶",
        "이 카드에서 이전에 보던 구절 / 다음 구절로 돌아갑니다(웹 브라우저의 뒤로 · 앞으로처럼).",
        "◀ ▶", "Back / forward through the places this card showed, like a web browser."),
    "b.book": ("책 · 장 고르기", "볼 책과 장을 고릅니다.", "Book · chapter", "Pick the book and chapter."),
    "b.chapter": ("‹ ›", "이전 장 / 다음 장. 카드를 누른 뒤 ← → 키로도 됩니다.",
        "‹ ›", "Previous / next chapter. ← → also work once the card is selected."),
    "b.lock": ("자물쇠",
        "잠근 카드는 지금 보는 곳에 머뭅니다. 클립보드 · 검색 · F2로 구절이 들어오면 잠그지 않은 카드가 대신 이동합니다(잠근 카드가 이미 그 장을 보고 있으면 그 자리에서 절만 표시). 본문 카드가 둘 이상일 때만 쓸 수 있고, 하나는 꼭 열어 두어야 합니다.",
        "Lock",
        "A locked card stays where it is. Verses from the clipboard, search or F2 go to an unlocked card instead (if the locked card already shows that chapter, the verse is highlighted there). Needs two or more Bible cards, and one must stay unlocked."),
    "b.click": ("절 한 번 누르기",
        "그 절이 복사됩니다(위쪽 역본 칩의 역본, 출력 설정 모양으로). 발표 화면(F11)에서는 실수 방지로 꺼집니다.",
        "Click a verse",
        "Copies that verse (in the versions of the chips at the top, in your output style). Off while presenting (F11)."),
    "b.drag": ("여러 절 끌어서 고르기",
        "걸친 절들이 한꺼번에 복사되고, 형광펜 색(노랑 · 초록 · 파랑 · 분홍)을 고르는 작은 창이 뜹니다. 색을 고르면 그 글자에 형광펜이 칠해집니다.",
        "Drag across verses",
        "Copies all the verses you cover and shows a highlighter palette (yellow · green · blue · pink). Pick a color to highlight that text."),
    "b.hl": ("형광펜 칠한 곳 누르기", "색을 바꾸거나 ✕로 지웁니다.",
        "Click a highlight", "Change its color or remove it with ✕."),
    "b.ctx": ("절 우클릭",
        "구절 복사 · 묵상 노트 쓰기/수정 · 장바구니에 담기 · 메모에 넣기 · 원전 분해 보기.",
        "Right-click a verse", "Copy · write/edit a meditation note · add to cart · add to Notes card · show interlinear."),
    "b.note": ("📄 표시", "묵상 노트가 있는 절입니다. 누르면 노트를 열어 고칩니다.",
        "📄 mark", "This verse has a note. Click to open and edit it."),
    "b.notewin": ("묵상 노트 창", "[저장](Ctrl+Enter) · [취소](Esc) · [삭제].",
        "Note window", "[Save] (Ctrl+Enter) · [Cancel] (Esc) · [Delete]."),
    # ---- 원전 분해
    "i.source": ("소스 역본",
        "어느 역본을 기준으로 원어를 짝지을지 고릅니다. 한국어로 보려면 개역한글S, 영어로 보려면 KJV+나 BSB를 고르세요.",
        "Source version",
        "Which version to pair with the original words. Pick a Korean Strong's version to read in Korean, KJV+ or BSB for English."),
    "i.code": ("원어 번호(H/G) 누르기 · 올리기",
        "누르면 사전 카드에 뜻이 나옵니다(사전 카드가 없으면 저절로 생김). 마우스만 올려도 짧은 뜻이 뜹니다.",
        "Click / hover a number (H/G)",
        "Click to show the meaning in a lexicon card (one is opened if needed). Hover for a short meaning."),
    "i.ctx": ("원어 낱말 우클릭",
        "그 낱말 사전을 별도 창으로 엽니다. 창마다 한국어 / 영어를 따로 고를 수 있습니다.",
        "Right-click a word", "Opens that word's lexicon entry in its own window, with its own Korean/English choice."),
    # ---- 사전
    "l.lang": ("사전 언어 (한/영)",
        "원어 뜻풀이를 한국어 사전으로 볼지 영어 사전으로 볼지 고릅니다. 모든 사전 카드에 함께 적용됩니다.",
        "Lexicon language (KO/EN)", "Korean or English definitions. Applies to every lexicon card."),
    "l.link": ("연결",
        "어느 본문 카드를 따르는 원어 카드에서 누른 낱말을 받을지 고릅니다. 영어공부 카드에서 누른 낱말은 모든 사전 카드에 나옵니다.",
        "Link",
        "Show words clicked in the interlinear card that follows this Bible card. Words clicked in a study card show in every lexicon card."),
    "l.code": ("뜻풀이 속 번호", "다른 원어 번호를 누르면 그 뜻으로 넘어갑니다.",
        "Numbers in a definition", "Click another number to go to its entry."),
    # ---- 영어공부
    "s.link": ("단독 / bible-N",
        "단독: 이 카드만 따로 넘깁니다. bible-N: 그 본문 카드를 따라 장과 스크롤이 함께 움직이고, 이 카드에서 장을 넘기면 본문 카드도 같이 넘어갑니다.",
        "Standalone / bible-N",
        "Standalone: this card moves on its own. bible-N: follows that Bible card's chapter and scroll, and turning chapters here turns that card too."),
    "s.nav": ("책 · 장 · ‹ ›",
        "본문 카드와 같습니다. 이 카드를 한 번 눌러 두면 ← → · F2 · F11도 이 카드에 적용됩니다.",
        "Book · chapter · ‹ ›", "Same as the Bible card. Select this card and ← → · F2 · F11 act on it."),
    "s.versions": ("영어 역본 / 한국어 역본", "짝지어 볼 영어 성경과 한국어 성경을 고릅니다.",
        "English / Korean version", "The English and Korean Bibles to pair."),
    "s.tip": ("미리보기 켬/끔",
        "켜면 영어 낱말에 마우스만 올려도 원어 뜻이 짧게 뜹니다. 끄면 눌러야 사전 카드에 나옵니다.",
        "Preview on/off", "On: hover an English word for a short original-language meaning. Off: click to show it in the lexicon card."),
    "s.word": ("낱말 누르기 · 덩어리에 마우스",
        "영어 낱말을 누르면 사전 카드 맨 위에 '성경 속 번역 · 일반 뜻'이 나옵니다. 덩어리에 마우스를 올리면 짝인 한국어가 함께 밝아집니다.",
        "Click a word · hover a chunk",
        "Click an English word to see how the Bible translates it and its general meaning at the top of the lexicon card. Hover a chunk to light up its Korean pair."),
    # ---- 메모
    "m.list": ("메모 이름 목록",
        "저장된 메모를 최근 고친 순서로 보여 줍니다. 골라서 엽니다(메모 카드는 하나만 열리므로 여기서 바꿔 엽니다).",
        "Note list", "Saved notes, most recently edited first. Pick one to open it (only one Notes card is open at a time)."),
    "m.new": ("＋ (새 메모)", "빈 메모를 새로 시작합니다.", "＋ (new note)", "Starts a new empty note."),
    "m.capture": ("받아 적기 (처음엔 켜짐)",
        "켜져 있으면 클립보드 모니터링으로 바뀐 구절 본문이 이 메모에도 자동으로 들어갑니다(설교 들으며 받아 적기). 끄면 메모에 들어가지 않습니다.",
        "Capture (on by default)",
        "While on, verse text produced by clipboard monitoring is also added to this note — handy during a sermon. Off: nothing is added."),
    "m.copy": ("복사",
        "메모 전체를 복사합니다. 메모에서 '요 3:16'처럼 구절 하나만 골라 Ctrl+C 하면 그 구절 본문이 복사됩니다.",
        "Copy", "Copies the whole note. Select just a reference like 'John 3:16' in the note and press Ctrl+C to copy the verse text."),
    "m.folder": ("폴더", "메모가 저장된 폴더를 열거나 다른 폴더로 바꿉니다(옵시디언 금고 폴더도 됩니다).",
        "Folder", "Open the notes folder or switch to another one (an Obsidian vault works too)."),
    "m.status": ("저장 상태 (… / 저장됨)",
        "쓰다 멈추면 1초 안에 저절로 저장됩니다. 글을 모두 지우면 그 메모 파일도 지워집니다.",
        "Save status (… / saved)", "Saved automatically within a second after you stop typing. Erasing all the text deletes the note file."),
    "m.ctrlenter": ("Ctrl+Enter", "커서가 있는 줄의 구절 표기를 본문으로 바꿉니다.",
        "Ctrl+Enter", "Turns the reference on the current line into the verse text."),
    # ---- 검색
    "se.input": ("검색 칸",
        "낱말(사랑)을 넣으면 검색하고, 구절(창 1:1)을 넣으면 그 본문으로 바로 갑니다. 원어 번호(H7225 · G26)를 넣으면 그 원어가 쓰인 절을 찾습니다(정렬 · 좁히기 없음). 띄어 쓴 여러 낱말도 됩니다. 책 이름 앞 글자를 치면 책 이름을 골라 넣을 수 있습니다.",
        "Search box",
        "A word searches; a reference (Gen 1:1) jumps straight there; an original-language number (H7225 · G26) finds the verses using that word (no sort/filter). Several words work too. Typing the start of a book name offers book names."),
    "se.exact": ("\"따옴표\" — 정확한 낱말",
        "따옴표로 감싸면 그 낱말 그대로 찾습니다. 그냥 '간과'를 치면 끝의 '과'를 조사로 보고 '간'으로 찾지만, \"간과\"라고 치면 '간과하심'처럼 간과로 시작하는 낱말만 찾습니다('문간과'는 안 걸림). 유의어 확장은 그대로 되고, 따옴표 밖 낱말과 함께 쓸 수 있습니다(\"사랑의\" 하나님).",
        "\"Quotes\" — exact word",
        "Wrap a word in quotes to search it exactly as typed — no particle is stripped, and only words that start with it match. Synonym expansion still applies, and you can mix it with other words (\"love\" God)."),
    "se.ver": ("역본", "어느 역본에서 찾을지 고릅니다.", "Version", "Which version to search."),
    "se.mode": ("AND / OR", "여러 낱말일 때 AND = 모두 들어간 절, OR = 하나라도 들어간 절.",
        "AND / OR", "With several words: AND = verses with all of them, OR = with any of them."),
    "se.sort": ("정렬",
        "정확도순: 검색어와 가장 잘 맞는 절 먼저 · 성경순: 창세기부터 차례로 · 많이 나온 순: 검색어가 여러 번 나온 절 먼저 · 짧은 구절순 · 원래 단어 먼저: '애굽'으로 찾았다면 비슷한 말 '이집트'보다 '애굽'이 그대로 나온 절 먼저.",
        "Sort",
        "Best match first · Bible order (from Genesis) · Most occurrences first · Shortest verses first · Exact word first (the word you typed before its synonyms)."),
    "se.scope": ("전체 / 구약 / 신약", "결과를 범위로 좁힙니다. 옆 숫자는 건수입니다.",
        "All / OT / NT", "Narrow the results. The numbers are counts."),
    "se.books": ("묶음 · 책", "율법서 · 복음서 같은 묶음이나 책 하나로 좁힙니다.",
        "Groups · books", "Narrow to a group (Law, Gospels…) or one book."),
    "se.dist": ("분포 막대",
        "책마다 결과가 몇 건인지 막대 높이로 보여 줍니다. 마우스를 올리면 책 이름과 건수가 나오고, 누르면 그 책만 봅니다. 다시 누르면 전체로 돌아갑니다.",
        "Distribution bars", "How many results each book has. Hover for the book and count; click to show only that book, click again for all."),
    "se.row": ("결과 줄",
        "누르면 복사합니다(설정 › '검색 결과 클릭 시 본문으로 이동'을 켜면 본문 이동도). ＋는 장바구니에 담습니다.",
        "Result row", "Click to copy (and jump, if Settings › 'Go to verse when clicking a result' is on). ＋ adds it to the cart."),
    "se.more": ("더 보기", "결과는 200개씩 보여 줍니다. 눌러서 더 봅니다.",
        "Show more", "Results come 200 at a time. Click for more."),
    # ---- 로그
    "lg.what": ("무엇이 쌓이나",
        "이번에 복사한 구절(모니터링 · 본문 클릭 · 검색)이 최신 것부터 쌓입니다. 앱을 닫으면 비워집니다.",
        "What appears here", "Verses copied this session (monitoring, card clicks, search), newest first. Cleared when the app closes."),
    "lg.row": ("줄 누르기", "그 구절로 가면서 다시 복사됩니다.", "Click a row", "Jumps to the verse and copies it again."),
    "lg.add": ("＋", "장바구니에 담습니다.", "＋", "Adds it to the cart."),
    # ---- 장바구니
    "ca.row": ("줄 누르기 · 끌기",
        "누르면 다시 복사됩니다. 설정 › '검색 결과 클릭 시 본문으로 이동'을 켜 두면 본문도 이동합니다. 끌어서 순서를 바꿉니다.",
        "Click · drag a row", "Click to copy again (and jump, if that setting is on). Drag to reorder."),
    "ca.x": ("줄의 ✕ · 체크칸", "✕는 이 구절만 빼기, 체크는 [선택 추출]에 넣기입니다.",
        "Row ✕ · checkbox", "✕ removes this verse; the checkbox includes it in [Extract selected]."),
    "ca.clear": ("비우기", "모두 지웁니다. 한 번 더 눌러야 지워집니다.",
        "Clear", "Removes everything. Click twice to confirm."),
    "ca.extract": ("전체 선택 · 선택 추출 · 전체 추출",
        "체크한 구절만, 또는 전부를 지금 출력 설정 모양으로 한꺼번에 복사합니다.",
        "Select all · extract selected · extract all", "Copies the checked verses, or all of them, at once in your output style."),
    "ca.popout": ("새 창",
        "장바구니를 따로 창으로 띄웁니다. 다른 모니터에 띄워 둘 수 있습니다. 줄을 누르면 복사되고 본문 창이 그 구절로 갑니다. 끌어서 순서 바꾸기 · ✕ 빼기 · [전체 추출]도 됩니다. 메인 장바구니와 함께 바뀝니다.",
        "Pop out",
        "Opens the cart in its own window, e.g. on another monitor. Clicking a row copies it and moves the main window there. Reorder, remove and extract work too; it stays in sync with the main cart."),
    "ca.subtitle": ("자막 창과 함께", "자막 창은 장바구니에 담긴 순서대로 구절을 띄웁니다.",
        "With the subtitle window", "The subtitle window shows the cart's verses in this order."),
    # ---- 노트
    "no.row": ("줄 누르기", "그 절로 갑니다. 체크하면 복사 · 저장 대상에 들어갑니다.",
        "Click a row", "Goes to that verse. Check it to include it in copy / save."),
    "no.reload": ("새로고침", "노트를 다시 읽습니다.", "Refresh", "Reads the notes again."),
    "no.copy": ("선택 복사 · 파일로 저장",
        "체크한 노트만 복사하거나 .txt 파일로 저장합니다. 아무것도 체크하지 않으면 전체가 대상입니다.",
        "Copy selected · save to file", "Copies or saves (.txt) the checked notes — all of them if none is checked."),
    # ---- 출력 순서
    "o.list": ("역본 목록",
        "모니터링 · 검색 · 로그 · 장바구니로 복사할 때 넣을 역본과 순서입니다. 여러 개면 1번부터 차례로 붙습니다. ↑ ↓로 순서를 바꾸고 ✕로 뺍니다.\n본문 카드에서 절을 직접 눌러 복사할 때는 이 목록이 아니라 위쪽 역본 칩의 역본이 복사됩니다(모양은 똑같이 따릅니다).",
        "Version list",
        "Versions copied by monitoring, search, the log and the cart, in this order. Use ↑ ↓ to reorder and ✕ to remove.\nClicking a verse in a Bible card copies the versions of the chips at the top instead (same style)."),
    "o.add": ("＋ 역본 추가", "복사에 쓸 역본을 더합니다.", "＋ Add version", "Adds a version to copy."),
    "o.file": ("＋ 성경 파일 추가…", "가지고 있는 성경 파일(.SQLite3 · .zip)을 골라 앱에 넣습니다.",
        "+ Add Bible files…", "Pick a Bible file you have (.SQLite3 · .zip) to add it."),
    "o.folder": ("성경 폴더 열기",
        "추가한 성경 파일이 있는 폴더를 엽니다. 파일을 지우거나 여러 개를 한꺼번에 넣을 때 씁니다.",
        "Open Bible folder", "Opens the folder with your added Bible files — to delete files or add many at once."),
    "o.refresh": ("성경 목록 다시 읽기",
        "폴더에 성경 파일을 직접 넣거나 지운 뒤 누르면 목록에 반영됩니다.",
        "Reload Bible list", "After adding or deleting files in the folder by hand, click to update the list."),
    "o.preview": ("미리보기", "지금 설정으로 복사하면 이렇게 들어간다는 예시(요 1:1-3)입니다.",
        "Preview", "What a copy looks like with the current settings (John 1:1-3)."),
    # ---- 출력 설정 줄 (하나씩)
    "fmt.book_name": ("책 이름", "요한복음 3:16 (정식) ↔ 요 3:16 (약칭)",
        "Book name", "Full name (John 3:16 in Korean: 요한복음) or abbreviation (요)."),
    "fmt.chapter_verse_format": ("장절 표기", "3:16 ↔ 3장 16절", "Chapter/verse", "3:16 or 3장 16절 (Korean style)."),
    "fmt.bracket_style": ("괄호", "구절 표기를 괄호로 감쌀지. 예) [요 3:16] · (요 3:16)",
        "Brackets", "Wrap the reference in brackets: [John 3:16] · (John 3:16)."),
    "fmt.ref_position": ("표기 위치", "구절 표기를 본문 앞에 둘지 뒤에 둘지.",
        "Reference position", "Put the reference before or after the text."),
    "fmt.range_symbol": ("범위 기호", "여러 절일 때 1-3 ↔ 1~3", "Range symbol", "1-3 or 1~3 for several verses."),
    "fmt.ref_body_separator": ("구분 기호",
        "구절 표기와 본문 사이에 넣을 기호. 요 3:16 - 하나님이… / 요 3:16: 하나님이… / 요 3:16 하나님이…",
        "Separator", "Between the reference and the text: 'John 3:16 - For God…' / 'John 3:16: For God…' / 'John 3:16 For God…'"),
    "fmt.output_mode": ("출력 방식",
        "여러 절을 한 문단으로 이을지(한 줄로), 절마다 줄을 바꿀지(줄마다). 줄마다는 각 줄 앞에 절 번호가 붙습니다.",
        "Layout", "Several verses as one paragraph, or one line per verse (each line starts with its verse number)."),
    "fmt.newline_show_cv": ("줄마다 장:절 표시",
        "'줄마다'로 여러 절을 복사할 때 각 줄 앞의 번호를 절만(16) 쓸지, 장:절(3:16)로 쓸지 정합니다.",
        "Chapter:verse on each line", "With one line per verse: number each line 16 or 3:16."),
    "fmt.show_version_header": ("버전 헤더 출력",
        "복사한 글 맨 앞에 [KRV]처럼 역본 약어를 붙입니다. 여러 역본을 한꺼번에 복사할 때 어느 것이 어느 역본인지 구분됩니다.",
        "Version header", "Starts the copy with the version code like [KJV] — useful when several versions are copied."),
    "fmt.hide_reference": ("장절 표기 숨기기 (본문만)", "구절 표기 없이 본문 글만 복사합니다.",
        "Hide reference (text only)", "Copies only the verse text, without the reference."),
    "fmt.custom": ("클립보드 매직 포맷터",
        "위 설정 대신 내가 짠 틀로 복사합니다. 태그를 누르면 커서 자리에 들어갑니다.\n{book_full} 책 정식 이름 · {book_short} 약칭 · {chap} 장 · {verse} 절 · {content} 본문 · {version} 역본 이름 · {content2} {version2} 둘째 역본 본문 · 이름(출력 순서에 역본이 둘 이상일 때만 채워짐 — 한/영 대조 복사).\n예) [{book_full} {chap}:{verse}] {content}",
        "Clipboard magic formatter",
        "Copy with your own template instead of the settings above. Click a tag to insert it at the cursor.\n{book_full} full book name · {book_short} abbreviation · {chap} chapter · {verse} verse · {content} text · {version} version name · {content2} {version2} the second version's text and name (only when the output order has two or more versions — for bilingual copies).\ne.g. [{book_full} {chap}:{verse}] {content}"),
    # ---- 설정 창 (하나씩)
    "set.uiLang": ("표시 언어", "화면 글을 한국어 / English로 바꿉니다. 사전 언어도 기본으로 이를 따릅니다.",
        "Display language", "Korean or English screens. The lexicon language follows it by default."),
    "set.theme": ("테마",
        "색 견본 중 하나를 고르거나 '직접 만들기'로 바탕(밝게/어둡게) · 배경 · 글자 · 강조색을 정합니다. '가져오기'는 기존 테마에서 시작합니다. 글자가 잘 안 보일 만큼 대비가 낮으면 경고가 나옵니다.",
        "Theme",
        "Pick a swatch, or 'Make your own' to set the base (light/dark), background, text and accent colors. 'Start from' copies an existing theme. A warning appears if the contrast is too low to read."),
    "set.showHelp": ("버튼 옆 ? 도움말",
        "이런 ? 표시를 보일지 정합니다. 익숙해지면 꺼서 화면을 깔끔하게 할 수 있습니다. 다시 켜려면 설정 › 화면에서 켭니다.",
        "? help buttons", "Show these ? buttons. Turn them off once you know your way around; turn them back on in Settings › Look."),
    "set.font": ("읽기 글꼴",
        "본문 글꼴입니다. 나눔고딕 · 나눔명조가 기본으로 들어 있습니다. 다른 글꼴 파일(.ttf · .otf · .woff)을 데이터 폴더의 fonts 폴더에 넣으면 목록에 나옵니다. 자막 창도 이 글꼴을 씁니다.",
        "Reading font",
        "The font for verse text. Nanum Gothic and Nanum Myeongjo are built in; put other font files (.ttf · .otf · .woff) in the data folder's fonts folder to add them. The subtitle window uses it too."),
    "set.viewMode": ("본문 보기",
        "역본을 여럿 골랐을 때, 절마다 위아래로 겹쳐 볼지(절별 대조) 역본별로 좌우 칸을 나눠 볼지(병렬 독서) 정합니다.",
        "Reading layout", "With several versions: verse by verse, stacked (interleaved), or one column per version (side by side)."),
    "set.subtitle": ("자막 배색",
        "자막 창의 배경 · 글자색입니다. 투사 화면에서는 대비가 큰 색이 잘 보입니다. '앱 테마'는 지금 쓰는 앱 색 테마를 그대로 씁니다.",
        "Subtitle colors", "Background and text colors of the subtitle window. High contrast reads best on a projector. 'App theme' uses your current app color theme."),
    "set.poll": ("확인 간격",
        "모니터링이 클립보드를 얼마나 자주 확인할지 정합니다. 보통은 '기본'이면 됩니다. 복사 뒤 바뀌기까지 느리게 느껴지면 '빠름'을 고르세요(CPU를 조금 더 씀).",
        "Check interval", "How often monitoring checks the clipboard. 'Default' suits most people; choose 'Fast' if replacing feels slow (uses a little more CPU)."),
    "set.alias": ("약칭 관리",
        "나만의 책 이름 약칭을 등록합니다(예: 1요 → 요한1서). 약칭을 쓰고 [책 선택]에서 책을 고른 뒤 [추가] 또는 Enter. 목록의 ✕로 지웁니다. 숫자는 이름 맨 앞에만 됩니다. 이미 다른 책으로 읽히는 이름(예: 요한)은 등록되지 않습니다.",
        "Abbreviations",
        "Register your own book abbreviations (e.g. 1요 → 1 John). Type it, pick the book, then [Add] or Enter; ✕ deletes. Digits only at the start. Names already read as another book are refused."),
    "set.searchNav": ("검색 결과 클릭 시 본문으로 이동",
        "켜면 검색 결과나 장바구니 줄을 누를 때 복사와 함께 본문 카드도 그 절로 이동합니다.",
        "Go to verse when clicking a result", "When on, clicking a search result or a cart row also moves the Bible card there."),
    "set.autoCopy": ("검색 시 최고 점수 결과 자동 복사",
        "켜면 검색하자마자 가장 알맞은 결과가 클립보드와 로그에 들어갑니다. 정렬을 바꿔도 '정확도 1위'가 복사되고, 검색할 때마다 클립보드가 바뀝니다.",
        "Auto-copy the top result", "When on, the best match is copied (and logged) as soon as you search — the best match even if you sort differently. The clipboard changes with every search."),
    "set.syn": ("유의어 확장 검색", "옛말과 요즘 말을 함께 찾습니다(이집트↔애굽, 자비↔긍휼).",
        "Synonym search", "Also finds older and modern word forms together (Egypt ↔ 애굽, mercy ↔ 긍휼)."),
    "set.autoUpdate": ("시작 시 자동으로 업데이트 확인", "켜면 앱을 열 때 새 버전이 있는지 봅니다(설치는 직접 누를 때만).",
        "Check for updates at start", "When on, checks for a new version when the app opens (installs only when you click)."),
    "set.info": ("데이터 폴더 · GitHub · 설정 초기화",
        "데이터 폴더 열기: 설정 · 성경 파일 · 글꼴 · 노트가 있는 폴더(메모는 문서 폴더의 'BibleClip 메모').\nGitHub 열기: BibleClip 홈페이지(새 버전 · 설명).\n설정 초기화: 두 번 눌러야 실행. 카드 배치 · 색 테마 · 역본 선택 · 출력 모양까지 처음으로 돌아가고 사용 안내가 다시 나옵니다. 성경 파일 · 묵상 노트 · 형광펜 · 장바구니 · 약칭 · 메모 파일은 지워지지 않습니다(메모 폴더를 바꿨다면 기본 폴더로).",
        "Data folder · GitHub · reset",
        "Open data folder: settings, Bible files, fonts and notes (Notes-card files are in Documents › 'BibleClip Notes').\nOpen GitHub: the BibleClip home page (new versions, info).\nReset settings: click twice. Card layout, theme, versions and output style go back to the start and the tour shows again. Bible files, notes, highlights, the cart, abbreviations and note files are kept (a changed notes folder goes back to the default)."),
}


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def locale_keys():
    ko, en = {}, {}
    for g, (k, e) in TITLES.items():
        ko[f"help.title.{g}"], en[f"help.title.{g}"] = k, e
    for s, (k, e) in SECS.items():
        ko[f"help.sec.{s}"], en[f"help.sec.{s}"] = k, e
    for i, (kn, kd, en_n, en_d) in ITEMS.items():
        ko[f"help.item.{i}.n"], ko[f"help.item.{i}.d"] = kn, kd
        en[f"help.item.{i}.n"], en[f"help.item.{i}.d"] = en_n, en_d
    return ko, en


def check():
    for g, ids in GROUPS.items():
        assert g in TITLES, g
        for i in ids:
            if i.startswith("#"):
                assert i[1:] in SECS, i
            else:
                assert i in ITEMS, (g, i)


HELP_LINE = re.compile(r'^\s*"help\.(title|sec|item)\.')


def write_locale(lang, keys):
    """help.* 줄만 지우고 끝에 다시 붙인다(손으로 둔 빈 줄 · 순서는 그대로)."""
    path = os.path.join(ROOT, "web", "locales", f"{lang}.json")
    with open(path, encoding="utf-8", newline="") as f:
        src = f.read()
    nl = "\r\n" if "\r\n" in src else "\n"
    lines = [ln for ln in src.split(nl) if not HELP_LINE.match(ln)]
    while lines and not lines[-1].strip():
        lines.pop()
    assert lines[-1].strip() == "}", path
    lines.pop()
    while lines and not lines[-1].strip():
        lines.pop()
    if not lines[-1].rstrip().endswith((",", "{")):
        lines[-1] = lines[-1].rstrip() + ","
    body = [f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)},"
            for k, v in keys.items()]
    body[-1] = body[-1][:-1]
    out = nl.join(lines + body + ["}", ""])
    json.loads(out)   # 깨진 JSON 은 쓰지 않는다
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(out)


def write_groups():
    path = os.path.join(ROOT, "web", "js", "help.js")
    with open(path, encoding="utf-8", newline="") as f:
        src = f.read()
    nl = "\r\n" if "\r\n" in src else "\n"
    body = json.dumps(GROUPS, ensure_ascii=False, indent=2).replace("\n", nl + "  ")
    new, n = re.subn(r"/\*GROUPS\*/.*?/\*END\*/", lambda m: "/*GROUPS*/" + body + "/*END*/", src, flags=re.S)
    assert n == 1, "help.js 에 /*GROUPS*/ … /*END*/ 블록이 없습니다"
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(new)


if __name__ == "__main__":
    check()
    ko, en = locale_keys()
    write_locale("ko", ko)
    write_locale("en", en)
    write_groups()
    print(f"help: {len(GROUPS)} groups, {len(ITEMS)} items")
