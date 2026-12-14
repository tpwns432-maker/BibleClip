// BibleClip web frontend — search-notes (묵상노트·툴팁·업데이트/패치 모달·설정 UI·
// 역본칩·모니터·통합검색·뷰 전환). Shares global scope; runs boot() last.

"use strict";

  // ---- 묵상 노트 + verse context menu (Phase 3) ----
  const noteCache = {};   // cardId -> { "<verse>": text } (string keys from JSON)
  let verseMenuEl = null;

  function hideVerseMenu() { if (verseMenuEl) { verseMenuEl.remove(); verseMenuEl = null; } }

  function refLabel(card, verse) {
    const b = (state.primaryBooks || []).find((x) => x.num === card.book);
    return `${b ? b.long : card.book} ${card.chapter}:${verse}`;
  }

  function showVerseMenu(card, verse, x, y) {
    hideVerseMenu();
    const has = !!(noteCache[card.id] && noteCache[card.id][verse]);
    const m = document.createElement("div");
    m.className = "ctx-menu";
    m.innerHTML =
      `<div class="ctx-item" data-a="copy">${I18N.t("ctx.copyVerse")}</div>` +
      `<div class="ctx-item" data-a="note">${has ? I18N.t("ctx.noteEdit") : I18N.t("ctx.noteNew")}</div>` +
      `<div class="ctx-item" data-a="cart">${I18N.t("cart.add")}</div>` +
      (Memo.available() ? `<div class="ctx-item" data-a="memo">${I18N.t("ctx.toMemo")}</div>` : "") +
      `<div class="ctx-item" data-a="orig">${I18N.t("ctx.lookupOriginal")}</div>`;
    // F11: 전체화면 요소 밖의 DOM 은 아예 렌더되지 않으므로 body 에 붙이면 발표 중
    // 우클릭 메뉴가 보이지 않는다(openQuickSearch 와 같은 처리). `.ctx-menu` 는
    // position:fixed 라 어느 쪽에 붙어도 좌표계는 뷰포트 기준으로 같다.
    (document.fullscreenElement || document.body).appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, window.innerWidth - r.width - 8) + "px";
    m.style.top = Math.min(y, window.innerHeight - r.height - 8) + "px";
    m.addEventListener("mousedown", (e) => {
      const it = e.target.closest(".ctx-item");
      if (!it) return;
      e.preventDefault();
      const a = it.dataset.a;
      hideVerseMenu();
      if (a === "copy") copyVersesFromCard(card, [verse]);
      else if (a === "note") openNoteEditor(card, verse);
      else if (a === "cart") addVerseToCart(card, verse);
      else if (a === "memo") Memo.insertVerses(card, [verse]);
      else if (a === "orig") openOriginalFor(card, verse);
    });
    verseMenuEl = m;
  }
  document.addEventListener("mousedown", (e) => {
    if (verseMenuEl && !e.target.closest(".ctx-menu")) hideVerseMenu();
  }, true);
  document.addEventListener("scroll", hideVerseMenu, true);
  window.addEventListener("resize", hideVerseMenu);

  // Open (or focus) a linked 원어 card for the verse's chapter.
  function openOriginalFor(card, verse) {
    CardManager.ensureInterlinearFor(card.id);
  }

  // 우클릭 → 설교 장바구니에 담기. 책이름은 표시 중 viewer 역본 기준(카드 복사와 동일).
  function addVerseToCart(card, verse) {
    const ver = state.viewer[0] || state.primary;
    addToCart({ book_num: card.book, chapter: card.chapter, verses: [verse],
      short_name: bookShortFor(ver, card.book) });
  }

  async function openNoteEditor(card, verse) {
    hideVerseMenu();
    let existing = null;
    try { existing = await api().get_note(card.book, card.chapter, verse); } catch (e) {}
    const back = document.createElement("div");
    back.className = "note-modal-back";
    back.innerHTML =
      `<div class="note-modal" role="dialog" aria-modal="true">` +
        `<div class="note-modal-h"><span>📄 ${I18N.t("note.title")}</span>` +
          `<span class="note-modal-ref">${esc(refLabel(card, verse))}</span></div>` +
        `<textarea class="note-ta" placeholder="${esc(I18N.t("note.placeholder"))}"></textarea>` +
        `<div class="note-modal-foot">` +
          `<button class="btn note-del" ${existing ? "" : "hidden"}>${I18N.t("common.delete")}</button>` +
          `<span class="note-modal-spacer"></span>` +
          `<button class="btn note-cancel">${I18N.t("common.cancel")}</button>` +
          `<button class="btn primary note-save">${I18N.t("common.save")}</button>` +
        `</div>` +
      `</div>`;
    // 절 우클릭 메뉴에서 열리므로 F11 에서도 도달 가능 → 메뉴와 같은 곳에 붙인다.
    // (`.note-modal-back` 은 position:fixed; inset:0 이라 부모가 바뀌어도 동일하게 덮는다.)
    (document.fullscreenElement || document.body).appendChild(back);
    const ta = back.querySelector(".note-ta");
    ta.value = (existing && existing.text) || "";
    setTimeout(() => ta.focus(), 0);

    const close = () => back.remove();
    const refresh = async () => {
      // re-decorate the card so the badge appears/disappears immediately
      await CardManager.decorateNotesFor(card);
    };
    back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
    back.querySelector(".note-cancel").addEventListener("click", close);
    back.querySelector(".note-save").addEventListener("click", async () => {
      await api().set_note(card.book, card.chapter, verse, ta.value);
      await refresh();
      toast(I18N.t("note.saved"));
      close();
    });
    const del = back.querySelector(".note-del");
    if (del) del.addEventListener("click", async () => {
      await api().delete_note(card.book, card.chapter, verse);
      await refresh();
      toast(I18N.t("note.deleted"));
      close();
    });
    back.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) back.querySelector(".note-save").click();
    });
  }

  // Clicking a 📄 badge opens its note editor.
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".note-badge");
    if (!b) return;
    const sec = b.closest('.mcard[data-type="bible"]');
    if (!sec) return;
    const card = CardManager.bibleCards().find((c) => c.id === sec.dataset.id);
    if (card) { e.stopPropagation(); openNoteEditor(card, +b.dataset.v); }
  }, true);

  // ---- Hover tooltip over original-language words ----

  let tipTimer = null, tipEl = null, tipKey = null;

  function hideTip() {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    if (tipEl) { tipEl.remove(); tipEl = null; }
    tipKey = null;
  }

  function scheduleTip(code, verse, book, chapter, x, y) {
    const key = code + ":" + verse;
    if (key === tipKey) return;
    hideTip();
    tipKey = key;
    tipTimer = setTimeout(async () => {
      const res = await api().hover_summary(code, book || null, chapter || null, verse || null);
      if (tipKey !== key) return; // pointer moved away while loading
      const head = res.headword
        ? `<div class="tip-head"><span class="tip-heb">${esc(res.headword)}</span>` +
          (res.reading ? `<span class="tip-rom">${esc(res.reading)}</span>` : "") + `</div>`
        : "";
      const lines = (res.lines || []).map(esc).join("<br>");
      tipEl = document.createElement("div");
      tipEl.className = "lex-tip";
      tipEl.innerHTML = `${head}<span class="tip-code">[${esc(code)}]</span>${lines ? "<br>" + lines : ""}`;
      document.body.appendChild(tipEl);
      const tx = Math.min(x + 14, window.innerWidth - tipEl.offsetWidth - 10);
      const ty = Math.min(y + 16, window.innerHeight - tipEl.offsetHeight - 10);
      tipEl.style.left = Math.max(8, tx) + "px";
      tipEl.style.top = Math.max(8, ty) + "px";
    }, 400);
  }

  // ---- Update check (GitHub releases) ----

  let updateInfo = null;

  // Translate a bridge error: prefer the stable error_code via t(); fall back to
  // the Korean 'error' the backend still ships, then a keyed default. (Backend
  // 1-B: user-facing messages are returned as error_code, translated here.)
  function bridgeErr(r, fallbackKey) {
    if (r && r.error_code && window.I18N) return I18N.t(r.error_code, r.error || "");
    if (r && r.error) return r.error;
    return window.I18N ? I18N.t(fallbackKey) : "";
  }

  async function checkUpdate(silent) {
    if (!silent) toast(I18N.t("update.checking"));
    let r = null;
    try { r = await api().check_update(); } catch (e) { r = null; }
    if (!r || !r.ok) { if (!silent) toast(I18N.t("update.checkFailed")); return; }
    if (r.has_update && r.mandatory) {
      // Soft forced update (Phase 4): non-dismissible modal, but app still runs.
      updateInfo = r;
      showForcedUpdate(r);
    } else if (r.has_update && !(silent && r.skipped)) {
      updateInfo = r;
      $("ub-text").textContent = I18N.t("update.available", { latest: r.latest, current: r.current });
      $("update-banner").hidden = false;
    } else if (!silent) {
      toast(I18N.t("update.upToDate", { current: r.current }));
    }
  }

  // Non-dismissible "update required" modal (Phase 4). Driven by the kill-switch
  // manifest's recommend_version (soft threshold) — distinct from the hard
  // min_version block at startup.
  function showForcedUpdate(r) {
    if (document.querySelector(".forced-back")) return;
    const back = document.createElement("div");
    back.className = "note-modal-back forced-back";
    back.innerHTML =
      `<div class="note-modal forced-modal" role="dialog" aria-modal="true">` +
        `<div class="patch-h forced-h">⚠ ${I18N.t("update.requiredTitle")}</div>` +
        `<p class="forced-text">${I18N.t("update.requiredBody", { current: esc(r.current), latest: esc(r.latest) })}</p>` +
        `<div class="note-modal-foot"><span class="note-modal-spacer"></span>` +
          `<button class="btn forced-page">${I18N.t("ub.releases")}</button>` +
          `<button class="btn primary forced-install">${I18N.t("ub.install")}</button></div>` +
      `</div>`;
    document.body.appendChild(back);
    back.querySelector(".forced-page").addEventListener("click", () => api().open_releases_page());
    back.querySelector(".forced-install").addEventListener("click", async () => {
      const x = await api().install_update();
      if (!x || !x.ok) toast(bridgeErr(x, "toast.installUseReleases"));
    });
    // intentionally non-dismissible: no backdrop / Escape close.
  }

  // First-run-after-update patch notes (Phase 4).
  async function maybePatchModal() {
    let p = null;
    try { p = await api().get_patch_notes(); } catch (e) { p = null; }
    if (!p || !p.show || !(p.notes || []).length) return;
    const back = document.createElement("div");
    back.className = "note-modal-back";
    back.innerHTML =
      `<div class="note-modal patch-modal" role="dialog" aria-modal="true">` +
        `<div class="patch-h"><span class="patch-badge">NEW</span> ${I18N.t("update.notesTitle", { version: esc(p.version) })}</div>` +
        `<ul class="patch-list">${p.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` +
        `<label class="patch-dismiss"><input type="checkbox" class="patch-cb"> ${I18N.t("update.dontShowAgain")}</label>` +
        `<div class="note-modal-foot"><span class="note-modal-spacer"></span>` +
          (window.Tour && Tour.hasWhatsNew(p.version)
            ? `<button class="btn patch-tour">${I18N.t("update.whatsNewTour")}</button>` : "") +
          `<button class="btn primary patch-ok">${I18N.t("common.confirm")}</button></div>` +
      `</div>`;
    document.body.appendChild(back);
    const close = () => {
      try { api().dismiss_patch(!!back.querySelector(".patch-cb").checked); } catch (e) {}
      back.remove();
    };
    back.querySelector(".patch-ok").addEventListener("click", close);
    const tourBtn = back.querySelector(".patch-tour");
    if (tourBtn) tourBtn.addEventListener("click", () => { close(); Tour.startWhatsNew(p.version); });
    back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  }

  function wireUpdate() {
    if ($("update-btn")) $("update-btn").addEventListener("click", () => checkUpdate(false));
    if ($("ub-open")) $("ub-open").addEventListener("click", () => api().open_releases_page());
    if ($("ub-skip")) $("ub-skip").addEventListener("click", () => {
      if (updateInfo) api().skip_update(updateInfo.latest);
      $("update-banner").hidden = true;
    });
    if ($("ub-close")) $("ub-close").addEventListener("click", () => { $("update-banner").hidden = true; });
    if ($("ub-install")) $("ub-install").addEventListener("click", async () => {
      const r = await api().install_update();
      if (!r || !r.ok) { toast(bridgeErr(r, "toast.installCannotStart")); return; }
      $("ub-text").textContent = I18N.t("update.preparing");
      $("ub-install").disabled = true;
    });
  }

  function onUpdateProgress(pct, kb, total) {
    const t = $("ub-text");
    if (t) t.textContent = total ? `${I18N.t("update.downloading")} ${pct}% (${kb.toLocaleString()} / ${total.toLocaleString()} KB)`
                                 : `${I18N.t("update.downloading")} ${kb.toLocaleString()} KB`;
  }
  function onUpdateReady() {
    const t = $("ub-text");
    // 폰: 앱이 스스로 바꿔 끼우지 않고 안드로이드 설치 화면이 뜬다.
    if (t) t.textContent = I18N.t(IS_ANDROID ? "update.installPrompt" : "update.applying");
  }
  function onUpdateError(msg) {
    toast(I18N.t("update.failedPrefix") + msg);
    const b = $("ub-install");
    if (b) b.disabled = false;
  }

  // ---- App settings modal (⚙ gear) ----
  // v1.1.5: 사전 언어 toolbar 토글/설정 제거 — syncLangSeg 폐기. 사전 언어는 프로그램
  // 언어 추종 + 사전 카드 pill / 사전 창 드롭다운에서 표면별 전환.

  function setSeg(seg, current, onPick, eq) {
    if (!seg) return;
    const same = eq || ((a, b) => a === b);
    seg.querySelectorAll(".opt").forEach((opt) => {
      opt.classList.toggle("on", same(opt.dataset.val, current));
      opt.onclick = () => {
        seg.querySelectorAll(".opt").forEach((o) => o.classList.remove("on"));
        opt.classList.add("on");
        onPick(opt.dataset.val);
      };
    });
  }

  function setSwitch(row, on, onToggle) {
    if (!row) return;
    const sw = row.querySelector(".switch");
    sw.classList.toggle("on", !!on);
    row.onclick = () => {
      const next = !sw.classList.contains("on");
      sw.classList.toggle("on", next);
      onToggle(next);
    };
  }

  // UI 언어가 토글로 바뀌었는지 표시. 백엔드 동기화(디스크 쓰기)는 토글마다 하지 않고
  // 모달을 닫을 때 1회만 — 빠른 연속 토글이 pywebview 브릿지/OneDrive 파일잠금과 겹쳐
  // UI가 멈추던 문제 방지. 화면 전환 자체는 순수 프론트(localStorage+DOM)라 영향 없음.
  let _uiLangDirty = false;

  function closeAppSettings() {
    const m = $("settings-modal");
    if (m) m.hidden = true;
    if (_uiLangDirty && window.I18N) {
      _uiLangDirty = false;
      try { api().set_app_setting("ui_lang", I18N.getLang()); } catch (_) {}
    }
  }

  async function openAppSettings() {
    const m = $("settings-modal");
    if (!m) return;
    const s = await api().get_app_settings();
    const ver = $("set-version");
    if (ver) ver.textContent = "v" + s.version;

    // UI 표시 언어 (i18n) — 재시작 없이 즉시 전환. 화면 전환은 순수 프론트(localStorage+DOM).
    // 백엔드 ui_lang 기록(Python-렌더 표면용)은 토글마다가 아니라 모달 닫을 때 1회만 한다.
    if (window.I18N) {
      setSeg($("opt-ui-lang"), I18N.getLang(), (val) => {
        if (val === I18N.getLang()) return;   // 무변경 클릭 무시(불필요 디스크 쓰기 방지)
        I18N.setLang(val);
        _uiLangDirty = true;
        renderThemeSettings();   // 견본 이름은 JS 가 그리므로 다시
      });
    }
    renderThemeSettings();
    const fontPill = $("opt-reading-font");
    if (fontPill) fontPill.textContent = state.readingFont || I18N.t("font.default");

    setSeg($("opt-poll"), s.poll_interval,
      (val) => api().set_app_setting("poll_interval", parseFloat(val)),
      (a, b) => parseFloat(a) === parseFloat(b));

    // v1.1.6 본문 보기 모드 — 절별 대조 / 병렬 독서(좌우 컬럼). 즉시 재렌더(재시작 불필요).
    // 모드 전환(레이아웃 변경) 시에도 읽던 절을 유지한다(snapshot→reload→realign).
    setSeg($("opt-view-mode"), state.viewMode, async (val) => {
      const next = val === "split" ? "split" : "interleave";
      if (next === state.viewMode) return;
      const anchors = CardManager.snapshotAnchors();
      state.viewMode = next;
      api().set_app_setting("view_mode", next);
      await CardManager.reloadAllBible();
      CardManager.realignAnchors(anchors);
    });

    // v1.2.0 자막 배색 — 바꾸면 백엔드가 자막 창에 즉시 밀어준다(창이 열려 있을 때).
    // 이 창에서는 미리보기가 없으므로 여기선 저장만 한다.
    setSeg($("opt-subtitle-preset"), state.subtitlePreset || "green", (val) => {
      state.subtitlePreset = val;
      api().set_app_setting("subtitle_preset", val);
    });

    // v1.1.5: 사전 '기본 언어' 설정 제거 — 사전 언어는 프로그램 언어 추종 + 사전 카드
    // pill / 사전 창 드롭다운에서 표면별 전환(opt-lex-lang UI 삭제됨).

    setSwitch($("opt-search-nav"), s.search_click_navigates, (on) => {
      state.searchClickNav = on;
      api().set_app_setting("search_click_navigates", on);
    });
    setSwitch($("opt-search-syn"), s.search_synonyms !== false, (on) => {
      state.searchSyn = on;
      api().set_app_setting("search_synonyms", on);
    });
    setSwitch($("opt-auto-copy"), s.auto_copy_top_result, (on) => {
      state.autoCopyTop = on;
      api().set_app_setting("auto_copy_top_result", on);
    });
    setSwitch($("opt-auto-update"), s.auto_update_check,
      (on) => api().set_app_setting("auto_update_check", on));
    setSwitch($("opt-show-help"), s.show_help !== false, (on) => {
      api().set_app_setting("show_help", on);
      Help.setVisible(on);
    });

    wireSettingsActions();
    m.hidden = false;
  }

  // ---- 색 테마 (docs/CUSTOM_THEME_PLAN.md) ----
  // 견본을 누르면 바로 바뀌고 저장된다. "직접"이면 아래 편집 줄이 열리고, 색을 고르는
  // 동안(input) 앱 전체가 따라 바뀐다 — 저장은 잠깐 멈췄을 때 한 번(색 고르기 창을 끌면
  // input 이 초당 수십 번 온다).
  let _customSaveTimer = null;

  function themeSwatch(name, seeds, on, tip) {
    const label = I18N.t("theme." + name);
    return `<button type="button" class="theme-sw${on ? " on" : ""}" data-val="${name}" title="${tip || label}"`
      + ` style="--sw-bg:${seeds.bg};--sw-text:${seeds.text};--sw-accent:${seeds.accent}">`
      + `<span class="theme-dot">가</span><span class="theme-name">${label}</span></button>`;
  }

  function renderThemeSettings() {
    const box = $("opt-theme"), edit = $("theme-edit");
    if (!box || !edit || !window.Theme) return;
    // 색 섞기(color-mix)를 못 하는 WebView 면 라이트·다크만.
    const names = Theme.ORDER.filter((n) => Theme.supported() || n === "light" || n === "dark");
    box.innerHTML = names.map((n) => themeSwatch(n, Theme.seedsOf(n, state.customTheme), n === state.theme)).join("");
    box.onclick = (e) => {
      const b = e.target.closest(".theme-sw");
      if (!b || b.dataset.val === state.theme) return;
      // 처음 "직접"을 고르면 지금 보고 있는 테마의 색에서 시작한다.
      if (b.dataset.val === "custom" && !state.customTheme) {
        state.customTheme = Object.assign({}, Theme.seedsOf(state.theme, null));
        api().set_app_setting("custom_theme", state.customTheme);
      }
      setTheme(b.dataset.val);
      renderThemeSettings();
    };
    edit.hidden = state.theme !== "custom";
    if (edit.hidden) return;
    const c = Theme.cleanCustom(state.customTheme);
    setSeg($("opt-theme-base"), c.base, (v) => updateCustomTheme({ base: v }));
    edit.querySelectorAll('input[type="color"]').forEach((inp) => {
      inp.value = c[inp.dataset.key];
      inp.oninput = () => updateCustomTheme({ [inp.dataset.key]: inp.value });
    });
    const from = $("opt-theme-from");
    if (from) {
      from.innerHTML = names.filter((n) => n !== "custom").map((n) => themeSwatch(n, Theme.PRESETS[n], false,
        I18N.t("modal.themeFromTip", { name: I18N.t("theme." + n) }))).join("");
      from.onclick = (e) => {
        const b = e.target.closest(".theme-sw");
        if (!b) return;
        updateCustomTheme(Theme.PRESETS[b.dataset.val]);
        renderThemeSettings();   // 바탕·색 칸도 새 값으로
      };
    }
    showThemeWarnings(c);
  }

  function updateCustomTheme(patch) {
    state.customTheme = Theme.cleanCustom(Object.assign({}, Theme.cleanCustom(state.customTheme), patch));
    Theme.apply("custom", state.customTheme);
    const sw = document.querySelector('#opt-theme .theme-sw[data-val="custom"]');
    if (sw) {
      sw.style.setProperty("--sw-bg", state.customTheme.bg);
      sw.style.setProperty("--sw-text", state.customTheme.text);
      sw.style.setProperty("--sw-accent", state.customTheme.accent);
    }
    showThemeWarnings(state.customTheme);
    clearTimeout(_customSaveTimer);
    const saved = state.customTheme;
    _customSaveTimer = setTimeout(() => api().set_app_setting("custom_theme", saved), 300);
  }

  function showThemeWarnings(seeds) {
    const el = $("theme-warn");
    if (!el) return;
    const ws = Theme.warnings(seeds);
    el.hidden = !ws.length;
    el.textContent = ws.map((w) => I18N.t(w.kind === "text" ? "theme.warnText" : "theme.warnAccent",
      { ratio: w.ratio.toFixed(1) })).join(" ");
  }

  function wireSettingsActions() {
    const df = $("act-data-folder");
    if (df) df.onclick = async () => {
      const r = await api().open_data_folder();
      if (!r || !r.ok) toast(I18N.t("toast.folderOpenFail"));
    };
    const gh = $("act-github");
    if (gh) gh.onclick = () => api().open_github();
    const up = $("act-update");                       // 폰: 위쪽 줄이 없어 설정 창에서 확인
    if (up) up.onclick = () => checkUpdate(false);
    const rs = $("act-reset");
    if (rs) {
      rs.textContent = I18N.t("modal.actReset");
      let armed = false;
      rs.onclick = async () => {
        if (!armed) { armed = true; rs.textContent = I18N.t("settings.resetArm"); return; }
        await api().reset_settings();
        location.reload();   // re-read the fresh defaults
      };
    }
  }

  function wireAppSettings() {
    const gear = $("nav-app-settings");
    if (gear) gear.addEventListener("click", openAppSettings);
    const close = $("settings-close");
    if (close) close.addEventListener("click", closeAppSettings);
    const overlay = $("settings-modal");
    if (overlay) overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeAppSettings();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAppSettings();
    });
  }

  // ---- Global version chip management (ver-chips in the controls bar) ----
  // First chip = primary (drives book/chapter navigation + search default).
  // Chips are drag-reorderable with a LIVE gap: while dragging, every chip
  // slides in real time to preview where things will land.

  function renderVerChips() {
    const box = $("ver-chips");
    if (!box) return;
    box.innerHTML = state.viewer.map((name, i) => {
      const isPrimary = i === 0;
      // Phone: the short name only (KRV, KJV+) — full titles wrap and eat the screen.
      return `<span class="pill sel${isPrimary ? " primary" : ""}" data-ver="${esc(name)}" draggable="true">` +
        `${esc(IS_ANDROID ? name : displayName(name))}<span class="x">✕</span></span>`;
    }).join("");
    box.querySelectorAll(".pill.sel .x").forEach((x) => {
      x.addEventListener("click", async (e) => {
        e.stopPropagation();
        const name = e.currentTarget.closest("[data-ver]").dataset.ver;
        if (state.viewer.length <= 1) { toast(I18N.t("toast.keepOneVersion")); return; }
        await updateViewerVersions(state.viewer.filter((v) => v !== name));
      });
    });
  }

  // FLIP settle: capture chip x-positions before a re-render, animate to rest after.
  function chipRects() {
    const m = new Map();
    const box = $("ver-chips");
    if (box) box.querySelectorAll(".pill.sel").forEach((el) => {
      m.set(el.dataset.ver, el.getBoundingClientRect().left);
    });
    return m;
  }
  function flipChips(prev) {
    const box = $("ver-chips");
    if (!box) return;
    const els = box.querySelectorAll(".pill.sel");
    els.forEach((el) => {
      const before = prev.get(el.dataset.ver);
      if (before == null) return;
      const dx = before - el.getBoundingClientRect().left;
      if (!dx) return;
      el.style.transition = "none";
      el.style.transform = `translateX(${dx}px)`;
    });
    requestAnimationFrame(() => {
      els.forEach((el) => {
        if (!el.style.transform) return;
        el.style.transition = "transform .22s cubic-bezier(.2,.8,.25,1)";
        el.style.transform = "";
      });
    });
  }

  async function updateViewerVersions(newViewer) {
    const prev = chipRects();
    // 역본 추가/제거로 카드를 다시 그려도 읽던 절을 유지(장 맨 위로 튐 방지). 폰트
    // 변경과 동일한 절 앵커 스냅샷/복원 인프라(BUG-01) 재사용 — 재렌더가 끝난 뒤
    // 복원해야 새 DOM에서 절을 찾으므로 reloadAllBible 을 await 한다.
    const anchors = CardManager.snapshotAnchors();
    state.viewer = newViewer;
    renderVerChips();
    flipChips(prev);
    await CardManager.reloadAllBible();
    CardManager.realignAnchors(anchors);
    state.searchVersion = CardManager.primaryVersion();
    updateSearchVerLabel();
    if (hasBridge()) api().set_viewer_versions(newViewer);
  }

  // ---- chip drag-reorder with live gap ----

  const CHIP_GAP = 6; // matches .ver-chips CSS gap
  let chipDrag = null;

  function wireChipDrag() {
    const box = $("ver-chips");
    if (!box) return;

    box.addEventListener("dragstart", (e) => {
      const chip = e.target.closest(".pill.sel");
      if (!chip) return;
      const all = [...box.querySelectorAll(".pill.sel")];
      chipDrag = {
        name: chip.dataset.ver,
        el: chip,
        // untransformed snapshot — insertion math always uses these
        chips: all.map((el) => {
          const r = el.getBoundingClientRect();
          return { el, name: el.dataset.ver, left: r.left, width: r.width };
        }),
        lastIdx: null,
      };
      chip.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", chip.dataset.ver); } catch (_) {}
    });

    box.addEventListener("dragover", (e) => {
      if (!chipDrag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      // insertion index among the *other* chips from the pointer X
      const others = chipDrag.chips.filter((c) => c.el !== chipDrag.el);
      let idx = others.length;
      for (let i = 0; i < others.length; i++) {
        if (e.clientX < others[i].left + others[i].width / 2) { idx = i; break; }
      }
      if (idx === chipDrag.lastIdx) return;
      chipDrag.lastIdx = idx;
      layoutChipGap(idx);
    });

    box.addEventListener("drop", (e) => {
      if (!chipDrag) return;
      e.preventDefault();
      commitChipDrag();
    });
    box.addEventListener("dragend", () => {
      if (chipDrag) commitChipDrag(); // dropped outside → settle (no change committed below)
    });
  }

  // Live preview: every chip (including the translucent drag source) slides to
  // where it WOULD sit if dropped at `insertIdx`.
  function layoutChipGap(insertIdx) {
    const dragChip = chipDrag.chips.find((c) => c.el === chipDrag.el);
    const others = chipDrag.chips.filter((c) => c.el !== chipDrag.el);
    const newOrder = [...others.slice(0, insertIdx), dragChip, ...others.slice(insertIdx)];
    let x = Math.min(...chipDrag.chips.map((c) => c.left));
    newOrder.forEach((c) => {
      const shift = x - c.left;
      c.el.style.transform = shift ? `translateX(${shift}px)` : "";
      x += c.width + CHIP_GAP;
    });
  }

  async function commitChipDrag() {
    const drag = chipDrag;
    chipDrag = null;
    drag.el.classList.remove("dragging");
    const others = drag.chips.filter((c) => c.el !== drag.el).map((c) => c.name);
    const order = drag.lastIdx == null
      ? state.viewer.slice()
      : [...others.slice(0, drag.lastIdx), drag.name, ...others.slice(drag.lastIdx)];
    // FLIP from the on-screen (transformed) positions to the re-rendered order —
    // chips land exactly where the live preview showed them, no jump.
    const prev = new Map();
    drag.chips.forEach((c) => prev.set(c.name, c.el.getBoundingClientRect().left));
    const changed = order.join(" ") !== state.viewer.join(" ");
    state.viewer = order;
    renderVerChips();
    flipChips(prev);
    if (changed) {
      if (hasBridge()) api().set_viewer_order(order);
      // 역본 순서 변경으로 카드를 다시 그려도 읽던 절 유지(추가/제거와 동일 패턴).
      const anchors = CardManager.snapshotAnchors();
      CardManager.reloadAllBible().then(() => CardManager.realignAnchors(anchors));
      state.searchVersion = CardManager.primaryVersion();
      updateSearchVerLabel();
    }
  }

  // ---- Clipboard monitoring ----

  function setStatus(active) {
    const badge = $("status-badge");
    const btn = $("monitor-btn");
    if (badge) {
      badge.textContent = active ? I18N.t("monitor.active") : I18N.t("topbar.statusIdle");
      badge.classList.toggle("on", active);
    }
    if (btn) btn.textContent = active ? I18N.t("monitor.stop") : I18N.t("topbar.monitorStart");
  }

  const refLog = [];  // caught references, newest last (index === log row order)

  function vlist(verses) {
    if (!verses || !verses.length) return I18N.t("ref.whole");
    return verses.join(", ");
  }

  // Append an internally-copied reference to the activity log (좌측 클립보드
  // 드로어). The clipboard monitor's onReference uses this same refLog/renderLog
  // path; in-app 클릭·드래그·검색 결과 복사도 여기로 통합 기록한다.
  function logReference(entry) {
    refLog.push({ kind: "reference", ...entry });
    renderLog();
    flagUnread();
  }

  function renderLog() {
    const list = $("log-list");
    if (!list) return;
    if (!refLog.length) {
      list.innerHTML = `<div class="log-empty">${I18N.t("drawer.logEmpty")}</div>`;
      return;
    }
    list.innerHTML = refLog
      .map((e, i) => {
        if (e.kind === "keyword") {
          return `<div class="log-row keyword"><div class="log-ref"># ${esc(e.keyword)}</div><div class="log-meta">${I18N.t("log.keywordSearch")}</div></div>`;
        }
        return `<div class="log-row" data-log="${i}"><div class="log-ref">${esc(e.short_name)} ${e.chapter}:${esc(vlist(e.verses))}</div><div class="log-meta"><span class="log-count">${I18N.t("log.nVersions", { n: e.n_parts })}</span></div><span class="cart-add-btn" data-cart-add-log="${i}" title="${esc(I18N.t("cart.add"))}">＋</span></div>`;
      })
      .reverse()
      .join("");
    list.querySelectorAll("[data-log]").forEach((row) => {
      row.addEventListener("click", async (ev) => {
        if (ev.target.closest("[data-cart-add-log]")) return;  // ＋ 는 장바구니 담기 전용
        const e = refLog[Number(row.dataset.log)];
        if (!e) return;
        CardManager.goToRef(e.book_num, e.chapter, e.verses);
        const r = await api().copy_reference(e.book_num, e.chapter, e.verses || []);
        if (r && r.ok) toast(I18N.t("toast.recopiedRef", { ref: `${e.short_name} ${e.chapter}:${vlist(e.verses)}` }));
      });
    });
    list.querySelectorAll("[data-cart-add-log]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const e = refLog[Number(btn.dataset.cartAddLog)];
        if (e) addToCart({ book_num: e.book_num, chapter: e.chapter, verses: e.verses, short_name: e.short_name });
      });
    });
  }

  function wireMonitor() {
    const btn = $("monitor-btn");
    if (!btn) return;
    let busy = false;
    btn.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      try {
        if (!state.monitoring) {
          const res = await api().start_monitoring();
          if (res && res.ok) {
            state.monitoring = true;
            setStatus(true);
          } else {
            toast(I18N.t("toast.monitorStartFail"));
          }
        } else {
          await api().stop_monitoring();
          state.monitoring = false;
          setStatus(false);
        }
      } finally {
        busy = false;
      }
    });

    // Python → JS event channel (clipboard monitor runs on a worker thread).
    window.bibleclip = {
      onReference(r) {
        refLog.push({ kind: "reference", ...r });
        renderLog();
        flagUnread();
        toast(I18N.t("toast.convertedCopied", { ref: `${r.short_name} ${r.chapter}:${vlist(r.verses)}` }));
        showView("viewer"); // a caught reference always returns to the bible view
        CardManager.goToRef(r.book_num, r.chapter, r.verses);
        Memo.receiveReference(r);   // 메모 '받아 적기'가 켜져 있으면 그 본문을 메모에도
        // 첫 실행 안내(tour.js)의 '직접 복사해 보기' 단계가 인식 성공을 알 수 있게 알린다.
        document.dispatchEvent(new CustomEvent("bc:reference", { detail: r }));
      },
      onKeyword(keyword) {
        refLog.push({ kind: "keyword", keyword });
        renderLog();
        flagUnread();
        toast(I18N.t("toast.keywordSearch", { keyword }));
        showView("search");
        runSearch(keyword);
      },
      // FEAT-07: live cart sync from another window (the pop-out, or our own
      // set_cart echo). RE-RENDER ONLY — never write back, so there's no echo
      // loop. Skip mid-drag so an in-progress reorder isn't yanked out.
      onCartChanged(items) {
        if (cartDragFrom !== null) return;
        cart = Array.isArray(items) ? items : [];
        pruneCartSel();
        renderCart();
        const cd = $("cart-drawer");
        if (cd && !drawerOpen(cd)) { const dot = $("cart-dot"); if (dot) dot.hidden = false; }
      },
      // FEAT-07: pop-out cart clicked a verse → jump the main viewer (works even
      // in F11 fullscreen; the cart window keeps focus on the other monitor).
      cartGoto(book, chapter, verses) {
        showView("viewer");
        CardManager.goToRef(book, chapter, verses);
      },
      // 자막 슬라이드가 바뀌면 백엔드가 양 창에 민다(v1.2.0). 조작 화면은 지금
      // 무엇이 송출 중인지만 알면 되므로 최신 payload 만 들고 있는다 — ◀ ▶ 제어
      // UI 가 붙는 다음 단계에서 이 값을 그린다.
      onSlideChanged(payload) { slideState = payload || null; },
      onUpdateProgress,
      onUpdateReady,
      onUpdateError,
    };
  }

  // ---- Sermon cart / cue sheet (오늘의 설교 성구, 2순위) ----
  // Clicking an item re-copies it (same path as a log row). Added via the hover
  // ＋ on search results / activity-log rows. The cart drawer is mutually
  // exclusive with the activity-log drawer.
  //
  // FEAT-08 영속성: the cart is persisted BACKEND-side (userdata/sermon_cart.json,
  // surfaced via get_initial.cart and restoreCart below). localStorage was
  // unreliable — pywebview serves from 127.0.0.1 on a random port each launch, so
  // its origin (and thus localStorage) changed every run and orphaned the cart.
  // We keep a localStorage cache only as a pre-boot fast-paint; the backend list
  // is authoritative and replaces it on boot.
  const CART_KEY = "bibleclip_cart";
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); if (!Array.isArray(cart)) cart = []; } catch (_) { cart = []; }

  // Write-through: backend file (authoritative, origin-independent) + a
  // localStorage cache. saveCart() is sync everywhere; the bridge call is
  // fire-and-forget so reorder/add/remove stay snappy.
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (_) {}
    try { api().set_cart(cart); } catch (_) {}
  }
  // Restore the persisted cart from the boot payload (get_initial.cart). Backend
  // is the source of truth, so this REPLACES the localStorage fast-paint.
  function restoreCart(items) {
    cart = Array.isArray(items) ? items.slice() : [];
    cartSel.clear();
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (_) {}
    renderCart();
  }
  function cartKey(it) { return `${it.book_num}|${it.chapter}|${(it.verses || []).join(",")}`; }

  // 선택 추출용 체크 상태 — cartKey 기준(인덱스가 아니라 항목 동일성으로 추적해
  // 삭제/재정렬에도 유지). 세션 한정(localStorage 미영속).
  const cartSel = new Set();
  let cartDragFrom = null;   // FEAT-01: 드래그 중인 항목의 원본 인덱스(드롭 시 재배치)
  let cartDrag = null;       // FEAT-01 재구축(v1.1.5): 현재 진행 중인 칩 드래그 상태
  // cart 에 더 이상 없는 키는 선택 집합에서 정리.
  function pruneCartSel() {
    const live = new Set(cart.map(cartKey));
    [...cartSel].forEach((k) => { if (!live.has(k)) cartSel.delete(k); });
  }

  function addToCart(item) {
    const it = {
      book_num: item.book_num, chapter: item.chapter,
      verses: (item.verses || []).slice(), short_name: item.short_name || "",
    };
    if (!it.book_num) return;
    if (cart.some((c) => cartKey(c) === cartKey(it))) { toast(I18N.t("cart.dup")); return; }
    cart.push(it);
    saveCart();
    renderCart();
    if (!drawerOpen($("cart-drawer"))) {
      const dot = $("cart-dot"); if (dot) dot.hidden = false;  // unread badge
    }
    toast(I18N.t("cart.added"));
  }
  function removeFromCart(i) { cart.splice(i, 1); pruneCartSel(); saveCart(); renderCart(); }
  // 비우기는 되돌릴 수 없어 두 번 눌러야 한다(설정 초기화와 같은 방식). 3초 지나면 원래대로.
  let clearArmed = null;
  function clearCart() {
    const btn = $("cart-clear");
    if (!clearArmed && cart.length) {
      if (btn) { btn.textContent = I18N.t("cart.clearArm"); btn.classList.add("armed"); }
      clearArmed = setTimeout(disarmClear, 3000);
      return;
    }
    disarmClear();
    cart = []; cartSel.clear(); saveCart(); renderCart();
  }
  function disarmClear() {
    clearTimeout(clearArmed); clearArmed = null;
    const btn = $("cart-clear");
    if (btn) { btn.textContent = I18N.t("cart.clear"); btn.classList.remove("armed"); }
  }

  function renderCart() {
    const list = $("cart-list");
    if (!list) return;
    const foot = $("cart-foot");
    if (!cart.length) {
      list.innerHTML = `<div class="log-empty" data-i18n="cart.empty">${I18N.t("cart.empty")}</div>`;
      if (foot) foot.hidden = true;
      return;
    }
    list.innerHTML = cart.map((e, i) => {
      const checked = cartSel.has(cartKey(e)) ? " checked" : "";
      return `<div class="log-row cart-item" data-cart="${i}" draggable="true" data-tip="${esc(I18N.t("cart.itemTip"))}">` +
        `<input type="checkbox" class="cart-cb" data-cb="${i}"${checked} ` +
          `title="${esc(I18N.t("cart.selectThis"))}">` +
        `<div class="log-ref">${esc(e.short_name)} ${e.chapter}:${esc(vlist(e.verses))}</div>` +
        `<span class="cart-del-btn" data-del="${i}" title="${esc(I18N.t("cart.remove"))}">✕</span>` +
      `</div>`;
    }).join("");
    list.querySelectorAll("[data-cart]").forEach((row) => {
      row.addEventListener("click", async (ev) => {
        if (ev.target.closest("[data-del]") || ev.target.closest(".cart-cb")) return;
        const e = cart[Number(row.dataset.cart)];
        if (!e) return;
        const r = await api().copy_reference(e.book_num, e.chapter, e.verses || []);
        if (r && r.ok) {
          row.classList.add("copied");
          setTimeout(() => row.classList.remove("copied"), 600);
          toast(I18N.t("toast.recopiedRef", { ref: `${e.short_name} ${e.chapter}:${vlist(e.verses)}` }));
        }
        if (state.searchClickNav) {   // 찾기 옵션처럼: 클릭 시 본문(viewer)으로 이동
          showView("viewer");
          CardManager.goToRef(e.book_num, e.chapter, e.verses);
        }
      });
    });
    list.querySelectorAll(".cart-cb").forEach((cb) => {
      cb.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const e = cart[Number(cb.dataset.cb)];
        if (!e) return;
        const k = cartKey(e);
        if (cb.checked) cartSel.add(k); else cartSel.delete(k);
        syncCartSelAll();
      });
    });
    list.querySelectorAll("[data-del]").forEach((x) => {
      x.addEventListener("click", (ev) => { ev.stopPropagation(); removeFromCart(Number(x.dataset.del)); });
    });
    // DnD 리스너는 #cart-list 위임으로 wireCart()에서 1회만 — 매 렌더 재바인딩 불필요.
    if (foot) foot.hidden = false;
    syncCartSelAll();
  }

  // FEAT-01 DnD 재구축(v1.1.5) — 역본 칩과 동일한 검증된 패턴.
  // ★ 진단: 기존 cart DnD 는 dragover 마다 끌고 있는 행을 insertBefore 로 DOM 에서 직접
  // 옮겼는데, Chromium/WebView2 에서 **드래그 중인 엘리먼트를 DOM 이동하면 진행 중인
  // HTML5 드래그가 중단**된다 → 고스트만 뜨고 재배치/커밋이 안 됐다. 역본 칩(정상 동작)은
  // 이를 피해 드래그 중엔 DOM 을 건드리지 않고 transform(translateY) 프리뷰만, drop 시점에
  // 한 번만 실제 순서를 커밋한다. cart 도 같은 방식으로 재구축한다.
  // 리스너는 #cart-list 에 위임으로 1회 바인딩(renderCart 가 innerHTML 만 교체).
  function wireCartDnD() {
    const list = $("cart-list");
    if (!list || list._cartDnDWired) return;
    list._cartDnDWired = true;

    list.addEventListener("dragstart", (e) => {
      const row = e.target.closest(".cart-item");
      if (!row || !list.contains(row)) return;
      if (e.target.closest("[data-del]") || e.target.closest(".cart-cb")) { e.preventDefault(); return; }
      const rows = [...list.querySelectorAll(".cart-item")].map((el) => {
        const r = el.getBoundingClientRect();
        return { el, idx: Number(el.dataset.cart), top: r.top, height: r.height };
      });
      cartDrag = { el: row, idx: Number(row.dataset.cart), rows, lastIdx: null };
      cartDragFrom = cartDrag.idx;                 // onCartChanged 재렌더 가드
      row.classList.add("dragging");
      try {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(cartDrag.idx));
      } catch (_) {}
    });

    list.addEventListener("dragover", (e) => {
      if (!cartDrag) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = "move"; } catch (_) {}
      // 끌고 있는 행을 제외한 형제들의 중점과 커서 Y 를 비교해 삽입 인덱스 산출.
      const others = cartDrag.rows.filter((c) => c.el !== cartDrag.el);
      let idx = others.length;
      for (let i = 0; i < others.length; i++) {
        if (e.clientY < others[i].top + others[i].height / 2) { idx = i; break; }
      }
      if (idx === cartDrag.lastIdx) return;
      cartDrag.lastIdx = idx;
      layoutCartGap(idx);
    });

    list.addEventListener("drop", (e) => { if (cartDrag) { e.preventDefault(); commitCartDrag(); } });
    list.addEventListener("dragend", () => { if (cartDrag) commitCartDrag(); });  // 밖에 떨궈도 정착
  }

  // 라이브 프리뷰: 모든 행(투명해진 드래그 원본 포함)이 insertIdx 로 드롭됐을 때의
  // 자리로 translateY 슬라이드 — DOM 순서는 그대로 두고 transform 만(드래그 안 끊김).
  // 원래 슬롯 top 들을 그대로 재사용하므로 행 간 간격에 의존하지 않는다(gap-agnostic).
  function layoutCartGap(insertIdx) {
    const dragRow = cartDrag.rows.find((c) => c.el === cartDrag.el);
    const others = cartDrag.rows.filter((c) => c.el !== cartDrag.el);
    const newOrder = [...others.slice(0, insertIdx), dragRow, ...others.slice(insertIdx)];
    const slotTops = cartDrag.rows.map((c) => c.top);   // 원래 슬롯 위치
    newOrder.forEach((c, i) => {
      const shift = slotTops[i] - c.top;
      c.el.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  }

  function commitCartDrag() {
    const drag = cartDrag;
    cartDrag = null;
    cartDragFrom = null;
    drag.el.classList.remove("dragging");
    const others = drag.rows.filter((c) => c.el !== drag.el);
    const next = drag.lastIdx == null
      ? cart.slice()
      : (() => {
          const items = others.map((c) => cart[c.idx]);
          return [...items.slice(0, drag.lastIdx), cart[drag.idx], ...items.slice(drag.lastIdx)];
        })();
    // 화면(transform 프리뷰)에서 보이던 위치 → 재렌더 후 자연 위치로 FLIP 정착(점프 방지).
    const prev = new Map();
    drag.rows.forEach((c) => {
      const it = cart[c.idx];
      if (it) prev.set(cartKey(it), c.el.getBoundingClientRect().top);
    });
    if (next.length === cart.length) { cart = next; saveCart(); }
    renderCart();
    flipCartSettle(prev);
  }

  // FLIP 정착: 재렌더된 행을 직전(프리뷰) 위치에서 자연 위치로 부드럽게 안착시킨다.
  function flipCartSettle(prev) {
    const list = $("cart-list");
    if (!list) return;
    const els = [...list.querySelectorAll(".cart-item")];
    els.forEach((el) => {
      const it = cart[Number(el.dataset.cart)];
      const before = it && prev.get(cartKey(it));
      if (before == null) return;
      const dy = before - el.getBoundingClientRect().top;
      if (!dy) return;
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    });
    requestAnimationFrame(() => {
      els.forEach((el) => {
        if (!el.style.transform) return;
        el.style.transition = "transform .2s cubic-bezier(.2,.8,.25,1)";
        el.style.transform = "";
      });
    });
  }

  // "전체 선택" 체크박스를 현재 선택 상태에 맞춘다(전부 선택 시 on, 일부면 indeterminate).
  function syncCartSelAll() {
    const all = $("cart-selall-cb");
    if (!all) return;
    const n = cart.length, sel = cart.filter((e) => cartSel.has(cartKey(e))).length;
    all.checked = n > 0 && sel === n;
    all.indeterminate = sel > 0 && sel < n;
  }

  // 일괄 추출: items(=카트 항목들)를 현재 출력 포맷으로 한 번에 클립보드 내보내기.
  async function extractCart(items, allMode) {
    if (!items.length) { toast(I18N.t("cart.noneSelected")); return; }
    const payload = items.map((e) => ({ book: e.book_num, chapter: e.chapter, verses: e.verses || [] }));
    let r = null;
    try { r = await api().copy_references(payload); } catch (_) { r = null; }
    if (!r || !r.ok) { toast(I18N.t("cart.extractFail")); return; }
    toast(I18N.t(allMode ? "cart.extractedAll" : "cart.extractedSelected", { n: r.n_items }));
  }
  function extractAllCart() { extractCart(cart.slice(), true); }
  function extractSelectedCart() {
    extractCart(cart.filter((e) => cartSel.has(cartKey(e))), false);
  }
  function toggleSelectAll(on) {
    cartSel.clear();
    if (on) cart.forEach((e) => cartSel.add(cartKey(e)));
    renderCart();
  }

  function openCart() {
    const cd = $("cart-drawer");
    if (!cd) return;
    if (typeof closeDrawer === "function") closeDrawer();   // 상호배타: 로그 드로어 닫기
    if (typeof closeNotes === "function") closeNotes();     // 상호배타: 노트 레일 닫기
    slideOpen(cd);
    $("cart-toggle").classList.add("on");
    const dot = $("cart-dot"); if (dot) dot.hidden = true;
    renderCart();
  }
  function closeCart() {
    slideClose($("cart-drawer"));
    const t = $("cart-toggle"); if (t) t.classList.remove("on");
  }
  function wireCart() {
    const tog = $("cart-toggle");
    if (tog) tog.addEventListener("click", () => drawerOpen($("cart-drawer")) ? closeCart() : openCart());
    const cl = $("cart-close"); if (cl) cl.addEventListener("click", closeCart);
    const po = $("cart-popout");   // FEAT-07: 분리된 장바구니 독립 창 열기
    if (po) po.addEventListener("click", () => { try { api().open_cart_window(); } catch (_) {} });
    const clr = $("cart-clear"); if (clr) clr.addEventListener("click", clearCart);
    const exAll = $("cart-extract-all"); if (exAll) exAll.addEventListener("click", extractAllCart);
    const exSel = $("cart-extract-sel"); if (exSel) exSel.addEventListener("click", extractSelectedCart);
    const selAll = $("cart-selall-cb");
    if (selAll) selAll.addEventListener("change", (e) => toggleSelectAll(e.target.checked));
    wireCartDnD();   // #cart-list 위임 1회 바인딩 (drag-reorder)
    renderCart();
  }

  // ---- 묵상 노트 레일 패널 (FEAT-03: 카드 폐기 → 슬라이딩 드로어) ----
  // 흩어진 절별 묵상 노트를 성경 순서로 모아보는 우측 슬라이딩 패널. 본문 카드를 넓게
  // 띄운 채 상시 접근 가능. 로그/장바구니 드로어와 상호배타. 행 클릭→본문 점프,
  // 선택(없으면 전체)을 클립보드 복사 / 텍스트 파일 저장(백엔드 copy_text/export_text_file).
  let notesData = [];
  const notesSel = new Set();   // book:chapter:verse 키 기준 선택(세션 한정)
  function noteRowKey(n) { return `${n.book}:${n.chapter}:${n.verse}`; }
  function notesNavVer() { return state.viewer[0] || state.primary; }
  // Part3-5: 텍스트 파일 익스포트 시 구절 덩어리 사이에 명확한 구분선을 강제 주입해,
  // 줄바꿈이 섞인 긴 메모에서도 구절 경계가 또렷하게 보이도록 한다. 클립보드 복사는
  // 기존대로 빈 줄(\n\n)만 — 구분선은 파일 저장 경로에서만 쓴다(divider=true).
  const NOTES_DIVIDER = "--------------------------------------------------";  // 50
  function buildNotesText(list, divider) {
    const v = notesNavVer();
    const sep = divider ? `\n\n${NOTES_DIVIDER}\n\n` : "\n\n";
    return list.map((n) => `${bookShortFor(v, n.book) || ""} ${n.chapter}:${n.verse}\n${n.text}`).join(sep);
  }
  function notesTargets() {              // 선택분, 없으면 전체
    const sel = notesData.filter((n) => notesSel.has(noteRowKey(n)));
    return sel.length ? sel : notesData;
  }
  function syncNotesSelAll() {
    const all = $("notes-selall-cb");
    if (!all) return;
    const n = notesData.length, sel = notesData.filter((x) => notesSel.has(noteRowKey(x))).length;
    all.checked = n > 0 && sel === n;
    all.indeterminate = sel > 0 && sel < n;
  }
  async function renderNotes() {
    const list = $("notes-list");
    if (!list) return;
    const foot = $("notes-foot");
    let notes = [];
    try { notes = (await api().get_all_notes()) || []; } catch (_) { notes = []; }
    notesData = notes;
    const live = new Set(notes.map(noteRowKey));                 // 사라진 노트 선택 정리
    [...notesSel].forEach((k) => { if (!live.has(k)) notesSel.delete(k); });
    if (!notes.length) {
      list.innerHTML = `<div class="log-empty" data-i18n-html="notes.empty">${I18N.t("notes.empty")}</div>`;
      if (foot) foot.hidden = true;
      return;
    }
    const v = notesNavVer();
    try { await booksFor(v); } catch (_) {}                      // 책이름 캐시 보장
    list.innerHTML = notes.map((n) => {
      const k = noteRowKey(n);
      const short = esc(bookShortFor(v, n.book) || "");
      const checked = notesSel.has(k) ? " checked" : "";
      const ts = n.ts ? `<span class="note-ts">${esc(String(n.ts).replace("T", " "))}</span>` : "";
      return `<div class="note-row" data-k="${esc(k)}" data-b="${n.book}" data-c="${n.chapter}" data-v="${n.verse}" data-tip="${esc(I18N.t("notes.rowTip"))}">` +
        `<input type="checkbox" class="note-cb"${checked} title="${esc(I18N.t("notes.selectThis"))}">` +
        `<div class="note-main"><div class="note-ref">${short} ${n.chapter}:${n.verse}${ts}</div>` +
        `<div class="note-text">${esc(n.text)}</div></div></div>`;
    }).join("");
    list.querySelectorAll(".note-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".note-cb")) return;                // 체크박스는 선택 전용
        showView("viewer");
        CardManager.goToRef(+row.dataset.b, +row.dataset.c, [+row.dataset.v]);  // 본문 점프
      });
    });
    list.querySelectorAll(".note-cb").forEach((cb) => {
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        const k = cb.closest(".note-row").dataset.k;
        if (cb.checked) notesSel.add(k); else notesSel.delete(k);
        syncNotesSelAll();
      });
    });
    if (foot) foot.hidden = false;
    syncNotesSelAll();
  }
  function openNotes() {
    const d = $("notes-drawer");
    if (!d) return;
    if (typeof closeDrawer === "function") closeDrawer();        // 상호배타: 로그 닫기
    closeCart();                                                 // 상호배타: 장바구니 닫기
    slideOpen(d);
    const t = $("notes-toggle"); if (t) t.classList.add("on");
    renderNotes();
  }
  function closeNotes() {
    slideClose($("notes-drawer"));
    const t = $("notes-toggle"); if (t) t.classList.remove("on");
  }
  function wireNotesRail() {
    const tog = $("notes-toggle");
    if (tog) tog.addEventListener("click", () => drawerOpen($("notes-drawer")) ? closeNotes() : openNotes());
    const cl = $("notes-close"); if (cl) cl.addEventListener("click", closeNotes);
    const rl = $("notes-reload"); if (rl) rl.addEventListener("click", renderNotes);
    const sa = $("notes-selall-cb");
    if (sa) sa.addEventListener("change", (e) => {
      notesSel.clear();
      if (e.target.checked) notesData.forEach((n) => notesSel.add(noteRowKey(n)));
      renderNotes();
    });
    const cp = $("notes-copy");
    if (cp) cp.addEventListener("click", async () => {
      const list = notesTargets();
      if (!list.length) return;
      const r = await api().copy_text(buildNotesText(list));
      if (r && r.ok) toast(I18N.t("notes.copied", { n: list.length }));
    });
    const ex = $("notes-export");
    if (ex) ex.addEventListener("click", async () => {
      const list = notesTargets();
      if (!list.length) return;
      let r = null;
      try { r = await api().export_text_file(buildNotesText(list, true), "bibleclip_notes.txt"); } catch (_) {}
      if (r && r.ok) toast(I18N.t("notes.exported"));
      else if (!r || r.error !== "cancelled") toast(I18N.t("notes.exportFail"));
    });
  }

  // ---- F2 quick search (presentation jump, 3순위) ----
  // Type a reference (창 1:1 / Gen 1:1 / 1Ths 1:1) or keyword → jump the active /
  // fullscreen bible card to it. Appended INSIDE the fullscreen card when
  // presenting (else covers the window), so it shows over a fullscreen slide.
  function closeQuickSearch() {
    document.querySelectorAll(".qs-overlay").forEach((o) => o.remove());
  }
  // F2(본문 점프)와 F9(자막 송출)가 같은 입력창을 쓴다 — 사용자가 익힌 조작이 하나면
  // 되고, 상대 참조("22")도 한 곳에서만 풀린다. 무엇을 할지는 onSubmit 이 정한다.
  function openQuickSearch(opts) {
    closeQuickSearch();
    const o = opts || {};
    const onSubmit = o.onSubmit || quickJump;
    const host = document.fullscreenElement || document.body;
    const box = document.createElement("div");
    box.className = "qs-overlay" + (o.cls ? " " + o.cls : "");
    box.innerHTML = `<input type="text" class="qs-input" autocomplete="off" placeholder="${esc(I18N.t(o.placeholder || "present.qsPlaceholder"))}">`;
    host.appendChild(box);
    const input = box.querySelector(".qs-input");
    setTimeout(() => input.focus(), 0);
    box.addEventListener("mousedown", (e) => { if (e.target === box) closeQuickSearch(); });
    input.addEventListener("keydown", async (e) => {
      e.stopPropagation();
      // preventDefault: 처리 안 된 ESC 는 맥이 받아 창의 전체화면까지 풀어 버린다.
      if (e.key === "Escape") { e.preventDefault(); closeQuickSearch(); }
      else if (e.key === "Enter") {
        const q = input.value.trim();
        closeQuickSearch();
        if (q) await onSubmit(q);
      }
    });
  }
  // F2 단축 입력 (v1.1.14) — 책 이름을 생략하고 '지금 보고 있는 곳' 기준으로 적는다.
  // 발표 중에는 "이사야 44:22" 를 다 치기보다 "22" 한 번이 훨씬 빠르다.
  //   22      → 현재 장의 22절          22-24 / 22~24 → 현재 장의 22~24절
  //   22절    → 같음                    44:22 / 44:22-24 → 현재 책의 44장
  //   44장    → 현재 책의 44장
  // 책 이름이 붙은 기존 입력("사 44:22", "창 1:1")은 건드리지 않고 백엔드 파서로 간다.
  const vRange = (a, b) => {
    const out = [];
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.push(n);
    return out;
  };
  function relativeRef(q, ctx) {
    if (!ctx || !ctx.book) return null;
    const s = String(q).replace(/\s+/g, "");
    let m;
    // 44:22 · 44:22-24 — 장을 바꾸므로 현재 '책'만 물려받는다.
    if ((m = s.match(/^(\d+)[:：](\d+)(?:[-~－～](\d+))?$/))) {
      return { book: ctx.book, chapter: +m[1],
               verses: vRange(+m[2], m[3] ? +m[3] : +m[2]) };
    }
    // 44장 — 장만 이동(절 지정 없음).
    if ((m = s.match(/^(\d+)장$/))) {
      return { book: ctx.book, chapter: +m[1], verses: null };
    }
    // 22 · 22-24 · 22절 — 현재 장 안에서의 절.
    if ((m = s.match(/^(\d+)(?:[-~－～](\d+))?절?$/))) {
      return { book: ctx.book, chapter: ctx.chapter, sameChapter: true,
               verses: vRange(+m[1], m[2] ? +m[2] : +m[1]) };
    }
    return null;
  }

  // 지금 화면에 그려져 있는 절인가? 같은 장 안의 절 지정은 DOM 으로 바로 확인할 수
  // 있어 브리지 왕복이 필요 없다. 없는 절이면 조용히 무시한다(사용자 선택):
  // 키워드 검색으로 흘려보내면 "50" 이 민수기 7:50 같은 엉뚱한 곳으로 튄다.
  function verseOnScreen(n) {
    const body = document.querySelector('.mcard[data-type="bible"] .card-body');
    return !!(body && body.querySelector('.v[data-v="' + n + '"]'));
  }

  // 입력 한 줄 → {book, chapter, verses} 또는 null. F2·F9 공통 해석기.
  // 상대 참조("22", "44:22")를 먼저 보고, 아니면 백엔드 참조 파서("사 44:22")로 간다.
  async function resolveRefInput(q) {
    const rel = relativeRef(q, CardManager.jumpContext());
    if (rel) {
      // 같은 장 안의 절 지정인데 그 절이 없으면 아무것도 하지 않는다(엉뚱한 데로 튀지 않게).
      if (rel.sameChapter && !rel.verses.some(verseOnScreen)) return null;
      return { book: rel.book, chapter: rel.chapter, verses: rel.verses || [] };
    }
    let ref = null;
    try { ref = await api().resolve_reference(q); } catch (_) {}
    if (ref) {
      return { book: ref.book_num, chapter: ref.chapter, verses: ref.verses || [] };
    }
    return null;
  }

  async function quickJump(q) {
    const r = await resolveRefInput(q);
    if (r) {
      CardManager.goToRef(r.book, r.chapter, r.verses.length ? r.verses : null);
      return;
    }
    try {
      const res = await api().search(q, state.searchVersion || undefined, 1, searchMode());
      const h = (res.hits || [])[0];
      if (h) CardManager.goToRef(h.book, h.chapter, [h.verse]);
    } catch (_) {}
  }

  // F11 = present the active card fullscreen; F2 = quick jump; F9 = 자막 입력.
  // 맥 대체키(v1.2.1): 맥북 F키는 기본이 밝기·음악 키라 fn 을 같이 눌러야 하고, F11 은
  // macOS 의 '데스크탑 보기'에 잡혀 앱까지 오지 않는다 → ⌘⏎(발표, PowerPoint 와 같음) ·
  // ⌘K(빠른 이동) · ⌘J(자막). 한글 입력 상태에서도 잡히도록 e.key 대신 물리 키(e.code).
  // Windows 의 metaKey 는 Win 키라 맥에서만 켠다.
  document.addEventListener("keydown", (e) => {
    const cmd = I18N.IS_MAC && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    const typing = e.target.closest && e.target.closest("input, textarea, [contenteditable]");
    if (e.key === "F11" || (cmd && e.code === "Enter" && !typing)) { e.preventDefault(); CardManager.presentToggle(); }
    else if (e.key === "F2" || (cmd && e.code === "KeyK")) { e.preventDefault(); openQuickSearch(); }
    else if (e.key === "F9" || (cmd && e.code === "KeyJ")) { e.preventDefault(); openSlideInput(); }
  });

  // 현재 송출 중인 슬라이드(백엔드가 밀어준 것). 제어 UI 가 붙기 전까지는 보관만.
  let slideState = null;

  // 레일의 자막 창 아이콘 — 창을 열기만 한다(띄울 구절은 F9 나 장바구니가 정한다).
  // F9 만으로도 창이 열리지만, 단축키를 모르면 기능의 존재 자체를 알 수 없어서 둔다.
  function wireSubtitleToggle() {
    const b = $("subtitle-toggle");
    if (!b) return;
    b.addEventListener("click", async () => {
      try {
        const r = await api().open_subtitle_window();
        if (!r || !r.ok) toast(I18N.t("subtitle.openFail"));
      } catch (e) { toast(I18N.t("subtitle.openFail")); }
    });
  }

  // F9 — 입력한 구절을 자막(PPT) 창에 바로 띄운다. 장바구니에 담아둔 순서를 벗어나
  // 즉석으로 한 구절을 보여줘야 하는 일이 실제 예배에서 잦다.
  // 창이 아직 없으면 함께 열어준다(따로 여는 절차를 기억할 필요가 없게).
  function openSlideInput() {
    openQuickSearch({
      placeholder: "subtitle.qsPlaceholder",
      onSubmit: async (q) => {
        const r = await resolveRefInput(q);
        if (!r) return;                       // 못 알아들은 입력 = 무반응(F2 와 같은 규칙)
        try {
          await api().open_subtitle_window();
          await api().show_slide_ref(r.book, r.chapter, r.verses);
        } catch (e) {}
      },
    });
  }

  // ---- Custom reading fonts (fonts/ 폴더 → 동적 @font-face, 4순위) ----
  // The backend lists/serves user .ttf/.otf placed in the data 'fonts' folder;
  // we inject an @font-face from base64 and drive the scripture via --reading-font.
  let fontsList = [];                 // [{family, file}]
  const injectedFonts = new Set();
  // family 는 파일명에서 오므로, 따옴표/구두점이 CSS 를 깨뜨리지 않게 안전화.
  const cssFontName = (s) => String(s).replace(/["\\;{}<>\r\n]/g, "").trim();
  async function loadFontsList() {
    try { fontsList = await api().list_fonts(); } catch (_) { fontsList = []; }
    if (!Array.isArray(fontsList)) fontsList = [];
    return fontsList;
  }
  async function injectFont(family, file) {
    if (injectedFonts.has(family)) return true;
    let info = null;
    try { info = await api().get_font(file); } catch (_) {}
    if (!info || !info.b64) return false;
    const st = document.createElement("style");
    st.textContent = `@font-face{font-family:"${cssFontName(family)}";font-display:swap;` +
      `src:url(data:${info.mime};base64,${info.b64});}`;
    document.head.appendChild(st);
    injectedFonts.add(family);
    // 실제 글리프가 로드된 뒤에야 스크립처가 새 폰트로 리플로우된다 — 호출부가 로드 완료
    // 후 앵커 재정렬(BUG-01)을 하도록 여기서 기다린다(base64라 보통 즉시 완료).
    try { await document.fonts.load(`1em "${cssFontName(family)}"`); } catch (_) {}
    return true;
  }
  function applyReadingFont(family) {
    // BUG-01: a font-family swap reflows the scripture; pin the reading position
    // (and the linked 원어 카드) across it. No-op at boot (no cards yet).
    const anchors = (window.CardManager && CardManager.snapshotAnchors)
      ? CardManager.snapshotAnchors() : null;
    if (family) root.style.setProperty("--reading-font", `"${cssFontName(family)}", var(--font-ui)`);
    else root.style.removeProperty("--reading-font");
    state.readingFont = family || "";
    if (anchors && anchors.size) CardManager.realignAnchors(anchors);
  }

  // ---- A−/A+ font-size stepping (대형 스크린/방송 송출까지, 8–400) ----
  // 비례 스텝이지만 일반 읽기 구간(8–27px)에서는 1px 단위로 움직여 정수 크기를
  // 건너뛰지 않는다(구버전 round(size*0.12)는 13px부터 2씩 뛰어 14/16…을 스킵했다).
  // 그 위로는 단계적으로 폭을 키워 대형 스크린에서 빠르게 도달한다.
  const FONT_MIN = 8, FONT_MAX = 400;
  function fontStep(size) {
    if (size < 28) return 1;
    if (size < 80) return 2;
    return Math.max(4, Math.round(size * 0.05));
  }
  function nextFontSize(size, d) {
    const n = size + d * fontStep(size);
    return Math.max(FONT_MIN, Math.min(FONT_MAX, n));
  }
  async function selectReadingFont(family, file) {
    if (family && file && !(await injectFont(family, file))) { toast(I18N.t("font.loadFail")); return; }
    applyReadingFont(family);
    if (hasBridge()) api().set_app_setting("reading_font", family || "");
  }
  async function bootReadingFont(family) {        // boot: inject+apply saved font (no re-save)
    if (!family) return;
    await loadFontsList();
    const f = fontsList.find((x) => x.family === family);
    if (f && await injectFont(family, f.file)) applyReadingFont(family);
  }
  function wireReadingFontMenu() {
    const pill = $("opt-reading-font");
    if (!pill) return;
    pill.addEventListener("click", async () => {
      await loadFontsList();
      const items = [{ label: I18N.t("font.default"), value: "", on: !state.readingFont }]
        .concat(fontsList.map((f) => ({ label: f.family, value: f.family, on: state.readingFont === f.family })));
      openMenu(pill, items, async (family) => {
        const f = fontsList.find((x) => x.family === family);
        await selectReadingFont(family, f ? f.file : null);
        pill.textContent = family || I18N.t("font.default");
      });
    });
  }

  // ---- 사용자정의 약칭 관리 (설정 ▸ 참조 입력) ----
  // aliases_override.json 을 앱에서 직접 편집. 숫자는 책이름 맨 앞에만(파서 장번호 충돌
  // 방지) — 프론트가 1차 검증해 즉시 토스트하고, 백엔드가 최종 검증/저장한다(error_code).
  let aliasBookNum = null;
  const ALIAS_RE = /^\d*\s*[가-힣A-Za-z][^\d]*$/;
  const aliasBooks = () => state.primaryBooks || [];

  function setAliasBook(num) {
    aliasBookNum = num;
    const pill = $("alias-book");
    if (!pill) return;
    const b = aliasBooks().find((x) => x.num === num);
    pill.textContent = b ? b.long : I18N.t("alias.pickBook");
  }

  async function renderAliasList() {
    const host = $("alias-list");
    if (!host) return;
    let items = [];
    try { items = await api().get_aliases(); } catch (_) { items = []; }
    if (!items.length) { host.innerHTML = `<div class="log-empty">${I18N.t("alias.empty")}</div>`; return; }
    host.innerHTML = items.map((it) =>
      `<div class="alias-row"><span class="alias-name">${esc(it.alias)}</span>` +
      `<span class="alias-arrow">→</span><span class="alias-target">${esc(it.book_name)}</span>` +
      `<span class="alias-del" data-del="${esc(it.alias)}" title="${esc(I18N.t("alias.remove"))}">✕</span></div>`
    ).join("");
    host.querySelectorAll("[data-del]").forEach((x) => {
      x.addEventListener("click", async () => { await api().remove_alias(x.dataset.del); renderAliasList(); });
    });
  }

  async function addAlias() {
    const inp = $("alias-input");
    const alias = (inp.value || "").trim();
    if (!alias || !ALIAS_RE.test(alias)) { toast(I18N.t("alias.errFormat")); return; }
    if (aliasBookNum == null) { toast(I18N.t("alias.errBook")); return; }
    // 이미 다른 책을 가리키는 이름(예: "요한" = 요한복음)은 기본 인식이 우선해서 등록해도
    // 적용되지 않는다 → 조용히 저장하지 말고 알린다. 내가 등록해 둔 약칭을 다른 책으로
    // 바꾸는 경우는 지금 인식 결과가 '옛 대상'이므로 검사하지 않는다.
    try {
      const mine = (await api().get_aliases()) || [];
      if (!mine.some((a) => a.alias === alias)) {
        const taken = await api().resolve_reference(alias + " 1:1");
        if (taken && taken.book_num !== aliasBookNum) { toast(I18N.t("alias.errTaken")); return; }
      }
    } catch (_) {}
    const r = await api().add_alias(alias, aliasBookNum);
    if (!r || !r.ok) { toast(bridgeErr(r, "alias.errFormat")); return; }
    inp.value = "";
    toast(I18N.t("alias.added"));
    renderAliasList();
  }

  function openAliasManager() {
    const m = $("alias-modal");
    if (!m) return;
    aliasBookNum = null;
    const inp = $("alias-input"); if (inp) inp.value = "";
    setAliasBook(null);
    renderAliasList();
    m.hidden = false;
    if (inp) setTimeout(() => inp.focus(), 0);
  }
  function closeAliasManager() { const m = $("alias-modal"); if (m) m.hidden = true; }

  function wireAliasManager() {
    const open = $("act-alias"); if (open) open.addEventListener("click", openAliasManager);
    const close = $("alias-close"); if (close) close.addEventListener("click", closeAliasManager);
    const modal = $("alias-modal");
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) closeAliasManager(); });
    const add = $("alias-add-btn"); if (add) add.addEventListener("click", addAlias);
    const inp = $("alias-input");
    if (inp) inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") addAlias();
      else if (e.key === "Escape") closeAliasManager();
    });
    const pill = $("alias-book");
    if (pill) pill.addEventListener("click", () => {
      const books = aliasBooks();
      if (!books.length) { toast(I18N.t("alias.noBooks")); return; }
      openMenu(pill, books.map((b) => ({ label: b.long, value: b.num, on: b.num === aliasBookNum })),
        (num) => setAliasBook(num));
    });
  }

  // ---- Output settings tab (출력 설정) ----

  // label / opt label 은 i18n 키. 렌더 시 I18N.t 로 번역 → 언어 전환 시 재렌더로 갱신.
  // 포맷 샘플(1:1 · [ ] · - 등)은 ko/en 동일 값으로 로케일에 둔다(uniform 렌더).
  const FORMAT_ROWS = [
    { key: "book_name", label: "fmt.bookName",
      opts: [["long_ko", "fmt.bookLong"], ["short_ko", "fmt.bookShort"]] },
    { key: "chapter_verse_format", label: "fmt.cvFormat",
      opts: [["colon", "fmt.cvColon"], ["korean", "fmt.cvKorean"]] },
    { key: "bracket_style", label: "fmt.bracket",
      opts: [["none", "fmt.bracketNone"], ["[]", "fmt.bracketSquare"], ["()", "fmt.bracketParen"]] },
    { key: "ref_position", label: "fmt.position",
      opts: [["before", "fmt.posBefore"], ["after", "fmt.posAfter"]] },
    { key: "range_symbol", label: "fmt.rangeSymbol",
      opts: [["-", "fmt.rangeHyphen"], ["~", "fmt.rangeTilde"]] },
    { key: "ref_body_separator", label: "fmt.separator",
      opts: [[" - ", "fmt.sepHyphen"], [": ", "fmt.sepColon"], [" ", "fmt.sepSpace"]] },
    { key: "output_mode", label: "fmt.outputMode",
      opts: [["inline", "fmt.inline"], ["newline", "fmt.newline"]] },
  ];
  const TOGGLE_ROWS = [
    { key: "newline_show_cv", label: "fmt.newlineShowCv" },
    { key: "show_version_header", label: "fmt.showVersionHeader" },
    { key: "hide_reference", label: "fmt.hideReference" },
  ];

  // FEAT-02/05 매직 포맷터 매크로 태그 — 칩 버튼으로 입력창 커서 위치에 주입된다.
  // content2/version2 는 대조(병렬) 복사용 둘째 역본 본문/이름(FEAT-05).
  const FORMAT_MACRO_TAGS = ["{book_full}", "{book_short}", "{chap}", "{verse}",
                             "{content}", "{version}", "{content2}", "{version2}"];

  // 입력창의 현재 커서(selectionStart) 위치에 text 를 주입하고 커서를 그 뒤로 옮긴다.
  // (칩은 mousedown preventDefault 로 포커스를 뺏지 않아 selectionStart 가 보존된다.)
  function insertAtCaret(input, text) {
    if (input.disabled) return;
    const s = (input.selectionStart != null) ? input.selectionStart : input.value.length;
    const e = (input.selectionEnd != null) ? input.selectionEnd : input.value.length;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    const pos = s + text.length;
    input.focus();
    try { input.setSelectionRange(pos, pos); } catch (_) {}
  }

  let settingsLoaded = false;
  let setState = null; // {format:{...}, output_order:[...], versions:[...]}

  function dispOf(name) {
    const v = (setState.versions || []).find((x) => x.name === name);
    return v ? v.display : "";
  }

  async function refreshPreview() {
    const pre = $("set-preview");
    if (pre) pre.textContent = await api().get_preview();
  }

  function renderFormat() {
    const host = $("set-format");
    host.innerHTML = "";
    FORMAT_ROWS.forEach((row) => {
      const r = document.createElement("div");
      r.className = "set-row";
      const lab = document.createElement("span");
      lab.className = "set-label";
      lab.textContent = I18N.t(row.label);
      const seg = document.createElement("div");
      seg.className = "seg";
      row.opts.forEach(([val, label]) => {
        const opt = document.createElement("div");
        opt.className = "opt" + (setState.format[row.key] === val ? " on" : "");
        opt.textContent = I18N.t(label);
        opt.addEventListener("click", async () => {
          seg.querySelectorAll(".opt").forEach((o) => o.classList.remove("on"));
          opt.classList.add("on");
          setState.format[row.key] = val;
          await api().set_setting(row.key, val);
          refreshPreview();
        });
        seg.appendChild(opt);
      });
      r.appendChild(lab);
      r.appendChild(seg);
      r.dataset.helpRow = "fmt." + row.key;
      host.appendChild(r);
    });
    TOGGLE_ROWS.forEach((row) => {
      const t = document.createElement("div");
      t.className = "set-toggle";
      const lab = document.createElement("span");
      lab.className = "set-label";
      lab.textContent = I18N.t(row.label);
      const sw = document.createElement("span");
      sw.className = "switch" + (setState.format[row.key] ? " on" : "");
      sw.innerHTML = `<span class="knob"></span>`;
      t.appendChild(lab);
      t.appendChild(sw);
      t.dataset.helpRow = "fmt." + row.key;
      t.addEventListener("click", async () => {
        const next = !setState.format[row.key];
        setState.format[row.key] = next;
        sw.classList.toggle("on", next);
        await api().set_setting(row.key, next);
        refreshPreview();
      });
      host.appendChild(t);
    });

    // FEAT-02: 클립보드 매직 포맷터 — 유저 매크로 템플릿. 켜면 표준 서식 대신 템플릿이
    // 복사/미리보기에 즉시 반영. 태그는 클릭 가능한 칩 버튼으로 커서 위치에 주입되며
    // (타이핑도 그대로 가능), 켜짐 여부에 따라 입력/칩이 함께 활성·비활성된다.
    const enabled = !!setState.format.custom_format_enabled;
    const wrap = document.createElement("div");
    wrap.className = "set-custom-fmt" + (enabled ? "" : " disabled");
    const ct = document.createElement("div");
    ct.className = "set-toggle";
    const clab = document.createElement("span");
    clab.className = "set-label";
    clab.textContent = I18N.t("fmt.customEnable");
    const csw = document.createElement("span");
    csw.className = "switch" + (enabled ? " on" : "");
    csw.innerHTML = `<span class="knob"></span>`;
    ct.appendChild(clab); ct.appendChild(csw);
    ct.dataset.helpRow = "fmt.custom";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "set-input";
    inp.placeholder = "[{book_full} {chap}:{verse}] {content}";
    inp.value = setState.format.custom_format_template || "";
    inp.disabled = !enabled;
    const commitTmpl = async () => {
      if (inp.value === setState.format.custom_format_template) return;  // 무변경 저장 생략
      setState.format.custom_format_template = inp.value;
      await api().set_setting("custom_format_template", inp.value);
      refreshPreview();
    };
    // 태그 칩 버튼 행(입력창 상단). mousedown preventDefault 로 입력 포커스/커서를 지켜
    // selectionStart 위치에 정확히 주입한다.
    const chipRow = document.createElement("div");
    chipRow.className = "fmt-tagchips";
    FORMAT_MACRO_TAGS.forEach((tag) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "fmt-tagchip";
      chip.textContent = tag;
      chip.title = I18N.t("fmt.insertTag");
      chip.addEventListener("mousedown", (e) => e.preventDefault());  // keep caret/focus
      chip.addEventListener("click", () => { insertAtCaret(inp, tag); commitTmpl(); });
      chipRow.appendChild(chip);
    });
    const hint = document.createElement("div");
    hint.className = "set-hint";
    hint.textContent = I18N.t("fmt.customHint");
    wrap.appendChild(ct); wrap.appendChild(chipRow); wrap.appendChild(inp); wrap.appendChild(hint);
    host.appendChild(wrap);
    Help.decorate(host);
    ct.addEventListener("click", async () => {
      const next = !setState.format.custom_format_enabled;
      setState.format.custom_format_enabled = next;
      csw.classList.toggle("on", next);
      inp.disabled = !next;
      wrap.classList.toggle("disabled", !next);
      await api().set_setting("custom_format_enabled", next);
      refreshPreview();
    });
    inp.addEventListener("change", commitTmpl);   // blur 시 커밋(키 입력마다 저장 방지)
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
  }

  function orderBtn(txt, disabled, fn) {
    const b = document.createElement("button");
    b.className = "order-btn";
    b.textContent = txt;
    b.title = txt;
    if (disabled) b.disabled = true;
    else b.addEventListener("click", fn);
    return b;
  }

  function rowTops() {
    const m = new Map();
    $("set-order").querySelectorAll(".order-row").forEach((el) => {
      m.set(el.dataset.ver, el.getBoundingClientRect().top);
    });
    return m;
  }

  function flipReorder(prev) {
    const rows = $("set-order").querySelectorAll(".order-row");
    rows.forEach((el) => {
      const before = prev.get(el.dataset.ver);
      if (before == null) return;
      const dy = before - el.getBoundingClientRect().top;
      if (!dy) return;
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    });
    requestAnimationFrame(() => {
      rows.forEach((el) => {
        if (!el.style.transform) return;
        el.style.transition = "transform .22s cubic-bezier(.2,.8,.25,1)";
        el.style.transform = "";
      });
    });
  }

  function commitOrder(next) {
    const prev = rowTops();
    setState.output_order = next.slice();
    renderOrder();
    flipReorder(prev);
    // 미리보기는 백엔드가 새 순서를 반영한 뒤 새로고침한다. 예전엔 set_output_order
    // 보다 refreshPreview(=get_preview)가 먼저 실행돼 직전 순서가 보였고, 역본 추가/삭제가
    // 한 박자 늦게(다음 동작 때) 반영되는 것처럼 보였다(특히 삭제 시 KRV가 안 사라짐).
    api().set_output_order(next).then((cleaned) => {
      if (cleaned && cleaned.join(" ") !== next.join(" ")) {
        setState.output_order = cleaned;
        renderOrder();
      }
      refreshPreview();
    });
  }

  function renderOrder() {
    const host = $("set-order");
    host.innerHTML = "";
    const order = setState.output_order;
    if (!order.length) {
      const e = document.createElement("div");
      e.className = "order-empty";
      e.textContent = I18N.t("order.empty");
      host.appendChild(e);
    } else {
      order.forEach((name, i) => {
        const row = document.createElement("div");
        row.className = "order-row";
        row.dataset.ver = name;
        row.innerHTML =
          `<span class="order-idx">${i + 1}</span>` +
          `<span class="order-name">${esc(name)}<span class="order-disp">${esc(dispOf(name))}</span></span>`;
        row.appendChild(orderBtn("↑", i === 0, () => moveOrder(i, -1)));
        row.appendChild(orderBtn("↓", i === order.length - 1, () => moveOrder(i, 1)));
        row.appendChild(orderBtn("✕", false, () => removeOrder(i)));
        host.appendChild(row);
      });
    }
    const avail = (setState.versions || []).filter((v) => !order.includes(v.name));
    if (avail.length) {
      const add = document.createElement("button");
      add.className = "set-add";
      add.textContent = I18N.t("order.addVersion");
      add.addEventListener("click", () => {
        openMenu(
          add,
          versionMenuItems(avail, (v) => ({ label: v.display, value: v.name, on: false })),
          (name) => commitOrder([...setState.output_order, name])
        );
      });
      host.appendChild(add);
    }
  }

  function moveOrder(i, d) {
    const o = setState.output_order.slice();
    const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    commitOrder(o);
  }
  function removeOrder(i) {
    const o = setState.output_order.slice();
    o.splice(i, 1);
    commitOrder(o);
  }

  async function loadSettings() {
    setState = await api().get_settings();
    renderFormat();
    renderOrder();
    refreshPreview();
  }

  // ---- Keyword search ----

  let searchHits = [];   // 화면에 보이는 순서의 결과 — .sr 의 data-i 가 이 배열의 위치
  const SEARCH_CAP = 10000, SEARCH_PAGE = 200;

  // Unified search bar (통합 검색바, Phase 2): one input handles three intents.
  //   1) Strong's code (H7225 / G26) → reverse cross-query over 개역한글S tags
  //   2) a bible reference (창 1:1, 창세기 1장 1절) → jump straight to the viewer
  //   3) anything else → keyword search (the original behavior)
  const STRONG_RE = /^[HGhg]\s*\d+$/;

  // 안내 줄은 검색어를 "…" 로 감싸 보여 준다 — 통째로 따옴표("간과", 정확한 낱말)인
  // 검색어는 겹치지 않게 바깥 따옴표를 한 겹 덜어 낸다.
  function metaKeyword(k) {
    const m = /^["“]([^"“”]*)["”]$/.exec(String(k || ""));
    return m ? m[1] : k;
  }

  async function runSearch(kw) {
    const input = $("search-input");
    if (typeof kw === "string") input.value = kw;
    const q = input.value.trim();
    if (!q) return;
    clearSuggest();

    // 1) Strong's code → original-language reverse search
    if (STRONG_RE.test(q)) {
      const code = q.replace(/\s+/g, "").toUpperCase();
      $("search-meta").textContent = "";
      $("search-results").innerHTML = `<div class="panel-loading">${I18N.t("search.strongSearching", { code: esc(code) })}</div>`;
      renderStrongSearch(await api().search_strong(code));
      return;
    }

    // 2) Bible reference → jump to the viewer (only when it parses)
    const ref = await api().resolve_reference(q);
    if (ref) {
      const vs = ref.verses && ref.verses.length ? ref.verses : null;
      showView("viewer");
      CardManager.goToRef(ref.book_num, ref.chapter, vs);
      const jref = `${ref.short} ${ref.chapter}${vs ? ":" + vs[0] : I18N.t("ref.chapterMark")}`;
      toast(I18N.t("toast.jumpedTo", { ref: jref }));
      return;
    }

    // 3) Keyword search (default). v1.0.5: 띄어쓰기 다중 키워드면 AND/OR 모드 적용.
    $("search-meta").textContent = "";
    $("search-results").innerHTML = `<div class="panel-loading">${I18N.t("search.searching")}</div>`;
    // 걸린 절 전부를 받아 온다 — 정렬·필터는 화면에서(SearchSort). 상위 200개만 받으면
    // "성경순"·"신약만"이 그 200개 안에서만의 결과가 된다.
    renderSearch(await api().search(q, state.searchVersion || undefined, SEARCH_CAP, searchMode()));
  }

  // 검색바의 AND/OR 세그먼트 현재 값 ('and'|'or'). 기본 'and'.
  function searchMode() {
    const on = document.querySelector('#search-mode .opt.on');
    return (on && on.dataset.mode === "or") ? "or" : "and";
  }

  // 검색 히트 1건을 클립보드에 복사하고 활동 로그에 기록(클립보드 모니터와 동일 경로
  // → 로그 행 클릭 시 재복사도 자동 지원). {book, chapter, verse, short} 사용.
  async function copyHit(h) {
    const r = await api().copy_reference(h.book, h.chapter, [h.verse]);
    if (r && r.ok) {
      toast(I18N.t("toast.copiedRef", { ref: `${h.short} ${h.chapter}:${h.verse}` }));
      logReference({ book_num: h.book, chapter: h.chapter, verses: [h.verse],
        short_name: h.short, n_parts: r.n_parts || 1, text: r.text });
    }
    return r;
  }

  // Clicks on keyword + strong-code results — one delegated handler (wired once in
  // wireSearch), so rows added later by 더 보기 work too. data-i indexes searchHits.
  async function onSearchResultsClick(ev) {
    if (ev.target.closest("[data-more]")) { appendSearchPage(); return; }
    const add = ev.target.closest("[data-cart-add]");   // ＋ 는 장바구니 담기 전용
    if (add) {
      ev.stopPropagation();
      const h = searchHits[Number(add.dataset.cartAdd)];
      if (h) addToCart({ book_num: h.book, chapter: h.chapter, verses: [h.verse], short_name: h.short });
      return;
    }
    const el = ev.target.closest(".sr");
    const h = el && searchHits[Number(el.dataset.i)];
    if (!h) return;
    const r = await copyHit(h);
    if (r && r.ok) flashHit(el, 700);
    if (state.searchClickNav) {
      showView("viewer");
      CardManager.goToRef(h.book, h.chapter, [h.verse]);
    }
  }

  function flashHit(el, ms) {
    el.classList.add("copied");
    setTimeout(() => el.classList.remove("copied"), ms);
  }

  function srRow(i, ref, textHtml) {
    return `<div class="sr" data-i="${i}"><span class="sr-ref">${esc(ref)}</span><span class="sr-text">${textHtml}</span><span class="cart-add-btn" data-cart-add="${i}" title="${esc(I18N.t("cart.add"))}">＋</span></div>`;
  }

  // ---- 검색 결과 정렬 · 필터 (docs/SEARCH_SORT_PLAN.md) ----
  // 결과는 정확도순 전부(searchItems)를 들고 있고, 정렬·범위를 바꾸면 searchHits(화면에 보일
  // 순서)만 다시 만든다. 그리기는 SEARCH_PAGE 개씩 — 나머지는 [더 보기].
  let searchRes = null;     // 마지막 키워드 검색 응답
  let searchItems = [];     // SearchSort.analyze(searchRes) — 정확도순
  let searchScope = "all";  // 새 검색마다 전체로
  let searchShown = 0;
  let searchSeq = 0;
  const bookNames = {};     // 역본 → {책 번호: 정식 이름}

  async function loadBookNames(version) {
    if (!version || bookNames[version]) return;
    try {
      const books = await api().get_books(version);
      bookNames[version] = Object.fromEntries((books || []).map((b) => [b.num, b.long]));
    } catch (_) {}
  }

  function bookLabel(book, short) {
    const names = (searchRes && bookNames[searchRes.version]) || {};
    return names[book] || short || String(book);
  }

  function showSearchTools(on) {
    $("search-tools").hidden = !on;
    $("search-dist").hidden = !on;
  }

  function applySearchView() {
    searchHits = SearchSort.sort(SearchSort.filter(searchItems, searchScope), state.searchSort);
    searchShown = 0;
    const host = $("search-results");
    host.innerHTML = "";
    host.scrollTop = 0;
    appendSearchPage();
    updateSearchTools();
  }

  function appendSearchPage() {
    const host = $("search-results");
    const more = host.querySelector(".sr-more");
    if (more) more.remove();
    // 강조 토큰 = 질의어 + 유의어 확장어(highlight_tokens). 구버전 응답 호환으로
    // matched_tokens 로 폴백한다.
    const toks = (searchRes && (searchRes.highlight_tokens || searchRes.matched_tokens)) || [];
    const end = Math.min(searchHits.length, searchShown + SEARCH_PAGE);
    let html = "";
    for (let i = searchShown; i < end; i++) {
      const h = searchHits[i];
      html += srRow(i, `${h.short} ${h.chapter}:${h.verse}`, highlightHtml(esc(h.text), toks));
    }
    searchShown = end;
    const left = searchHits.length - end;
    if (left > 0) {
      html += `<button class="btn sr-more" data-more>${I18N.t("search.more", { n: left.toLocaleString() })}</button>`;
    }
    host.insertAdjacentHTML("beforeend", html);
  }

  function updateSearchTools() {
    const sum = SearchSort.summary(searchItems);
    $("search-sort").textContent = I18N.t("search.sort." + state.searchSort);
    const counts = { all: sum.total, ot: sum.ot, nt: sum.nt };
    $("search-scope").querySelectorAll(".opt").forEach((o) => {
      const n = counts[o.dataset.scope];
      o.querySelector("b").textContent = n.toLocaleString();
      o.classList.toggle("on", o.dataset.scope === searchScope);
      o.classList.toggle("off", !n);
    });
    const books = $("search-books");
    let label = I18N.t("search.booksBtn");
    if (searchScope.startsWith("g:")) label = I18N.t("search.group." + searchScope.slice(2));
    else if (searchScope.startsWith("b:")) {
      const b = Number(searchScope.slice(2));
      label = bookLabel(b, (searchItems.find((it) => it.book === b) || {}).short);
    }
    books.textContent = label;
    books.classList.toggle("sel", /^[gb]:/.test(searchScope));
    renderSearchDist(sum);
  }

  // 분포 막대: 66권 한 칸씩, 높이 = 건수(제곱근 — 적은 책도 보이게). 누르면 그 책만.
  // 가리키면 커지는 돋보기와 책 칩은 wireDistScrub.
  function renderSearchDist(sum) {
    const max = Math.max(1, ...sum.byBook.values());
    const sel = searchScope.startsWith("b:") ? Number(searchScope.slice(2)) : null;
    const shortOf = new Map();
    sum.groups.forEach((g) => g.books.forEach((b) => shortOf.set(b.book, b.short)));
    $("search-dist").innerHTML = SearchSort.CANON.map((b) => {
      const n = sum.byBook.get(b) || 0;
      const cls = [n ? "has" : "", b === sel ? "on" : "", b === 470 ? "nt" : ""].filter(Boolean).join(" ");
      const h = n ? Math.max(14, Math.round(100 * Math.sqrt(n / max))) : 0;
      const tip = n ? I18N.t("search.distTitle", { book: bookLabel(b, shortOf.get(b)), n: n.toLocaleString() }) : "";
      return `<i class="${cls}" data-b="${b}" data-n="${n}" style="--h:${h}%"${tip ? ` aria-label="${esc(tip)}"` : ""}></i>`;
    }).join("") + `<span class="dist-chip"></span>`;
  }

  // 분포 막대 돋보기: 가리킨 칸이 가장 크게, 양옆 두 칸은 그보다 작게 함께 커지고, 나머지
  // 칸이 그만큼 조금씩 좁아져 자리를 내준다 — 칸 폭을 flex-grow 로 나누므로 막대 전체 폭은
  // 그대로라 밖으로 삐져나가지 않고, 겹치지도 않는다. 커지는 움직임은 CSS 전환(빠르게 시작해
  // 부드럽게 멈춤). 칸 위에 책 칩(이름 · 건수)이 따라온다. PC 는 마우스를 올리면, 폰은 누른 채
  // 문지르면(칸이 바뀔 때마다 짧은 진동). 떼면 그 책만(다시 고르면 전체) — 막대에서 멀리
  // 벗어나 떼면 취소.
  function wireDistScrub() {
    const bar = $("search-dist");
    const LENS = [1, 0.45, 0.18];   // 가리킨 칸 · 바로 옆 · 그 옆
    let cells = [], at = -1, down = null;
    const fresh = () => {
      if (!cells.length || !cells[0].isConnected) { cells = [...bar.querySelectorAll("i")]; at = -1; }
    };
    // 칸 가운데 위치를 계산으로 — 커지는 중의 실제 자리를 재면 손가락 밑 칸이 흔들린다.
    // 막대 CSS 와 같은 값: 좌우 여백 2px, 칸 사이 1px, 신약 앞 5px.
    const centers = (grow) => {
      const nt = cells.findIndex((el) => el.classList.contains("nt"));
      const avail = bar.clientWidth - 4 - (cells.length - 1) - (nt > 0 ? 5 : 0);
      const sum = grow.reduce((a, b) => a + b, 0);
      let x = 2;
      return grow.map((g, i) => {
        if (i === nt) x += 5;
        const w = avail * g / sum, c = x + w / 2;
        x += w + 1;
        return c;
      });
    };
    const nearest = (x) => {
      const cs = centers(cells.map(() => 1));
      let best = -1, bd = Infinity;
      cs.forEach((c, i) => { const d = Math.abs(c - x); if (d < bd) { bd = d; best = i; } });
      return best;
    };
    // 커진 뒤 가리킨 칸의 가운데(책 칩 자리)를 돌려준다.
    const magnify = (c) => {
      const base = centers(cells.map(() => 1));
      const w = cells.length > 1 ? base[1] - base[0] - 1 : bar.clientWidth;
      const top = Math.max(0.6, 16 / Math.max(w, 1) - 1);   // 폰은 칸이 좁아 적어도 16px 폭
      const grow = cells.map((_, i) => 1 + top * (LENS[Math.abs(i - c)] || 0));
      cells.forEach((el, i) => {
        const f = LENS[Math.abs(i - c)] || 0;
        el.classList.toggle("zoom", i === c);
        el.style.flexGrow = f ? grow[i].toFixed(3) : "";
        el.style.transform = f ? `scaleY(${(1 + 0.45 * f).toFixed(3)})` : "";
      });
      return centers(grow)[c];
    };
    const placeChip = (i, x0) => {
      const el = cells[i], chip = bar.querySelector(".dist-chip");
      if (!chip) return;
      const n = Number(el.dataset.n) || 0;
      chip.textContent = `${bookLabel(Number(el.dataset.b))} · ${n.toLocaleString()}`;
      chip.classList.toggle("zero", !n);
      const half = chip.offsetWidth / 2;
      const x = Math.min(Math.max(x0, half), bar.clientWidth - half) - half;
      if (!chip.classList.contains("on")) {   // 처음 나타날 땐 미끄러져 오지 않고 그 자리에
        chip.style.transition = "none";
        chip.style.transform = `translateX(${x}px)`;
        void chip.offsetWidth;
        chip.style.transition = "";
        chip.classList.add("on");
      } else {
        chip.style.transform = `translateX(${x}px)`;
      }
    };
    const point = (i) => {
      if (i < 0 || i === at) return;
      at = i;
      placeChip(i, magnify(i));
      if (down && down.touch && IS_ANDROID) api().haptic();
    };
    const reset = () => {
      at = -1;
      cells.forEach((el) => { el.style.flexGrow = ""; el.style.transform = ""; el.classList.remove("zoom"); });
      const chip = bar.querySelector(".dist-chip");
      if (chip) chip.classList.remove("on");
    };
    const xOf = (e) => e.clientX - bar.getBoundingClientRect().left;

    bar.addEventListener("pointerdown", (e) => {
      fresh();
      at = -1;
      down = { touch: e.pointerType !== "mouse" };
      bar.setPointerCapture(e.pointerId);
      point(nearest(xOf(e)));
    });
    bar.addEventListener("pointermove", (e) => {
      if (!down && e.pointerType !== "mouse") return;
      fresh();
      point(nearest(xOf(e)));
    });
    bar.addEventListener("pointerup", (e) => {
      if (!down) return;
      const touch = down.touch;
      down = null;
      const k = at >= 0 && cells[at];
      const r = bar.getBoundingClientRect();
      const near = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 60 && e.clientY <= r.bottom + 60;
      if (touch) reset();
      if (near && k && Number(k.dataset.n)) {
        const scope = "b:" + k.dataset.b;
        setSearchScope(searchScope === scope ? "all" : scope);   // 막대를 다시 그린다 → 다음 움직임에 다시 잼
      }
    });
    bar.addEventListener("pointercancel", () => { down = null; reset(); });
    bar.addEventListener("pointerleave", () => { if (!down) reset(); });
  }

  function setSearchScope(scope) {
    searchScope = scope;
    applySearchView();
  }

  function wireSearchTools() {
    const sort = $("search-sort");
    sort.addEventListener("click", () => {
      openMenu(sort, SearchSort.SORTS.map((k) => ({
        label: I18N.t("search.sort." + k), value: k, on: k === state.searchSort,
      })), (k) => {
        state.searchSort = k;
        api().set_app_setting("search_sort", k);
        applySearchView();
      });
    });
    // 공용 .seg 핸들러가 먼저 .on 을 옮기지만, 건수 0 인 쪽을 눌렀을 때를 위해
    // updateSearchTools 가 실제 범위로 다시 맞춘다.
    $("search-scope").addEventListener("click", (e) => {
      const o = e.target.closest(".opt");
      if (!o) return;
      if (o.classList.contains("off")) updateSearchTools();
      else setSearchScope(o.dataset.scope);
    });
    const books = $("search-books");
    books.addEventListener("click", () => {
      const sum = SearchSort.summary(searchItems);
      const items = [{ label: `${I18N.t("search.scopeAll")} · ${sum.total.toLocaleString()}`, value: "all", on: searchScope === "all" }];
      sum.groups.forEach((g) => {
        items.push({ label: `${I18N.t("search.group." + g.key)} · ${g.count.toLocaleString()}`,
                     value: "g:" + g.key, on: searchScope === "g:" + g.key, cls: "grp" });
        g.books.forEach((b) => items.push({
          label: `${bookLabel(b.book, b.short)} · ${b.count.toLocaleString()}`,
          value: "b:" + b.book, on: searchScope === "b:" + b.book, cls: "sub",
        }));
      });
      openMenu(books, items, setSearchScope);
    });
    wireDistScrub();
  }

  async function renderSearch(res) {
    const host = $("search-results");
    const seq = ++searchSeq;
    searchRes = res;
    searchItems = SearchSort.analyze(res);
    searchScope = "all";
    if (!searchItems.length) {
      searchHits = [];
      showSearchTools(false);
      $("search-meta").textContent = I18N.t("search.noResultMeta", { keyword: metaKeyword(res.keyword) });
      host.innerHTML = `<div class="panel-loading">${I18N.t("search.noResults")}</div>`;
      return;
    }
    await loadBookNames(res.version);
    if (seq !== searchSeq) return;   // 그사이 다른 검색이 시작됨
    // 띄어쓰기 다중 키워드일 때만 AND/OR 모드 표기(단일어는 모드 무관 폴백).
    const multi = res.keyword.trim().includes(" ");
    const modeTag = multi && res.mode ? ` · ${res.mode.toUpperCase()}` : "";
    // v1.1.11 유의어 확장이 실제로 일어났으면 메타 줄에 이유를 밝힌다 — '이집트'로
    // 검색해 '애굽' 절이 나오는 것은 알려주지 않으면 오작동처럼 보인다.
    const exp = res.expanded || {};
    const expKeys = Object.keys(exp);
    const expTag = expKeys.length
      ? " · " + I18N.t("search.synExpanded", {
          pairs: expKeys.map((k) => `${k}→${exp[k].join("/")}`).join(", "),
        })
      : "";
    const total = searchItems.length.toLocaleString();
    const capped = searchItems.length >= SEARCH_CAP ? I18N.t("search.capped", { n: total }) : "";
    $("search-meta").textContent =
      I18N.t("search.resultMeta", { keyword: metaKeyword(res.keyword), count: total, display: res.display, mode: modeTag }) +
      (state.searchClickNav ? I18N.t("search.actionCopyNav") : I18N.t("search.actionCopy")) + expTag + capped;
    showSearchTools(true);
    applySearchView();
    // 옵션(⚙, 기본 꺼짐): 정확도 1위 자동 복사 + 활동 로그 기록. 정렬을 무엇으로 골랐든
    // 1위는 엔진 순서의 첫 번째(searchItems[0]). 로그 행 클릭 시 재복사는 기존 동작이 처리.
    if (state.autoCopyTop) {
      const top = searchItems[0];
      copyHit(top);
      const i = searchHits.indexOf(top);
      const el = i >= 0 && host.querySelector(`.sr[data-i="${i}"]`);
      if (el) flashHit(el, 900);
    }
  }

  // 검색 결과 하이라이트. 이미 esc()된 본문에서 매칭 토큰을 <span class="search-highlight">
  // 로 래핑한다. 토큰은 백엔드 matched_tokens(korean.tokenize — 조사 제거된 어근)이며,
  // 부분일치로 적용되어 '창조'가 '창조하시니라' 안에서도 강조된다. 대소문자 무시.
  // esc 이후에 동작하므로 안전(한국어/일반 단어엔 HTML 특수문자 없음).
  function reEscapeRx(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function highlightHtml(escapedText, tokens) {
    if (!escapedText || !tokens || !tokens.length) return escapedText;
    const parts = tokens.filter(Boolean).map(reEscapeRx);
    if (!parts.length) return escapedText;
    // 긴 토큰 우선(겹칠 때 더 긴 매칭) — 정규식 교대는 좌측 우선이므로 길이 내림차순.
    parts.sort((a, b) => b.length - a.length);
    const re = new RegExp("(" + parts.join("|") + ")", "gi");
    return escapedText.replace(re, '<span class="search-highlight">$1</span>');
  }

  // Reverse Strong's search results (구절 목록 — 개역한글S 기준).
  function renderStrongSearch(res) {
    const host = $("search-results");
    const hits = (res && res.hits) || [];
    searchSeq++;
    searchRes = null;
    searchItems = [];
    showSearchTools(false);   // 원어 역검색은 정렬·필터 없이 그대로
    searchHits = hits.map((h) => ({
      book: h.book_num, chapter: h.chapter, verse: h.verse,
      short: (h.ref || "").split(" ")[0],
    }));
    if (!hits.length) {
      $("search-meta").textContent = I18N.t("search.strongNoResultMeta", { code: res ? res.code : "" });
      host.innerHTML = `<div class="panel-loading">${I18N.t("search.strongNoResults")}</div>`;
      return;
    }
    $("search-meta").textContent =
      I18N.t("search.strongResultMeta", { code: res.code, count: res.count }) +
      (state.searchClickNav ? I18N.t("search.strongNavSuffix") : "");
    host.innerHTML = hits.map((h, i) => srRow(i, h.ref, esc(h.text))).join("");
  }

  // ---- search-bar autocomplete (book names + intent hints) ----
  function clearSuggest() { const h = $("search-suggest"); if (h) h.innerHTML = ""; }

  function renderSuggest(q) {
    const host = $("search-suggest");
    if (!host) return;
    const s = (q || "").trim();
    if (!s) { host.innerHTML = ""; return; }
    if (STRONG_RE.test(s)) {
      host.innerHTML = `<span class="sug-hint">${I18N.t("search.strongSuggest", { code: esc(s.replace(/\s+/g, "").toUpperCase()) })}</span>`;
      return;
    }
    // leading book token, only while the user hasn't started a chapter yet
    const m = s.match(/^([가-힣A-Za-z]{1,6})$/);
    if (!m) { host.innerHTML = ""; return; }
    const tok = m[1];
    const matches = (state.primaryBooks || [])
      .filter((b) => (b.short && b.short.startsWith(tok)) || (b.long && b.long.startsWith(tok)))
      .slice(0, 8);
    if (!matches.length) { host.innerHTML = ""; return; }
    host.innerHTML = matches
      .map((b) => `<span class="sug" data-b="${esc(b.long)}">${esc(b.long)}</span>`).join("");
    host.querySelectorAll(".sug").forEach((el) => {
      el.addEventListener("mousedown", (e) => {   // mousedown beats input blur
        e.preventDefault();
        const inp = $("search-input");
        inp.value = el.dataset.b + " ";
        inp.focus();
        clearSuggest();
      });
    });
  }

  function updateSearchVerLabel() {
    const sv = $("search-ver");
    if (sv) sv.textContent = state.searchVersion || CardManager.primaryVersion() || "—";
  }

  function wireSearch() {
    const go = $("search-go"), input = $("search-input");
    $("search-results").addEventListener("click", onSearchResultsClick);
    wireSearchTools();
    if (go) go.addEventListener("click", () => runSearch());
    if (input) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") runSearch();
        else if (e.key === "Escape") clearSuggest();
      });
      input.addEventListener("input", () => renderSuggest(input.value));
      input.addEventListener("blur", () => setTimeout(clearSuggest, 150));
    }
    // v1.0.5: AND/OR 모드 토글 시(시각 전환은 공용 .seg 핸들러가 처리) 현재 검색어가
    // 있으면 즉시 재검색.
    const sm = $("search-mode");
    if (sm) {
      sm.addEventListener("click", (e) => {
        if (e.target.closest(".opt") && $("search-input").value.trim()) runSearch();
      });
    }
    const sv = $("search-ver");
    if (sv) {
      sv.addEventListener("click", () => {
        openMenu(
          sv,
          versionMenuItems(state.versions, (v) => ({
            label: v.display, value: v.name, on: v.name === state.searchVersion,
          })),
          (name) => {
            state.searchVersion = name;
            updateSearchVerLabel();
            if ($("search-input").value.trim()) runSearch();
          }
        );
      });
    }
    updateSearchVerLabel();
  }

  // ---- View switching (viewer / settings / search) ----

  async function showView(name) {
    $("viewer-view").hidden = name !== "viewer";
    $("settings-view").hidden = name !== "settings";
    $("search-view").hidden = name !== "search";
    $("viewer-controls").hidden = name !== "viewer";
    [["nav-viewer", "viewer"], ["nav-settings", "settings"], ["nav-search", "search"]]
      .forEach(([id, v]) => { const el = $(id); if (el) el.classList.toggle("on", name === v); });

    if (name === "settings") {
      if (!settingsLoaded) { settingsLoaded = true; await loadSettings(); }
      else refreshPreview();
    } else if (name === "search") {
      const input = $("search-input");
      if (input) input.focus();
    }
  }

  function wireTabs() {
    if ($("nav-viewer")) $("nav-viewer").addEventListener("click", () => showView("viewer"));
    if ($("nav-settings")) $("nav-settings").addEventListener("click", () => showView("settings"));
    if ($("nav-search")) $("nav-search").addEventListener("click", () => showView("search"));
    wireSearch();
  }

  // ---- Global workspace controls (card add/type, lang, font) ----

  function wireGlobalControls() {
    // ＋ 역본 추가·관리 button
    const verAdd = $("ver-add");
    if (verAdd) {
      verAdd.addEventListener("click", () => {
        const avail = state.versions.filter((v) => !state.viewer.includes(v.name));
        if (!avail.length) { toast(I18N.t("toast.allVersionsSelected")); return; }
        openMenu(
          verAdd,
          versionMenuItems(avail, (v) => ({ label: v.display, value: v.name })),
          async (name) => { await updateViewerVersions([...state.viewer, name]); }
        );
      });
    }

    // Version chips: drag-reorder with live gap.
    wireChipDrag();

    // ＋ 본문 / ＋ 원어 / ＋ 사전 — new cards appear at the workspace center, on top.
    [["add-bible", "bible"], ["add-inter", "interlinear"], ["add-lex", "lexicon"], ["add-study", "study"], ["add-memo", "memo"]].forEach(([id, type]) => {
      const btn = $(id);
      if (btn) btn.addEventListener("click", () => CardManager.addCard(type));
    });
    // 메모는 데스크톱에만(파일을 쓰는 백엔드가 있는 곳).
    if ($("add-memo")) $("add-memo").hidden = !Memo.available();

    // v1.1.5: 사전 언어 toolbar 토글 제거 — 사전 언어는 프로그램 언어 추종 + 사전 카드
    // 헤더 pill / 사전 창 드롭다운에서 표면별 전환(CardManager 가 처리).

    // Font size A− / A+ (persisted as viewer_font_size).
    const changeFont = (d) => {
      const n = nextFontSize(state.fontSize, d);
      if (n === state.fontSize) return;
      state.fontSize = n;
      // BUG-01: pin each bible card's reading position across the reflow so the
      // body + linked 원어 카드 don't drift apart when the size changes.
      const anchors = CardManager.snapshotAnchors();
      applyFontScale();
      CardManager.realignAnchors(anchors);
      api().set_font_size(n);
    };
    if ($("font-dec")) $("font-dec").addEventListener("click", () => changeFont(-1));
    if ($("font-inc")) $("font-inc").addEventListener("click", () => changeFont(1));
    // 전체화면 프레젠테이션에서 키보드로 글자 크기 조절(+/−). 컨트롤바가 숨겨지므로.
    document.addEventListener("keydown", (e) => {
      if (!document.fullscreenElement) return;
      if (e.target.closest("input, textarea, [contenteditable]")) return;  // F2 입력 중 제외
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); changeFont(1); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); changeFont(-1); }
    });

    // DB rescan (settings tab). Refreshes available versions everywhere.
    if ($("db-refresh")) $("db-refresh").addEventListener("click", refreshDbs);
    if ($("db-add")) $("db-add").addEventListener("click", addBibles);
    if ($("db-folder")) $("db-folder").addEventListener("click", async () => {
      const r = await api().open_bible_folder();
      if (!r || !r.ok) toast(I18N.t("toast.folderOpenFail"));
    });

    // Keyboard: ←/→ steps the ACTIVE bible card (the focused/neon-stroked one;
    // falls back to the primary card) when the viewer is active.
    document.addEventListener("keydown", (e) => {
      if (e.target.closest("input, textarea")) return;
      if ($("viewer-view").hidden) return;
      if (!state.isPremium) return;  // free tier: chapter shortcut locked (Phase 1)
      if (!CardManager.primaryBible() && !CardManager.activeStudyCard()) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); CardManager.chapStepActive(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); CardManager.chapStepActive(1); }
    });

    // Keyboard: ↑/↓ (두세 줄) · PageUp/PageDown (한 화면) — 선택된 카드의 본문을 부드럽게 스크롤.
    // 본문을 직접 누르지 않아도(머리말을 눌렀어도) 그 카드가 움직인다. 입력 칸 · 메뉴 · 대화창은 그대로.
    const SCROLL_KEYS = { ArrowUp: ["line", -1], ArrowDown: ["line", 1], PageUp: ["page", -1], PageDown: ["page", 1] };
    document.addEventListener("keydown", (e) => {
      const k = SCROLL_KEYS[e.key];
      if (!k || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if ($("viewer-view").hidden) return;
      if (document.querySelector(".menu, .modal-overlay:not([hidden]), .tour-back")) return;
      if (CardManager.scrollActive(k[0], k[1])) e.preventDefault();
    });
  }

  function applyVersions(versions) {
    state.versions = versions;
    state.versionsNames = versions.map((v) => v.name);
    if (setState) { setState.versions = versions; renderOrder(); }
  }

  async function refreshDbs() {
    const res = await api().refresh_databases();
    applyVersions(res.versions);
    toast(res.added && res.added.length ? I18N.t("toast.versionsAdded", { n: res.added.length }) : I18N.t("toast.noNewVersions"));
  }

  // [성경 파일 추가…] (v1.2.1): 파일 선택 → 데이터 폴더 bible_versions 로 복사 → 바로 로드.
  // 폴더를 직접 만들고 이름을 맞추던 절차(맥 테스터 피드백)를 대신한다.
  async function addBibles() {
    const res = await api().add_bible_files();
    if (!res || !res.ok) {
      if (!res || res.error !== "cancelled") toast(I18N.t("toast.bibleAddFail"));
      return;
    }
    applyVersions(res.versions);
    const msgs = (res.errors || []).map((e) => I18N.t("bibleAdd.err." + e.code, { file: e.file }));
    if (res.added.length) {
      msgs.unshift(I18N.t("toast.biblesAdded", { names: res.added.map((a) => a.display || a.name).join(", ") }));
    }
    if (!msgs.length) msgs.push(I18N.t("toast.noNewVersions"));
    msgs.slice(0, 4).forEach((m) => toast(m));
  }

  // 라이브 UI 언어 전환 시 지속 렌더 영역을 현재 언어로 다시 그린다. 전부 메모리/DOM
  // 기반(브릿지 호출 없음)이라 빠른 토글에도 안전. (검색 결과 메타는 다음 검색 때 갱신.)
  function relabelDynamic() {
    try { setStatus(state.monitoring); } catch (_) {}
    try { renderLog(); } catch (_) {}
    try { renderCart(); } catch (_) {}
    // 노트 레일이 열려 있으면 재렌더(닫혀 있으면 불필요한 fetch 회피).
    try { const nd = $("notes-drawer"); if (drawerOpen(nd)) renderNotes(); } catch (_) {}
    if (settingsLoaded && setState) {
      try { renderFormat(); } catch (_) {}
      try { renderOrder(); } catch (_) {}
    }
  }

  // i18n 라이브 전환 단일 진입점. I18N.setLang 이 data-i18n* 정적 표면을 전역 재스윕한
  // 뒤 "i18n:changed" 를 쏘면, JS-렌더 표면(카드 헤더 라벨·툴팁 + 로그/장바구니/출력
  // 설정 등 동적 뷰)을 여기서 한 번에 다시 그린다. 뷰별로 콜백을 따로 등록하던 방식은
  // 새 뷰 추가 때마다 훅 누락이 잦아 번역이 새던 문제가 있어, 진입점을 하나로 합쳤다.
  // 새 지속 뷰를 추가하면 이 함수에 한 줄만 더하면 된다.
  function retranslateViewport() {
    try { CardManager.relabel(); } catch (_) {}
    relabelDynamic();
  }
  window.addEventListener("i18n:changed", retranslateViewport);

  // Shared namespace (classic scripts, file:// safe). The three app scripts
  // share global scope; BC surfaces the principal handles for debugging.
  // runSearch · showView: 폰의 말로 구절 찾기(android voice.js)가 검색창과 같은 길로 보낸다.
  window.BC = Object.assign(window.BC || {}, { state, api, CardManager, boot, runSearch, showView });

  if (hasBridge()) {
    boot();
  } else {
    window.addEventListener("pywebviewready", boot);
  }
