// BibleClip 전자 칠판판 — 계속 듣기.
// 마이크를 열어 두면(ListenService) 강의 중 말한 구절을 찾아 본문 화면을 그리로 옮긴다.
// 이동은 검색창과 같은 길: resolve_reference → CardManager.goToRef (검색창은 건드리지 않는다).
// MainActivity 가 board 판일 때 voice.js 다음에 넣는다 (Edition.extraScripts).
(function () {
  "use strict";
  const N = window.BibleClipListen;
  if (typeof document === "undefined" || !N) return;

  // ---- 모양 ----
  const css = `
  .pill.listen-pill { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px;
    padding: 0 10px; align-self: stretch; white-space: nowrap; }
  .listen-pill .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--text-dim);
    transition: background .15s, transform .15s; }
  .listen-pill.on { border-color: var(--accent); color: var(--accent); }
  .listen-pill.on .dot { background: #2EAD5B; }
  .listen-pill.on.speaking .dot { background: #E0453A; transform: scale(1.35); }
  .listen-pill.loading .dot { background: #E0A43A; }
  .listen-pill.error { border-color: #E0453A; color: #E0453A; }
  .pill.listen-more { flex: 0 0 auto; padding: 0 8px; align-self: stretch; display: inline-flex; align-items: center; }
  #listen-panel { position: fixed; z-index: 9000; top: 56px; right: 10px; width: min(360px, calc(100vw - 20px));
    max-height: calc(100vh - 80px); overflow: auto; padding: 12px 14px; border-radius: 12px;
    background: var(--card-bg); color: var(--text); border: 1px solid var(--pill-border);
    box-shadow: 0 8px 28px rgba(0,0,0,.25); font-size: 13px; }
  #listen-panel[hidden] { display: none; }
  #listen-panel h4 { margin: 0 0 8px; font-size: 14px; }
  #listen-panel label { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 6px 0; }
  #listen-panel select { max-width: 64%; font: inherit; padding: 3px 6px; border-radius: 6px;
    border: 1px solid var(--pill-border); background: var(--pill-bg); color: var(--text); }
  #listen-panel .meter { height: 8px; border-radius: 4px; background: color-mix(in oklab, var(--text-dim) 30%, transparent); overflow: hidden; margin: 6px 0 10px; }
  #listen-panel .meter > i { display: block; height: 100%; width: 0; background: #2EAD5B; transition: width .15s; }
  #listen-panel .status { color: var(--text-muted); margin-bottom: 4px; word-break: break-all; }
  #listen-panel .heard { margin-top: 10px; border-top: 1px solid var(--pill-border); padding-top: 8px; }
  #listen-panel .heard div { margin: 4px 0; line-height: 1.4; }
  #listen-panel .heard b { color: var(--accent-text); font-weight: 600; }
  `;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // ---- 상태 ----
  let phase = "off";          // off · loading · listening · error
  let speaking = false;
  let lastNav = null;         // { key, book, chapter, at } — 같은 곳으로 되풀이해 옮기지 않으려고
  const heard = [];           // 최근 받아쓴 말 (설정 창에 보여 줌)

  const pill = document.createElement("span");
  pill.id = "listen-pill";
  pill.className = "pill listen-pill";
  pill.setAttribute("role", "button");
  pill.innerHTML = '<span class="dot"></span><span class="lbl"></span>';
  pill.addEventListener("click", () => (phase === "off" || phase === "error" ? N.start() : N.stop()));

  const more = document.createElement("span");
  more.className = "pill listen-more";
  more.setAttribute("role", "button");
  more.title = "듣기 설정";
  more.textContent = "⋯";
  more.addEventListener("click", () => togglePanel());

  const panel = document.createElement("div");
  panel.id = "listen-panel";
  panel.hidden = true;

  function render() {
    pill.classList.toggle("on", phase === "listening");
    pill.classList.toggle("speaking", phase === "listening" && speaking);
    pill.classList.toggle("loading", phase === "loading");
    pill.classList.toggle("error", phase === "error");
    pill.querySelector(".lbl").textContent =
      phase === "listening" ? "듣는 중" : phase === "loading" ? "준비 중…" : phase === "error" ? "다시 듣기" : "듣기";
    pill.title = phase === "listening" ? "누르면 듣기를 멈춥니다" : "누르면 마이크를 열어 말한 구절을 띄웁니다";
  }

  // ---- 설정 창 ----
  let statusText = "";
  function togglePanel(open) {
    panel.hidden = open === undefined ? !panel.hidden : !open;
    if (!panel.hidden) buildPanel();
  }

  function option(list, sel) {
    return list.map((x, i) => {
      const v = typeof x === "object" ? x.id : i;
      const label = typeof x === "object" ? x.label : String(x);
      return `<option value="${v}"${v === sel ? " selected" : ""}>${esc(label)}</option>`;
    }).join("");
  }

  function buildPanel() {
    let s;
    try { s = JSON.parse(N.settings()); } catch (_) { return; }
    const threads = s.threads.map((n) => ({ id: n, label: "스레드 " + n }));
    panel.innerHTML = `
      <h4>구절 듣기</h4>
      <div class="status"></div>
      <div class="meter"><i></i></div>
      <label>입력 장치 <select data-k="device">${option(s.devices, s.device)}</select></label>
      <label>소스 <select data-k="source">${option(s.sources, s.source)}</select></label>
      <label>채널 <select data-k="channel">${option(s.channels, s.channel)}</select></label>
      <label>받아쓰기 <select data-k="thread">${option(threads, s.thread)}</select></label>
      <label title="강사가 본문을 읽어 나가면 읽는 절로 넘깁니다">따라갈 본문 <select data-f="follow">${option(s.follows, s.follow)}</select></label>
      <label title="48:6-11처럼 범위가 떠 있을 때도 읽는 절로 넘깁니다">범위 안에서도 읽는 절로 <input type="checkbox" data-f="range"${s.range ? " checked" : ""}></label>
      <div class="heard"></div>`;
    panel.querySelectorAll("select[data-k]").forEach((el) =>
      el.addEventListener("change", () => N.set(el.dataset.k, parseInt(el.value, 10))));
    panel.querySelector('select[data-f="follow"]').addEventListener("change", (e) => N.setFollow(e.target.value));
    panel.querySelector('input[data-f="range"]').addEventListener("change", (e) => N.setRange(e.target.checked));
    renderPanel();
  }

  function renderPanel() {
    if (panel.hidden) return;
    const st = panel.querySelector(".status");
    if (st) st.textContent = statusText || (phase === "off" ? "듣고 있지 않습니다" : "");
    const h = panel.querySelector(".heard");
    if (h) h.innerHTML = heard.length
      ? heard.map((x) => `<div>${esc(x.text)}${x.refs.length ? " → <b>" + esc(x.refs.join(", ")) + "</b>" : ""}</div>`).join("")
      : '<div style="color:var(--text-muted)">받아쓴 말이 여기에 나옵니다</div>';
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  // ---- 찾은 구절로 옮기기 ----
  async function go(kind, ref) {
    const BC = window.BC || {};
    if (!BC.api || !BC.CardManager) return;
    // 해석기는 "이사야 48:6-11" · "이사야 48장" 꼴로 준다. 장은 "이사야 48" 로 넘긴다
    const q = kind === "장" ? ref.replace(/(?:장|편)$/, "") : ref;
    let r = null;
    try { r = await BC.api().resolve_reference(q); } catch (_) {}
    if (!r) return;
    const now = Date.now();
    // 같은 구절을 금방 또 말했거나("민수기 16장 30절을 보겠습니다 … 30절에"), 지금 보는 장을
    // 장만 말했으면("이사야서 48장") 옮기지 않는다 — 보던 절에서 장 맨 위로 튀지 않게
    if (lastNav && lastNav.book === r.book_num && lastNav.chapter === r.chapter) {
      if (kind === "장") return;
      if (lastNav.key === q && now - lastNav.at < 20000) return;
    }
    lastNav = { key: q, book: r.book_num, chapter: r.chapter, at: now };
    const vs = r.verses && r.verses.length ? r.verses : null;
    if (BC.showView) await BC.showView("viewer");
    BC.CardManager.goToRef(r.book_num, r.chapter, vs);
  }

  // ---- 서비스에서 오는 일 ----
  window.BibleClipListenEvent = function (ev) {
    if (!ev || !ev.type) return;
    if (ev.type === "state") {
      phase = ev.phase || "off";
      if (phase !== "listening") speaking = false;
      statusText = phase === "error" ? "오류: " + (ev.message || "")
        : phase === "listening" ? `${ev.device || ""} · ${ev.rate || ""}Hz`
        : phase === "loading" ? "받아쓰기 모델을 읽는 중…" : "";
      render(); renderPanel();
    } else if (ev.type === "level") {
      if (speaking !== !!ev.speaking) { speaking = !!ev.speaking; render(); }
      const bar = panel.querySelector(".meter > i");
      if (bar) bar.style.width = Math.max(0, Math.min(100, (ev.db + 60) / 60 * 100)) + "%";
    } else if (ev.type === "heard") {
      if (!ev.text) return;
      heard.unshift({ text: ev.text, refs: (ev.refs || []).map((x) => String(x).replace(/^[^:]*:/, "")) });
      heard.length = Math.min(heard.length, 6);
      renderPanel();
    } else if (ev.type === "found") {
      go(ev.kind, ev.ref);
    }
  };

  function start() {
    const row = document.getElementById("viewer-controls");
    if (row && !document.getElementById("listen-pill")) {
      row.insertBefore(more, row.firstChild);
      row.insertBefore(pill, row.firstChild);
    }
    document.body.appendChild(panel);
    document.addEventListener("click", (e) => {
      if (!panel.hidden && !panel.contains(e.target) && e.target !== more) togglePanel(false);
    });
    // 화면이 새로 열렸을 때: 지금 상태, 화면이 없던 사이 찾은 마지막 구절
    try {
      const s = JSON.parse(N.state());
      window.BibleClipListenEvent(s.state);
      if (s.lastFound && Date.now() - s.lastFound.at < 5 * 60 * 1000) {
        setTimeout(() => go(s.lastFound.kind, s.lastFound.ref), 800);   // 카드가 다 그려진 뒤
      }
    } catch (_) { render(); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
