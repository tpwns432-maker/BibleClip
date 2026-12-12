// BibleClip web frontend — core (bootstrap·state·api 래퍼·헬퍼·boot).
// Classic scripts (file:// safe, no ESM/CORS). core → cards → search-notes
// load in order and SHARE global scope; window.BC exposes principal handles.

"use strict";
window.BC = window.BC || {};

  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;

  // ---- Preview interactions (work with or without the bridge) ----

  const themeBtn = $("theme-toggle");
  if (themeBtn) {
    // 라이트↔다크. 다른 테마(종이·직접 만들기 등)에서는 그 테마의 반대 바탕으로 간다.
    themeBtn.addEventListener("click", () => setTheme(Theme.toggled(state.theme, state.customTheme)));
  }

  document.querySelectorAll(".seg").forEach((seg) => {
    seg.addEventListener("click", (e) => {
      const opt = e.target.closest(".opt");
      if (!opt || !seg.contains(opt)) return;
      seg.querySelectorAll(".opt").forEach((o) => o.classList.remove("on"));
      opt.classList.add("on");
    });
  });

  // ---- 맥 전체화면 발표 대체 (v1.2.1) ----
  // 맥 WKWebView 는 요소 전체화면 API 가 꺼져 있어(requestFullscreen === undefined)
  // F11 발표가 아무 반응 없이 끝났다. 같은 인터페이스(requestFullscreen /
  // exitFullscreen / fullscreenElement / fullscreenchange)를 흉내 내 카드에
  // .pseudo-fs 를 붙인다 → 기존 발표 코드는 그대로 동작하고, 창은 presentToggle 이
  // set_native_fullscreen 으로 OS 전체화면을 만든다. API 가 있는 Windows(WebView2)는
  // 이 블록을 타지 않는다. (맥 테스터 제보·수정 반영)
  if (!Element.prototype.requestFullscreen) {
    let fsEl = null;
    const fire = () => document.dispatchEvent(new Event("fullscreenchange"));
    Object.defineProperty(document, "fullscreenElement", { get: () => fsEl, configurable: true });
    Element.prototype.requestFullscreen = function () {
      if (fsEl) fsEl.classList.remove("pseudo-fs");
      fsEl = this;
      this.classList.add("pseudo-fs");
      fire();
      return Promise.resolve();
    };
    document.exitFullscreen = function () {
      if (!fsEl) return Promise.resolve();
      fsEl.classList.remove("pseudo-fs");
      fsEl = null;
      fire();
      return Promise.resolve();
    };
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !fsEl) return;
      // 처리 안 된 ESC 는 맥이 받아 창의 전체화면만 풀어 버리므로(카드는 발표 상태로
      // 남음) 발표 중에는 항상 막는다.
      e.preventDefault();
      // 입력창·메뉴가 열려 있으면 ESC 는 그것부터 닫는다(그쪽 핸들러가 처리).
      if (e.target.closest("input, textarea") || document.querySelector(".menu")) return;
      document.exitFullscreen();
    });
  }

  // ---- Helpers ----

  const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Tears down the listeners (scroll/click) registered by the open menu, so they
  // don't leak across opens. (A stale scroll listener from a previous menu would
  // otherwise close the next one — its closed-over menu no longer contains the
  // new menu, so it'd treat an inside-scroll as a background scroll.)
  let menuCleanup = null;
  function closeMenus() {
    document.querySelectorAll(".menu").forEach((m) => m.remove());
    if (menuCleanup) { menuCleanup(); menuCleanup = null; }
  }

  // Anchored popup menu. items: [{label, value, on}], onPick(value).
  function openMenu(anchor, items, onPick, opts = {}) {
    closeMenus();
    const menu = document.createElement("div");
    menu.className = "menu" + (opts.grid ? " chapters" : "");
    items.forEach((it) => {
      const el = document.createElement("div");
      if (it.header) {
        // 클릭 안 되는 그룹 제목(역본 메뉴의 언어 구분 — versionMenuItems).
        el.className = "menu-head";
        el.textContent = it.label;
        menu.appendChild(el);
        return;
      }
      el.className = "menu-item" + (it.on ? " on" : "") + (it.cls ? " " + it.cls : "");
      el.textContent = it.label;
      el.addEventListener("click", () => {
        if (opts.multi) {
          // Menu stays open for more selections; reflect the actual result
          // (onPick returns the new on/off state, or undefined for no change).
          const res = onPick(it.value);
          if (res === true) el.classList.add("on");
          else if (res === false) el.classList.remove("on");
        } else {
          closeMenus();
          onPick(it.value);
        }
      });
      menu.appendChild(el);
    });
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const top = Math.min(r.bottom + 5, window.innerHeight - menu.offsetHeight - 8);
    const left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8);
    menu.style.top = Math.max(8, top) + "px";
    menu.style.left = Math.max(8, left) + "px";
    // Close on background scroll (the anchored menu would detach), but NOT when
    // scrolling inside the menu itself (long book/chapter lists are scrollable).
    const onScroll = (e) => { if (!menu.contains(e.target)) closeMenus(); };
    const onDocClick = (e) => {
      if (!menu.contains(e.target) && e.target !== anchor) closeMenus();
    };
    // Registered (and torn down by closeMenus) as a pair so neither leaks.
    menuCleanup = () => {
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("scroll", onScroll, true);
    };
    setTimeout(() => {
      document.addEventListener("click", onDocClick);
      window.addEventListener("scroll", onScroll, true);
    }, 0);
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });

  // ---- Shared hover tooltip (lock icon + any [data-tip] element) ----

  let tooltipEl = null;
  function showTooltip(el) {
    const text = el.dataset.tip;
    if (!text) return;
    hideTooltip();
    tooltipEl = document.createElement("div");
    tooltipEl.className = "tooltip";
    tooltipEl.textContent = text;
    document.body.appendChild(tooltipEl);
    const r = el.getBoundingClientRect();
    let top = r.bottom + 6;
    // Flip above the anchor if it would overflow the viewport bottom.
    if (top + tooltipEl.offsetHeight > window.innerHeight - 6) {
      top = r.top - tooltipEl.offsetHeight - 6;
    }
    let left = r.left + r.width / 2 - tooltipEl.offsetWidth / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - tooltipEl.offsetWidth - 8));
    tooltipEl.style.top = Math.max(8, top) + "px";
    tooltipEl.style.left = left + "px";
  }
  function hideTooltip() {
    if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  }
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest("[data-tip]");
    if (t) showTooltip(t);
  });
  document.addEventListener("mouseout", (e) => {
    if (e.target.closest("[data-tip]")) hideTooltip();
  });
  // 클릭으로 대상이 DOM 에서 사라지면(카드 ✕ 등) mouseout 이 오지 않아 말풍선이
  // 화면에 남는다 → 누르는 순간 닫는다.
  document.addEventListener("mousedown", hideTooltip, true);

  // ---- Rail drawer slide animation (shared by log/cart/notes drawers) ----
  // CSS drives the motion (transform transition + .open class). slideOpen unhides
  // then adds .open on the next frame so the transition runs (slide in); slideClose
  // removes .open (slide back out = 역재생) and sets hidden once it finishes, so the
  // panel animates out instead of snapping away via display:none.
  function slideOpen(el) {
    if (!el) return;
    el.hidden = false;
    void el.offsetWidth;          // force reflow so adding .open transitions
    el.classList.add("open");
  }
  function slideClose(el) {
    if (!el || !el.classList.contains("open")) return;  // already closed/closing
    el.classList.remove("open");                        // → slide out (reverse)
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      el.removeEventListener("transitionend", onEnd);
      if (!el.classList.contains("open")) el.hidden = true;  // still closed → hide
    };
    const onEnd = (e) => { if (e.target === el && e.propertyName === "transform") finish(); };
    el.addEventListener("transitionend", onEnd);
    setTimeout(finish, 600);      // fallback if transitionend never fires
  }
  const drawerOpen = (el) => !!(el && el.classList.contains("open"));

  // ---- Activity log drawer + toast (UI only; work without the bridge) ----

  const drawer = $("log-drawer");
  function openDrawer() {
    if (!drawer) return;
    if (typeof closeCart === "function") closeCart();  // 상호배타: 장바구니 드로어 닫기
    if (typeof closeNotes === "function") closeNotes();  // 상호배타: 노트 레일 닫기
    slideOpen(drawer);
    $("log-toggle").classList.add("on");
    const dot = $("log-dot");
    if (dot) dot.hidden = true;
  }
  function closeDrawer() {
    if (!drawer) return;
    slideClose(drawer);
    $("log-toggle").classList.remove("on");
  }
  if ($("log-toggle")) {
    $("log-toggle").addEventListener("click", () =>
      drawerOpen(drawer) ? closeDrawer() : openDrawer()
    );
  }
  if ($("log-close")) $("log-close").addEventListener("click", closeDrawer);

  function flagUnread() {
    if (drawer && !drawerOpen(drawer)) {
      const dot = $("log-dot");
      if (dot) dot.hidden = false;
    }
  }

  function toast(msg) {
    const wrap = $("toast-wrap");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.classList.add("fade");
      setTimeout(() => el.remove(), 320);
    }, 2400);
  }

  // ---- Live mode ----

  function hasBridge() {
    return window.pywebview && window.pywebview.api;
  }

  const api = () => window.pywebview.api;

  const state = {
    versions: [],          // [{name, display}]
    versionsNames: [],      // [name]
    viewer: [],            // active viewer version names (global, shown in all bible cards)
    primary: null,          // default version (first viewer / first DB)
    lastBook: null, lastChapter: null,  // last viewed position (bootstrap default)
    monitoring: false,
    fontSize: 11,
    readingFont: "",        // custom reading font family ('' = 기본 Pretendard)
    searchVersion: null,    // version used for keyword search (default = primary)
    searchClickNav: false,  // search hit click also jumps a bible card
    autoCopyTop: false,     // 검색 시 최고 점수 결과를 클립보드에 자동 복사
    searchSyn: true,        // v1.1.11 검색어 유의어 확장(고어↔현대어)
    viewMode: "interleave", // v1.1.6 본문 보기 모드: 'interleave'(절별 대조) | 'split'(병렬 독서)
    subtitlePreset: "green", // v1.2.0 자막 창 배색: green|navy|black|white|theme
    theme: "light",         // 색 테마: light|dark|paper|sage|navy|black|custom (web/js/theme.js)
    customTheme: null,      // "직접 만들기" 기준 색 {base, bg, text, accent}
    booksCache: {},         // version -> [{num,short,long}]
    chapCache: {},          // "version:book" -> [chapters]
    primaryBooks: [],       // primary version's book list (for search autocomplete)
    lexAvail: { ko: false, en: false },  // installed dictionary modules (original_lang/)
    lexSources: [],         // 원전 분해 소스 후보 [{name, display, lang}] (name=''=개역한글S)
    studySources: { en: [], ko: [] },  // 영한 끊어 읽기 역본 후보(Library.study_sources)
    isPremium: true,        // business guard (Phase 1): false → free-tier limits
  };

  /** 색 테마를 바꾸고 저장한다(백엔드가 dark_mode 도 바탕에 맞춰 같이 쓴다). */
  function setTheme(name) {
    state.theme = name;
    Theme.apply(name, state.customTheme);
    if (hasBridge()) api().set_app_setting("theme", name);
  }

  function applyFontScale() {
    root.style.setProperty("--reading-scale", (state.fontSize / 11).toFixed(3));
  }

  // Per-version book / chapter lists (cached; each bible card may differ).
  async function booksFor(version) {
    if (!state.booksCache[version]) state.booksCache[version] = await api().get_books(version);
    return state.booksCache[version];
  }
  async function chaptersFor(version, book) {
    const k = version + ":" + book;
    if (!state.chapCache[k]) state.chapCache[k] = await api().get_chapters(version, book);
    return state.chapCache[k];
  }
  function bookLongFor(version, num) {
    const b = (state.booksCache[version] || []).find((x) => x.num === num);
    return b ? b.long : "?";
  }
  function bookShortFor(version, num) {
    const b = (state.booksCache[version] || []).find((x) => x.num === num);
    return b ? b.short : "?";
  }
  // ---- 역본 메뉴 언어별 묶기 (v1.2.1) ----
  // 언어는 백엔드가 DB info.language 를 v.lang 으로 준다. 비어 있으면 표시 이름의
  // 글자로 추정한다. 그룹 순서는 LANG_ORDER, 그 밖은 라벨순, 모르는 것("기타")은 맨 끝.
  const LANG_LABELS = { ko: "한국어", en: "English", my: "မြန်မာ (Myanmar)", ctd: "Tedim", lus: "Mizo" };
  const LANG_ORDER = ["ko", "en", "my", "ctd", "lus"];
  function versionLang(v) {
    if (v.lang) return v.lang;
    const s = (v.display || "") + v.name;
    if (/[가-힣]/.test(s)) return "ko";
    if (/[က-႟]/.test(s)) return "my";
    return "";
  }
  // versions: [{name, display, lang}], toItem(v) → 메뉴 항목. 언어가 둘 이상이면
  // 언어 제목 항목({header})을 끼워 넣고, 그룹 안은 이름순으로 정렬해 돌려준다.
  function versionMenuItems(versions, toItem) {
    const groups = new Map();
    versions.forEach((v) => {
      const lang = versionLang(v);
      if (!groups.has(lang)) groups.set(lang, []);
      groups.get(lang).push(v);
    });
    const other = window.I18N && I18N.getLang() === "en" ? "Other" : "기타";
    const label = (lang) => lang ? (LANG_LABELS[lang] || lang) : other;
    const rank = (lang) => {
      if (!lang) return LANG_ORDER.length + 1;
      const i = LANG_ORDER.indexOf(lang);
      return i < 0 ? LANG_ORDER.length : i;
    };
    const langs = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b)));
    const out = [];
    langs.forEach((lang) => {
      if (langs.length > 1) out.push({ header: true, label: label(lang) });
      groups.get(lang)
        .sort((a, b) => (a.display || a.name).localeCompare(b.display || b.name))
        .forEach((v) => out.push(toItem(v)));
    });
    return out;
  }

  function displayName(name) {
    const v = state.versions.find((x) => x.name === name);
    return v ? v.display : name;
  }

  async function boot() {
    // i18n: load ko(fallback)+active locale via the bridge, then sweep the page.
    // Runs first so static UI is translated before the data-driven render starts.
    if (window.I18N) { try { await I18N.boot(); } catch (_) {} }
    const init = await api().get_initial();
    // Language persistence: the BACKEND settings file is authoritative. The
    // front-end's i18n stores its choice in localStorage, but pywebview serves
    // from 127.0.0.1 on a random port each launch, so that localStorage origin
    // changes every run and the saved language is orphaned → reverted to ko.
    // The backend (bibleclip_settings.json) survives, so apply ITS ui_lang to the
    // front-end when they diverged (was backwards: we used to push the front-end's
    // reverted value back, clobbering the correctly-persisted backend choice).
    if (window.I18N && init.ui_lang && init.ui_lang !== I18N.getLang()) {
      try { await I18N.setLang(init.ui_lang); } catch (_) {}
    }
    state.versions = init.versions;
    state.versionsNames = init.versions.map((v) => v.name);
    state.primary = init.primary || (state.versionsNames[0] || null);
    state.viewer = (init.viewer && init.viewer.length)
      ? init.viewer
      : [state.primary].filter(Boolean);
    state.lastBook = init.last.book;
    state.lastChapter = init.last.chapter;
    state.primaryBooks = init.books || [];
    state.lexSources = init.interlin_sources || [];  // 원전 분해 소스 후보(개역한글S + KJV+ 등)
    state.studySources = init.study_sources || { en: [], ko: [] };
    state.enko = !!init.enko;   // 영한 뜻풀이 자료가 있음(영어공부 카드 → 사전 카드)
    // Restore persisted UI prefs (shared with the desktop app).
    state.customTheme = init.custom_theme ? Theme.cleanCustom(init.custom_theme) : null;
    state.theme = Theme.fromSettings(init.theme, init.dark_mode);
    if (state.theme === "custom" && !state.customTheme) state.theme = init.dark_mode ? "dark" : "light";
    Theme.apply(state.theme, state.customTheme);
    Help.setVisible(init.show_help !== false);   // 버튼 옆 ? 도움말(설정 › 화면)
    state.fontSize = init.font_size || 11;
    applyFontScale();
    bootReadingFont(init.reading_font || "");   // inject+apply saved custom reading font
    // 사전 기본 표시 언어 = 프로그램 언어(ui_lang) 추종 (v1.1.5: 별도 lex_lang 토글 폐기).
    // I18N 은 위에서 init.ui_lang 으로 이미 정렬됨 → getLang() 이 곧 프로그램 언어.
    lexLang = (window.I18N && I18N.getLang() === "en") ? "en" : "ko";
    if (init.lex) state.lexAvail = init.lex;
    state.isPremium = init.is_premium !== false;  // default premium unless backend says false
    state.searchClickNav = !!init.search_click_navigates;
    state.autoCopyTop = !!init.auto_copy_top_result;
    state.searchSort = init.search_sort || "rank";   // 검색 결과 정렬(기억함)
    state.searchSyn = init.search_synonyms !== false;   // 기본 켜짐
    state.viewMode = init.view_mode === "split" ? "split" : "interleave";
    state.subtitlePreset = init.subtitle_preset || "green";
    state.tourDone = !!init.tour_done;
    state.whatsNewSeen = init.whatsnew_seen || "";   // 새 기능 안내를 본 버전(tour.js)
    state.appVersion = init.version || "";
    const verLabel = $("app-ver");
    if (verLabel && init.version) verLabel.textContent = "v" + init.version;

    // Build the card workspace from the saved layout (or a sensible default).
    await CardManager.init(init.web_cards_layout);
    state.searchVersion = CardManager.primaryVersion();
    renderVerChips();

    // 라이브 UI 언어 전환은 search-notes.js 의 retranslateViewport(단일 진입점)가
    // 처리한다 — 카드 헤더 라벨/툴팁 + 동적 뷰를 한 곳에서 다시 그린다(훅 누락 방지).

    // FEAT-08: restore the backend-persisted sermon cart (survives restart;
    // replaces the localStorage fast-paint, which the random loopback port made
    // unreliable). Must run before/with wireCart so the drawer renders restored.
    restoreCart(init.cart || []);

    wireGlobalControls();
    wireMonitor();
    wireCart();
    wireNotesRail();
    wireTabs();
    wireUpdate();
    wireAppSettings();
    wireReadingFontMenu();
    wireSubtitleToggle();
    wireAliasManager();
    Help.decorate();   // 정적 줄(위쪽 줄 · 도구 줄 · 설정 창 · 서랍) 끝에 ?
    if (init.auto_update_check) checkUpdate(true); // silent startup check
    maybePatchModal(); // first-run-after-update patch notes (Phase 4)
    Tour.wire();
    Tour.maybeAutoStart(); // 첫 실행 안내(patch notes 창이 닫힌 뒤)
  }

  // ============================================================
  //  CardManager — modular multi-card workspace
  // ============================================================

  // Android app (android/app/src/main/assets/android/bridge.js marks itself):
  // a phone screen holds at most two cards, 성경 본문 only — no original-
  // language data ships on Android, so 원어/사전 cards would sit empty.
  const IS_ANDROID = !!(window.pywebview && window.pywebview.platform === "android");
  const MAX_BIBLE = IS_ANDROID ? 2 : 4;
  // 카드 타입 라벨. TYPE_LABEL은 ko 베이스(= i18n 폴백), typeLabel()은 렌더 시점의
  // 현재 언어 문자열을 돌려준다. card-title span은 data-i18n도 달아 언어 전환 시
  // apply() 재스윕으로 즉시 갱신된다(카드 재렌더 불필요).
  const TYPE_LABEL = { bible: "성경 본문", interlinear: "원전 분해", lexicon: "사전", study: "영어공부", memo: "메모" };
  function typeLabel(type) {
    return window.I18N ? I18N.t("card.type." + type, TYPE_LABEL[type]) : TYPE_LABEL[type];
  }
  const ID_PREFIX = { bible: "bible", interlinear: "inter", lexicon: "lex", study: "study", memo: "memo" };
  const BODY_CLASS = { bible: "scripture", interlinear: "interlin", lexicon: "lex", study: "study", memo: "memo" };

  const LOCK_CLOSED = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  const LOCK_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';

