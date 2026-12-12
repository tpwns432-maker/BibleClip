// BibleClip web frontend — 메모 카드(메모마다 .md 파일 하나, 이름 = 첫 줄).
// Shares global scope with core.js / cards.js / search-notes.js (loaded after cards.js).
// 저장은 백엔드(bibleclip/memo.py · routes/memo.py): 문서\BibleClip 메모\<제목>.md.
// 데스크톱 · 안드로이드(Bridge.kt — 앱 안 filesDir/memos, 폴더 메뉴 · 받아 적기 없음, 대신 공유).
// 웹판에는 백엔드가 없어 '＋ 메모' 를 숨긴다.

"use strict";

  const Memo = (() => {
    const SAVE_MS = 800;           // 쓰다 멈추면 이만큼 뒤에 저장
    const st = new Map();          // cardId → {dirty, timer, loaded, chain, dir}
    const FOLDER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

    const COPY = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
    const SHARE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';

    // 웹판도 휴대폰 화면에선 platform 을 "android" 로 단다 — 진짜 폰 앱(BibleClipNative)만 메모가 있다.
    const available = () => {
      const pf = window.pywebview && window.pywebview.platform;
      if (!hasBridge() || pf === "web") return false;
      return pf !== "android" || !!window.BibleClipNative;
    };

    // 고른 글 '전체'가 구절 하나인가(문장 속 구절은 아님) — 복사하면 본문으로 바꿀지 정한다.
    // 요 3:16 · 요3:16-18 · 요한복음 3장 16절 · 시편 23편 · 1 John 4:8 · John 3:16,18
    // 한글 책 이름은 띄어 쓰지 않는다(요한1서 · 고린도전서) — "좋은 날 요 3:16" 같은 문장을 구절로 보지 않게.
    // 영어는 두 낱말까지(1 John · Song of Solomon).
    const PURE_REF = /^(?:(?:[1-3]\s?)?[가-힣]{1,7}(?:[1-3][가-힣])?|(?:[1-3]\s?)?[A-Za-z][A-Za-z.]*(?:\s[A-Za-z.]+){0,2})\s*\d{1,3}\s*(?::|장|편)\s*(?:\d{1,3}(?:\s*[-~,]\s*\d{1,3})*\s*절?)?$/;
    const isPureRef = (s) => s.length <= 40 && !s.includes("\n") && PURE_REF.test(s);

    const pad = (n) => String(n).padStart(2, "0");
    // 목록의 고친 때: 오늘이면 '오늘 14:30', 올해면 '11.24', 아니면 '2025.11.24'
    function whenLabel(mtime) {
      const d = new Date(mtime * 1000), now = new Date();
      if (d.toDateString() === now.toDateString()) return `${I18N.t("memo.today")} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const md = `${d.getMonth() + 1}.${d.getDate()}`;
      return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}.${md}`;
    }

    const S = (card) => {
      if (!st.has(card.id)) st.set(card.id, { dirty: false, timer: null, loaded: false, chain: Promise.resolve(), dir: "" });
      return st.get(card.id);
    };
    const sec = (card) => document.querySelector(`.mcard[data-id="${card.id}"]`);
    const ta = (card) => { const s = sec(card); return s && s.querySelector("textarea.memo-text"); };
    const nameLabel = (card) => card.file || I18N.t("memo.untitled");

    function header(card) {
      const grip = `<span class="card-grip" data-tip="드래그하여 이동" data-i18n-tip="card.tip.move">⠿</span>`;
      return `<div class="card-hd">${grip}<span class="card-title" data-i18n="card.type.memo">${typeLabel("memo")}</span>` +
        `<span class="card-hd-ctrls">` +
          `<span class="hd-pill dropdown memo-name" data-act="memo-list" data-tip="메모 목록 — 최근 고친 순" data-i18n-tip="memo.tip.list">${esc(nameLabel(card))}</span>` +
          `<span class="hd-mini" data-act="memo-new" data-tip="새 메모" data-i18n-tip="memo.tip.new">＋</span>` +
          (IS_ANDROID
            // 폰: Ctrl 키가 없으니 버튼으로 구절 → 본문. 클립보드 감시 · 폴더가 없어 받아 적기 · 폴더 대신 공유.
            ? `<span class="hd-pill" data-act="memo-convert" data-tip="커서가 있는 줄의 구절을 본문으로" data-i18n-tip="memo.tip.convert" data-i18n="memo.convert">${I18N.t("memo.convert")}</span>`
            : `<span class="hd-pill memo-capture${card.capture !== false ? " on" : ""}" data-act="memo-capture" data-tip="클립보드 모니터링으로 바뀐 본문을 메모에 받아 적기" data-i18n-tip="memo.tip.capture" data-i18n="memo.capture">${I18N.t("memo.capture")}</span>`) +
          `<span class="hd-mini memo-icon" data-act="memo-copy" data-tip="메모 전체 복사" data-i18n-tip="memo.tip.copy">${COPY}</span>` +
          (IS_ANDROID
            ? `<span class="hd-mini memo-icon" data-act="memo-share" data-tip="카톡 · 메일 등으로 보내기" data-i18n-tip="memo.tip.share">${SHARE}</span>`
            : `<span class="hd-mini memo-icon" data-act="memo-folder" data-tip="메모 폴더 열기 · 바꾸기" data-i18n-tip="memo.tip.folder">${FOLDER}</span>`) +
        `</span>` +
        `<span class="card-hd-spacer"></span>` +
        Help.q("card.memo") +
        `<span class="card-x" data-act="close" data-tip="카드 닫기" data-i18n-tip="card.tip.close">✕</span>` +
      `</div>`;
    }

    function updateHeader(card) {
      const s = sec(card);
      if (!s) return;
      const n = s.querySelector(".memo-name");
      if (n) { n.textContent = nameLabel(card); n.classList.toggle("untitled", !card.file); }
      const c = s.querySelector(".memo-capture");
      if (c) c.classList.toggle("on", card.capture !== false);
    }

    function setStatus(card, status) {
      const el = sec(card) && sec(card).querySelector(".memo-status");
      if (!el) return;
      el.textContent = status ? I18N.t("memo.status." + status) : "";
      el.dataset.s = status;
    }

    function ensureEditor(card) {
      let t = ta(card);
      if (t) return t;
      const body = sec(card) && sec(card).querySelector(".card-body");
      if (!body) return null;
      // 저장 상태는 머리말이 아니라 글 창 구석에 — 좁은 카드에서도 머리말이 넘치지 않게.
      body.innerHTML = `<textarea class="memo-text" spellcheck="false"></textarea><span class="memo-status"></span>`;
      t = ta(card);
      t.placeholder = I18N.t(IS_ANDROID ? "memo.placeholderPhone" : "memo.placeholder");
      t.addEventListener("input", () => { S(card).dirty = true; setStatus(card, "editing"); schedule(card); });
      t.addEventListener("blur", () => save(card));
      t.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); convertAtCaret(card); }
      });
      // 고른 글이 구절 하나면 복사한 뒤 클립보드를 본문으로 바꾼다(폰의 복사 메뉴 · Ctrl+C 모두).
      // 문장 속 구절이나 일반 글은 그대로 — 엉뚱하게 바뀌지 않게.
      t.addEventListener("copy", () => {
        const sel = t.value.slice(t.selectionStart, t.selectionEnd).trim();
        if (isPureRef(sel)) copyAsPassage(sel);
      });
      return t;
    }

    // 카드의 메모(card.file)를 읽어 온다. 없거나 지워졌으면 새 메모.
    async function load(card) {
      const s = S(card);
      const t = ensureEditor(card);
      if (!t) return;
      let text = "";
      if (card.file) {
        let r = null;
        try { r = await api().get_memo(card.file); } catch (_) {}
        if (r && r.ok && r.exists) text = r.text || "";
        else card.file = null;
        if (r && r.dir) s.dir = r.dir;
      }
      t.value = text;
      s.dirty = false;
      s.loaded = true;
      updateHeader(card);
      setStatus(card, "");
    }

    function schedule(card) {
      const s = S(card);
      clearTimeout(s.timer);
      s.timer = setTimeout(() => save(card), SAVE_MS);
    }

    // 저장은 카드마다 한 줄로 세운다 — 첫 줄이 바뀌면 파일 이름이 바뀌므로, 앞 저장의
    // 결과(새 이름)를 받은 뒤에 다음 저장이 나가야 한다.
    function save(card) {
      const s = S(card);
      clearTimeout(s.timer);
      s.timer = null;
      s.chain = s.chain.then(async () => {
        const t = ta(card);
        if (!s.dirty || !t) return true;
        const text = t.value;
        s.dirty = false;
        let r = null;
        try { r = await api().save_memo(card.file || null, text); } catch (_) {}
        if (!r || !r.ok) { s.dirty = true; setStatus(card, "fail"); return false; }
        if ((r.name || null) !== (card.file || null)) {
          card.file = r.name || null;
          updateHeader(card);
          CardManager.saveLayout();
        }
        if (!s.dirty) setStatus(card, text.trim() ? "saved" : "");
        return true;
      });
      return s.chain;
    }

    async function open(card, name) {
      await save(card);
      card.file = name || null;
      CardManager.saveLayout();
      await load(card);
      const t = ta(card);
      if (t) { t.focus(); if (!name) t.setSelectionRange(0, 0); }
    }

    // 커서 자리에 글을 넣는다. 앞뒤 글과 빈 줄 하나로 떼어 놓아 문단이 섞이지 않게.
    function insertAtCaret(card, text) {
      const t = ta(card);
      if (!t || !text) return;
      const v = t.value;
      const focused = document.activeElement === t;
      const a = focused ? t.selectionStart : v.length;
      const b = focused ? t.selectionEnd : v.length;
      const before = v.slice(0, a), after = v.slice(b);
      const lead = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const tail = !after ? "\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
      const ins = lead + text.replace(/\s+$/, "") + tail;
      t.value = before + ins + after;
      const caret = before.length + ins.length;
      t.setSelectionRange(caret, caret);
      if (!focused) t.scrollTop = t.scrollHeight;
      S(card).dirty = true;
      setStatus(card, "editing");
      schedule(card);
    }

    // Ctrl+Enter: 고른 글(없으면 커서가 있는 줄)이 구절이면 그 자리를 본문으로 바꾼다.
    async function convertAtCaret(card) {
      const t = ta(card);
      if (!t) return;
      const v = t.value;
      let a = t.selectionStart, b = t.selectionEnd;
      if (a === b) {
        a = v.lastIndexOf("\n", a - 1) + 1;
        const e = v.indexOf("\n", b);
        b = e < 0 ? v.length : e;
      }
      const q = v.slice(a, b).trim();
      if (!q) return;
      let r = null;
      try { r = await api().memo_ref_text(q); } catch (_) {}
      if (!r || !r.ok) { toast(I18N.t("memo.notRef", { q: q.length > 20 ? q.slice(0, 20) + "…" : q })); return; }
      const text = r.text.replace(/\s+$/, "");
      t.value = v.slice(0, a) + text + v.slice(b);
      const caret = a + text.length;
      t.focus();
      t.setSelectionRange(caret, caret);
      S(card).dirty = true;
      setStatus(card, "editing");
      schedule(card);
    }

    async function copyAsPassage(q) {
      let r = null;
      try { r = await api().memo_ref_text(q); } catch (_) {}
      if (!r || !r.ok) return;              // 구절로 안 읽히면 방금 복사한 글 그대로
      let c = null;
      try { c = await api().copy_text(r.text); } catch (_) {}
      if (c && c.ok) toast(I18N.t("memo.copiedPassage", { ref: q }));
    }

    async function copyAll(card) {
      const t = ta(card);
      const text = t ? t.value : "";
      if (!text.trim()) return;
      let c = null;
      try { c = await api().copy_text(text); } catch (_) {}
      toast(I18N.t(c && c.ok ? "memo.copiedAll" : "memo.copyFail"));
    }

    const memoCards = () => CardManager.cards().filter((c) => c.type === "memo");

    // 클립보드 모니터링이 구절을 바꿨을 때(window.bibleclip.onReference) — 받아 적기를
    // 켜 둔 메모 카드에 그 본문을 넣는다.
    function receiveReference(r) {
      if (!r || !r.text) return;
      memoCards().filter((c) => c.capture !== false && S(c).loaded).forEach((c) => insertAtCaret(c, r.text));
    }

    // 절 메뉴 '메모에 넣기'. 메모 카드가 없으면 하나 연다.
    async function insertVerses(card, verses) {
      let r = null;
      try { r = await api().memo_verses_text(card.book, card.chapter, verses, cardVersions(card)); } catch (_) {}
      if (!r || !r.ok) return;
      let mc = memoCards()[0];
      if (!mc) {
        CardManager.addCard("memo");
        mc = memoCards()[0];
        if (!mc) return;                    // 폰에 카드가 이미 두 장 — addCard 가 알렸다
      }
      for (let i = 0; i < 50 && !S(mc).loaded; i++) await new Promise((ok) => setTimeout(ok, 40));
      insertAtCaret(mc, r.text);
      toast(I18N.t("memo.inserted"));
    }

    async function action(card, act, el) {
      if (act === "memo-new") return open(card, null);
      if (act === "memo-convert") return convertAtCaret(card);
      if (act === "memo-copy") return copyAll(card);
      if (act === "memo-share") {
        const t = ta(card);
        if (t && t.value.trim()) { await save(card); api().share_text(t.value); }
        return;
      }
      if (act === "memo-capture") {
        card.capture = card.capture === false;
        updateHeader(card);
        CardManager.saveLayout();
        return;
      }
      if (act === "memo-list") {
        await save(card);
        let list = [];
        try { list = (await api().list_memos()) || []; } catch (_) {}
        const items = [{ label: "＋ " + I18N.t("memo.new"), value: "\u0000new" }];
        list.slice(0, 80).forEach((m) => items.push({ label: `${m.name}  ·  ${whenLabel(m.mtime)}`, value: m.name, on: m.name === card.file }));
        if (!list.length) items.push({ label: I18N.t("memo.none"), value: "\u0000none", cls: "sub" });
        openMenu(el, items, (v) => {
          if (v === "\u0000new") open(card, null);
          else if (v !== "\u0000none" && v !== card.file) open(card, v);
        });
        return;
      }
      if (act === "memo-folder") {
        const dir = S(card).dir;
        openMenu(el, [
          { label: I18N.t("memo.openFolder"), value: "open" },
          { label: I18N.t("memo.chooseFolder"), value: "choose" },
        ].concat(dir ? [{ label: dir, value: "", cls: "sub" }] : []), async (a) => {
          if (a === "open") {
            await save(card);
            const r = await api().open_memo_folder();
            if (!r || !r.ok) toast(I18N.t("toast.folderOpenFail"));
          } else if (a === "choose") {
            await save(card);
            const r = await api().choose_memo_folder();
            if (r && r.ok) {
              toast(I18N.t("memo.folderSet", { dir: r.dir }));
              S(card).dir = r.dir;
              open(card, null);      // 새 폴더에서 새 메모로 시작
            }
          }
        });
      }
    }

    // 카드를 닫거나 창을 닫을 때 쓰던 글을 남긴다.
    function forget(id) {
      const card = CardManager.cards().find((c) => c.id === id);
      if (card) save(card);
      st.delete(id);
    }
    function flushAll() { memoCards().forEach((c) => save(c)); }
    window.addEventListener("beforeunload", flushAll);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flushAll(); });
    // 다른 프로그램(메모장 · 옵시디언)에서 고쳤을 수 있다 — 앱으로 돌아오면 쓰는 중이 아닐 때만 다시 읽는다.
    window.addEventListener("focus", () => {
      memoCards().forEach(async (c) => {
        const s = S(c), t = ta(c);
        if (!c.file || !s.loaded || s.dirty || !t || document.activeElement === t) return;
        let r = null;
        try { r = await api().get_memo(c.file); } catch (_) {}
        if (r && r.ok && r.exists && !s.dirty && r.text !== t.value) t.value = r.text;
      });
    });

    return { available, header, load, action, receiveReference, insertVerses, forget, flushAll };
  })();

  window.BC = Object.assign(window.BC || {}, { Memo });
