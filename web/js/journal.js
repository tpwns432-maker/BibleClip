// BibleClip web frontend — 성경일기 카드(날짜별 자유 기록, 하루 한 .md 파일).
// Shares global scope with core.js / cards.js / search-notes.js (loaded after cards.js).
// 저장은 백엔드(bibleclip/journal.py · routes/journal.py): 문서\BibleClip 일기\YYYY-MM-DD.md.
// 데스크톱 전용 — 웹판 · 안드로이드에는 백엔드가 없어 '＋ 일기' 를 숨긴다.

"use strict";

  const Journal = (() => {
    const SAVE_MS = 800;           // 쓰다 멈추면 이만큼 뒤에 저장
    const st = new Map();          // cardId → {date, dirty, timer, status, loaded}
    const FOLDER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

    const available = () => {
      const pf = window.pywebview && window.pywebview.platform;
      return hasBridge() && pf !== "web" && pf !== "android";
    };

    const pad = (n) => String(n).padStart(2, "0");
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const today = () => fmt(new Date());
    function shift(date, days) {
      const [y, m, d] = date.split("-").map(Number);
      return fmt(new Date(y, m - 1, d + days));
    }
    // 머리말에 보이는 날짜: 오늘이면 '오늘', 아니면 11.28 (토)
    function dateLabel(date) {
      if (date === today()) return I18N.t("journal.today");
      const [y, m, d] = date.split("-").map(Number);
      const wd = I18N.t("journal.weekdays").split(",")[new Date(y, m - 1, d).getDay()] || "";
      const yy = y === new Date().getFullYear() ? "" : `${y}.`;
      return `${yy}${m}.${d} (${wd})`;
    }

    const S = (card) => {
      if (!st.has(card.id)) st.set(card.id, { date: today(), dirty: false, timer: null, status: "", loaded: false });
      return st.get(card.id);
    };
    const sec = (card) => document.querySelector(`.mcard[data-id="${card.id}"]`);
    const ta = (card) => { const s = sec(card); return s && s.querySelector("textarea.journal-text"); };

    function header(card) {
      const grip = `<span class="card-grip" data-tip="드래그하여 이동" data-i18n-tip="card.tip.move">⠿</span>`;
      const s = S(card);
      return `<div class="card-hd">${grip}<span class="card-title" data-i18n="card.type.journal">${typeLabel("journal")}</span>` +
        `<span class="card-hd-ctrls">` +
          `<span class="hd-mini" data-act="journal-prev" data-tip="전날" data-i18n-tip="journal.tip.prev">‹</span>` +
          `<span class="hd-pill dropdown journal-date" data-act="journal-date" data-tip="날짜 고르기 — 글을 쓴 날들" data-i18n-tip="journal.tip.date">${esc(dateLabel(s.date))}</span>` +
          `<span class="hd-mini" data-act="journal-next" data-tip="다음 날" data-i18n-tip="journal.tip.next">›</span>` +
          `<span class="hd-pill journal-capture${card.capture !== false ? " on" : ""}" data-act="journal-capture" data-tip="클립보드 모니터링으로 바뀐 본문을 일기에 받아 적기" data-i18n-tip="journal.tip.capture" data-i18n="journal.capture">${I18N.t("journal.capture")}</span>` +
          `<span class="hd-mini journal-folder" data-act="journal-folder" data-tip="일기 폴더 열기 · 바꾸기" data-i18n-tip="journal.tip.folder">${FOLDER}</span>` +
        `</span>` +
        `<span class="card-hd-spacer"></span>` +
        `<span class="card-x" data-act="close" data-tip="카드 닫기" data-i18n-tip="card.tip.close">✕</span>` +
      `</div>`;
    }

    function updateHeader(card) {
      const s = sec(card);
      if (!s) return;
      const d = s.querySelector(".journal-date");
      if (d) d.textContent = dateLabel(S(card).date);
      const c = s.querySelector(".journal-capture");
      if (c) c.classList.toggle("on", card.capture !== false);
      setStatus(card, S(card).status);
    }

    function setStatus(card, status) {
      S(card).status = status;
      const el = sec(card) && sec(card).querySelector(".journal-status");
      if (!el) return;
      el.textContent = status ? I18N.t("journal.status." + status) : "";
      el.dataset.s = status;
    }

    async function load(card) {
      const s = S(card);
      const s0 = sec(card);
      const body = s0 && s0.querySelector(".card-body");
      if (!body) return;
      let r = null;
      try { r = await api().get_journal(s.date); } catch (_) {}
      if (!r || !r.ok) {
        body.innerHTML = `<div class="panel-loading">${esc(I18N.t("journal.loadFail"))}</div>`;
        return;
      }
      let t = ta(card);
      if (!t) {
        // 저장 상태는 머리말이 아니라 글 창 구석에 — 좁은 카드에서도 머리말이 넘치지 않게.
        body.innerHTML = `<textarea class="journal-text" spellcheck="false"></textarea><span class="journal-status"></span>`;
        t = ta(card);
        t.addEventListener("input", () => { s.dirty = true; setStatus(card, "editing"); schedule(card); });
        t.addEventListener("blur", () => save(card));
        t.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); convertAtCaret(card); }
        });
      }
      t.placeholder = I18N.t("journal.placeholder");
      t.value = r.text || "";
      t.dataset.dir = r.dir || "";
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

    async function save(card) {
      const s = S(card);
      clearTimeout(s.timer);
      s.timer = null;
      const t = ta(card);
      if (!s.dirty || !t) return true;
      const date = s.date, text = t.value;
      s.dirty = false;
      let r = null;
      try { r = await api().set_journal(date, text); } catch (_) {}
      if (!r || !r.ok) {
        s.dirty = true;
        setStatus(card, "fail");
        return false;
      }
      if (!s.dirty) setStatus(card, "saved");
      return true;
    }

    async function goDate(card, date) {
      if (!date || date === S(card).date) return;
      await save(card);
      S(card).date = date;
      updateHeader(card);
      await load(card);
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
      try { r = await api().journal_ref_text(q); } catch (_) {}
      if (!r || !r.ok) { toast(I18N.t("journal.notRef", { q: q.length > 20 ? q.slice(0, 20) + "…" : q })); return; }
      const text = r.text.replace(/\s+$/, "");
      t.value = v.slice(0, a) + text + v.slice(b);
      const caret = a + text.length;
      t.focus();
      t.setSelectionRange(caret, caret);
      S(card).dirty = true;
      setStatus(card, "editing");
      schedule(card);
    }

    const journalCards = () => CardManager.cards().filter((c) => c.type === "journal");

    // 클립보드 모니터링이 구절을 바꿨을 때(window.bibleclip.onReference) — 받아 적기를
    // 켜 둔 일기 카드에 그 본문을 넣는다. 오늘이 아닌 날을 보고 있어도 보고 있는 날에.
    function receiveReference(r) {
      if (!r || !r.text) return;
      journalCards().filter((c) => c.capture !== false && S(c).loaded).forEach((c) => insertAtCaret(c, r.text));
    }

    // 절 메뉴 '일기에 넣기'. 일기 카드가 없으면 하나 연다.
    async function insertVerses(card, verses) {
      let r = null;
      try { r = await api().journal_verses_text(card.book, card.chapter, verses, cardVersions(card)); } catch (_) {}
      if (!r || !r.ok) return;
      let jc = journalCards()[0];
      if (!jc) {
        CardManager.addCard("journal");
        jc = journalCards()[0];
        if (!jc) return;
        for (let i = 0; i < 50 && !S(jc).loaded; i++) await new Promise((ok) => setTimeout(ok, 40));
      }
      insertAtCaret(jc, r.text);
      toast(I18N.t("journal.inserted"));
    }

    async function action(card, act, el) {
      if (act === "journal-prev") return goDate(card, shift(S(card).date, -1));
      if (act === "journal-next") return goDate(card, shift(S(card).date, 1));
      if (act === "journal-capture") {
        card.capture = card.capture === false;
        updateHeader(card);
        CardManager.saveLayout();
        return;
      }
      if (act === "journal-date") {
        let dates = [];
        try { dates = (await api().list_journal_dates()) || []; } catch (_) {}
        const cur = S(card).date, t = today();
        const items = [{ label: I18N.t("journal.today"), value: t, on: cur === t }];
        dates.filter((d) => d !== t).slice(0, 60).forEach((d) => items.push({ label: d + "  " + dateLabel(d), value: d, on: d === cur }));
        openMenu(el, items, (d) => goDate(card, d));
        return;
      }
      if (act === "journal-folder") {
        const t = ta(card);
        const dir = (t && t.dataset.dir) || "";
        openMenu(el, [
          { label: I18N.t("journal.openFolder"), value: "open" },
          { label: I18N.t("journal.chooseFolder"), value: "choose" },
        ].concat(dir ? [{ label: dir, value: "", cls: "sub" }] : []), async (a) => {
          if (a === "open") {
            await save(card);
            const r = await api().open_journal_folder();
            if (!r || !r.ok) toast(I18N.t("toast.folderOpenFail"));
          } else if (a === "choose") {
            await save(card);
            const r = await api().choose_journal_folder();
            if (r && r.ok) {
              toast(I18N.t("journal.folderSet", { dir: r.dir }));
              journalCards().forEach((c) => load(c));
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
    function flushAll() { journalCards().forEach((c) => save(c)); }
    window.addEventListener("beforeunload", flushAll);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flushAll(); });
    // 다른 프로그램(메모장 · 옵시디언)에서 고쳤을 수 있다 — 앱으로 돌아오면 쓰는 중이 아닐 때만 다시 읽는다.
    window.addEventListener("focus", () => {
      journalCards().forEach((c) => { const s = S(c); if (s.loaded && !s.dirty && document.activeElement !== ta(c)) load(c); });
    });

    return { available, header, load, action, receiveReference, insertVerses, forget, flushAll, today };
  })();

  window.BC = Object.assign(window.BC || {}, { Journal });
