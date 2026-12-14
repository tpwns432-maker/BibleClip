// BibleClip web frontend — 버튼 옆 ? 도움말 (docs/HELP_CATALOG.md).
// Loaded after core.js (I18N · esc), before cards.js (headerHTML 이 Help.q 를 쓴다).
//
//   · 버튼이 몰린 줄(위쪽 줄 · 도구 줄 · 카드 머리말 · 검색 줄 · 서랍)은 끝에 ? 하나 →
//     그 줄의 버튼 설명을 묶어서(GROUPS). 설정 창 · 출력 설정은 줄마다 ? 하나(항목 하나).
//   · 글은 locales 의 help.* 키. 원고 · 묶음은 tools/help_text.py 가 만든다(GROUPS 블록 포함 —
//     손으로 고치지 말고 그 파일을 고친 뒤 다시 돌린다).
//   · ? 는 끌기 · 줄 토글 같은 바깥 동작을 일으키지 않는다(capture 단계에서 막음).
//   · 설정 › 화면 › '버튼 옆 ? 도움말' 로 숨긴다(html.no-help). 폰에서는 숨김(PC 먼저).
"use strict";
const Help = (() => {
  const GROUPS = /*GROUPS*/{
    "main": [
      "#terms",
      "t.monitor",
      "t.strong",
      "t.bibleN",
      "#rail",
      "r.viewer",
      "r.output",
      "r.search",
      "r.log",
      "r.cart",
      "r.notes",
      "r.subtitle",
      "r.tour",
      "r.theme",
      "r.settings",
      "r.dot",
      "#top",
      "top.monitor",
      "top.status",
      "top.update",
      "top.install",
      "top.releases",
      "top.skip",
      "top.close",
      "top.whatsnew",
      "top.forced",
      "#subtitle",
      "sub.flip",
      "sub.f9",
      "#keys",
      "k.f2",
      "k.f9",
      "k.f11",
      "k.lr",
      "k.scroll",
      "k.esc",
      "k.ctrlenter"
    ],
    "controls": [
      "ctl.chips",
      "ctl.veradd",
      "ctl.bible",
      "ctl.inter",
      "ctl.study",
      "ctl.lex",
      "ctl.memo",
      "ctl.font"
    ],
    "card.bible": [
      "b.history",
      "b.book",
      "b.chapter",
      "b.lock",
      "b.click",
      "b.drag",
      "b.hl",
      "b.ctx",
      "b.note",
      "b.notewin",
      "#common",
      "c.move",
      "c.select",
      "c.close"
    ],
    "card.interlinear": [
      "i.source",
      "c.link",
      "i.code",
      "i.ctx",
      "#common",
      "c.move",
      "c.select",
      "c.close"
    ],
    "card.lexicon": [
      "l.lang",
      "l.link",
      "l.code",
      "#common",
      "c.move",
      "c.select",
      "c.close"
    ],
    "card.study": [
      "s.link",
      "s.nav",
      "s.versions",
      "s.tip",
      "s.word",
      "#common",
      "c.move",
      "c.select",
      "c.close"
    ],
    "card.memo": [
      "m.list",
      "m.new",
      "m.capture",
      "m.copy",
      "m.folder",
      "m.status",
      "m.ctrlenter",
      "#common",
      "c.move",
      "c.select",
      "c.close"
    ],
    "search": [
      "se.input",
      "se.exact",
      "se.ver",
      "se.mode",
      "se.sort",
      "se.scope",
      "se.books",
      "se.dist",
      "se.row",
      "se.more"
    ],
    "log": [
      "lg.what",
      "lg.row",
      "lg.add"
    ],
    "cart": [
      "ca.row",
      "ca.x",
      "ca.clear",
      "ca.extract",
      "ca.popout",
      "ca.subtitle"
    ],
    "notes": [
      "no.row",
      "no.reload",
      "no.copy"
    ],
    "order": [
      "o.list",
      "o.add",
      "o.file",
      "o.folder",
      "o.refresh",
      "o.preview"
    ]
  }/*END*/;

  let pop = null;      // 열린 풍선
  const hidden = new Set();   // 이 화면에 없는 버튼의 항목 id(웹판 bridge.js 가 hide 로 알려 준다)
  let anchor = null;   // 그 풍선을 연 ?

  const t = (k) => I18N.t(k);
  const html = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /** ? 버튼 HTML. id = GROUPS 의 묶음 이름 또는 ITEMS 의 항목 id. */
  function q(id) {
    const label = html(t("help.q"));
    return `<span class="help-q" data-help="${html(id)}" role="button" tabindex="0" title="${label}" aria-label="${label}" data-i18n-title="help.q" data-i18n-aria="help.q">?</span>`;
  }

  /** data-help-row="id" 줄 끝에 ? 를 붙이고(이미 있으면 그대로), data-help-at="id" 자리는 ? 로 바꾼다. */
  function decorate(root) {
    const r = root || document;
    r.querySelectorAll("[data-help-row]").forEach((el) => {
      if (el.querySelector(".help-q")) return;
      const id = el.getAttribute("data-help-row");
      // 설정 · 출력 설정 줄: ? 는 항목 이름 바로 옆. 이름 칸(data-i18n)은 언어 전환 때
      // 글자를 통째로 갈아 끼우므로 그 안이 아니라 둘을 묶은 칸에 나란히 둔다.
      const lab = el.querySelector(":scope > .set-label");
      if (lab) {
        const wrap = document.createElement("span");
        wrap.className = "set-label-wrap";
        lab.replaceWith(wrap);
        wrap.appendChild(lab);
        wrap.insertAdjacentHTML("beforeend", q(id));
        return;
      }
      el.insertAdjacentHTML("beforeend", q(id));
    });
    r.querySelectorAll("[data-help-at]").forEach((el) => { el.outerHTML = q(el.getAttribute("data-help-at")); });
  }

  function itemHTML(id) {
    const d = html(t(`help.item.${id}.d`)).replace(/\n/g, "<br>");
    return `<div class="hp-item"><div class="hp-n">${html(t(`help.item.${id}.n`))}</div><div class="hp-d">${d}</div></div>`;
  }

  function bodyHTML(id) {
    const g = GROUPS[id];
    if (!g) return `<div class="hp-title">${html(t(`help.item.${id}.n`))}</div>` +
      `<div class="hp-d">${html(t(`help.item.${id}.d`)).replace(/\n/g, "<br>")}</div>`;
    // 숨긴 항목은 빼고, 항목이 하나도 안 남은 소제목(#…)도 뺀다.
    const list = g.filter((i) => !hidden.has(i))
      .filter((i, n, a) => i[0] !== "#" || (a[n + 1] && a[n + 1][0] !== "#"));
    return `<div class="hp-title">${html(t(`help.title.${id}`))}</div>` +
      list.map((i) => i[0] === "#" ? `<div class="hp-sec">${html(t(`help.sec.${i.slice(1)}`))}</div>` : itemHTML(i)).join("");
  }

  function close() {
    if (pop) pop.remove();
    if (anchor) anchor.classList.remove("on");
    pop = anchor = null;
  }

  function open(el) {
    const id = el.getAttribute("data-help");
    if (anchor === el) { close(); return; }
    close();
    anchor = el;
    el.classList.add("on");
    pop = document.createElement("div");
    pop.className = "help-pop" + (GROUPS[id] ? " group" : "");
    pop.setAttribute("role", "dialog");
    pop.innerHTML = bodyHTML(id);
    document.body.appendChild(pop);
    // ? 아래(자리가 없으면 위), 화면 밖으로 나가지 않게.
    const r = el.getBoundingClientRect(), p = pop.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight, m = 8;
    let left = Math.min(Math.max(m, r.left + r.width / 2 - p.width / 2), vw - p.width - m);
    let top = r.bottom + 6;
    if (top + p.height > vh - m) top = Math.max(m, r.top - 6 - p.height);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }

  // capture 단계: 카드 머리말 끌기(mousedown) · 설정 줄 토글(click) 보다 먼저 잡는다.
  document.addEventListener("mousedown", (e) => {
    if (e.target.closest && e.target.closest(".help-q")) { e.stopPropagation(); e.preventDefault(); return; }
    if (pop && !pop.contains(e.target)) close();
  }, true);
  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest(".help-q");
    if (!el) return;
    e.stopPropagation(); e.preventDefault();
    open(el);
  }, true);
  document.addEventListener("keydown", (e) => {
    const el = e.target.closest && e.target.closest(".help-q");
    if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); open(el); return; }
    if (pop && e.key === "Escape") { e.stopPropagation(); close(); }
  }, true);
  window.addEventListener("resize", close);
  document.addEventListener("scroll", (e) => { if (pop && !pop.contains(e.target)) close(); }, true);

  function setVisible(on) {
    document.documentElement.classList.toggle("no-help", !on);
    if (!on) close();
  }

  /** 이 화면에 없는 버튼의 설명을 묶음 풍선에서 뺀다(예: 웹판의 모니터링 · 장바구니). */
  function hide(ids) { (ids || []).forEach((i) => hidden.add(i)); close(); }

  return { q, decorate, close, setVisible, hide, GROUPS };
})();
