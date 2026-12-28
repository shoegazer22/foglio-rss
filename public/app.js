/* ==========================================================================
   Foglio — Low-Noise Personal RSS PWA
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    read: "foglio_read_ids",
    saved: "foglio_saved_ids",
    theme: "foglio_theme",
    fontSize: "foglio_font_size",
  };

  const THEME_META = {
    light: { color: "#FAF8F4", appleStatus: "default" },
    sepia: { color: "#F4ECD8", appleStatus: "default" },
    dark: { color: "#000000", appleStatus: "black-translucent" },
  };

  const TODAY_MAX_NEWS = 8;
  const TODAY_MAX_SLOW = 5;

  const VIEW_META = {
    today: {
      title: "Oggi",
      subtitle: "Edizione finita · 30–45 minuti",
    },
    saved: {
      title: "Salvati per dopo",
      subtitle: "La tua coda personale di lettura",
    },
    "saggi-e-idee": {
      title: "Saggi & Idee",
      subtitle: "Lettura lenta, priorità alta",
    },
    "economia-e-news": {
      title: "Economia & News",
      subtitle: "Analisi e approfondimenti selezionati",
    },
    "oggi-news": {
      title: "Oggi - News",
      subtitle: "Sezioni de Il Post, deduplicate",
    },
    podcast: {
      title: "Podcast",
      subtitle: "Scaffale opzionale · Audio",
    },
    video: {
      title: "Video",
      subtitle: "Scaffale opzionale · YouTube",
    },
  };

  const state = {
    data: null,
    itemsById: new Map(),
    readIds: loadIdSet(STORAGE_KEYS.read),
    savedIds: loadIdSet(STORAGE_KEYS.saved),
    activeView: "today",
    selectedId: null,
    showRead: false,
    focusMode: false,
    theme: loadPreference(STORAGE_KEYS.theme, ["light", "sepia", "dark"], "light"),
    fontSize: loadPreference(STORAGE_KEYS.fontSize, ["sm", "md", "lg", "xl"], "md"),
  };

  const el = {
    app: document.getElementById("app"),
    backdrop: document.getElementById("drawer-backdrop"),
    sidebarNav: document.getElementById("sidebar-nav"),
    mastheadDate: document.getElementById("masthead-date"),
    editionUpdated: document.getElementById("edition-updated"),
    listTitle: document.getElementById("list-title"),
    listSubtitle: document.getElementById("list-subtitle"),
    articleList: document.getElementById("article-list"),
    btnOpenSidebar: document.getElementById("btn-open-sidebar"),
    btnCloseSidebar: document.getElementById("btn-close-sidebar"),
    btnToggleReadFilter: document.getElementById("btn-toggle-read-filter"),
    btnMarkSectionRead: document.getElementById("btn-mark-section-read"),
    btnBackToList: document.getElementById("btn-back-to-list"),
    btnToggleFocus: document.getElementById("btn-toggle-focus"),
    btnToggleFocusLabel: document.getElementById("btn-toggle-focus-label"),
    iconFocusExpand: document.getElementById("icon-focus-expand"),
    iconFocusCollapse: document.getElementById("icon-focus-collapse"),
    readerActions: document.getElementById("reader-actions"),
    readerContent: document.getElementById("reader-content"),
    btnToggleRead: document.getElementById("btn-toggle-read"),
    btnToggleReadLabel: document.getElementById("btn-toggle-read-label"),
    btnToggleSave: document.getElementById("btn-toggle-save"),
    btnToggleSaveLabel: document.getElementById("btn-toggle-save-label"),
    btnOpenOriginal: document.getElementById("btn-open-original"),
    metaThemeColor: document.getElementById("meta-theme-color"),
    metaAppleStatus: document.getElementById("meta-apple-status"),
  };

  /* ------------------------------------------------------------------------
     Persistence helpers
     ------------------------------------------------------------------------ */

  function loadIdSet(key) {
    try {
      const raw = localStorage.getItem(key);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }

  function saveIdSet(key, set) {
    try {
      localStorage.setItem(key, JSON.stringify([...set]));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  function loadPreference(key, allowed, fallback) {
    try {
      const val = localStorage.getItem(key);
      return allowed.includes(val) ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function savePreference(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch {
      // Ignore storage errors
    }
  }

  /* ------------------------------------------------------------------------
     Theme & Font Size
     ------------------------------------------------------------------------ */

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    savePreference(STORAGE_KEYS.theme, theme);

    const meta = THEME_META[theme] || THEME_META.light;
    if (el.metaThemeColor) el.metaThemeColor.setAttribute("content", meta.color);
    if (el.metaAppleStatus) el.metaAppleStatus.setAttribute("content", meta.appleStatus);

    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setTheme === theme);
    });
  }

  function applyFontSize(size) {
    state.fontSize = size;
    document.documentElement.setAttribute("data-font-size", size);
    savePreference(STORAGE_KEYS.fontSize, size);

    document.querySelectorAll("[data-set-size]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setSize === size);
    });
  }

  /* ------------------------------------------------------------------------
     Date & Formatting helpers
     ------------------------------------------------------------------------ */

  function formatEditionDate(date = new Date()) {
    try {
      const formatted = new Intl.DateTimeFormat("it-IT", {
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(date);
      return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    } catch {
      return "Edizione quotidiana";
    }
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";

    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    if (sameDay) {
      return new Intl.DateTimeFormat("it-IT", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    }

    return new Intl.DateTimeFormat("it-IT", {
      day: "numeric",
      month: "short",
    }).format(d);
  }

  function formatFullDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("it-IT", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  }

  function formatDuration(raw) {
    if (!raw) return "";
    const str = String(raw).trim();
    if (/^\d+$/.test(str)) {
      const total = parseInt(str, 10);
      const hrs = Math.floor(total / 3600);
      const mins = Math.floor((total % 3600) / 60);
      const secs = total % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
    }
    return str;
  }

  function estimateReadingMinutes(item) {
    if (typeof item.readingTimeMinutes === "number" && item.readingTimeMinutes > 0) {
      return item.readingTimeMinutes;
    }
    const raw = item.contentHtml || item.excerpt || "";
    const plain = raw.replace(/<[^>]+>/g, " ").trim();
    if (!plain) return null;
    const words = plain.split(/\s+/).filter(Boolean).length;
    if (words === 0) return null;
    return Math.max(1, Math.ceil(words / 200));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ------------------------------------------------------------------------
     Finite "Oggi" Edition Builder
     ------------------------------------------------------------------------ */

  function pickDiverseSlowReads(allItems, maxCount) {
    const essays = allItems.filter((it) => it.categoryId === "saggi-e-idee");
    const econ = allItems.filter((it) => it.categoryId === "economia-e-news");

    const picked = [];
    const usedIds = new Set();
    const usedSources = new Set();

    function takeFrom(pool, limit, preferUniqueSource) {
      let count = 0;
      for (const item of pool) {
        if (picked.length >= maxCount || count >= limit) break;
        if (usedIds.has(item.id)) continue;
        if (preferUniqueSource && usedSources.has(item.source)) continue;
        picked.push(item);
        usedIds.add(item.id);
        usedSources.add(item.source);
        count += 1;
      }
    }

    // Prioritize 3 essays + 2 economics from distinct sources first
    takeFrom(essays, 3, true);
    takeFrom(econ, 2, true);
    // Fill any remaining slots if needed
    takeFrom(essays, maxCount, false);
    takeFrom(econ, maxCount, false);

    return picked.sort((a, b) => (b.published || "").localeCompare(a.published || ""));
  }

  function buildTodayEdition(allItems) {
    const news = allItems
      .filter((it) => it.categoryId === "oggi-news")
      .slice(0, TODAY_MAX_NEWS);
    const slowReads = pickDiverseSlowReads(allItems, TODAY_MAX_SLOW);
    return { news, slowReads };
  }

  function getViewSections() {
    if (!state.data) return [];
    const allItems = state.data.items || [];

    if (state.activeView === "today") {
      const { news, slowReads } = buildTodayEdition(allItems);
      const filterItem = (it) =>
        state.showRead || !state.readIds.has(it.id) || it.id === state.selectedId;

      const visibleNews = news.filter(filterItem);
      const visibleSlow = slowReads.filter(filterItem);

      const sections = [];
      if (visibleNews.length > 0) {
        sections.push({
          title: "Notizie di oggi",
          hint: "Il Post · max 8",
          items: visibleNews,
        });
      }
      if (visibleSlow.length > 0) {
        sections.push({
          title: "Letture selezionate",
          hint: "Saggi & Economia · max 5",
          items: visibleSlow,
        });
      }
      return sections;
    }

    let items;
    if (state.activeView === "saved") {
      items = allItems.filter((it) => state.savedIds.has(it.id));
    } else {
      items = allItems.filter((it) => it.categoryId === state.activeView);
      if (!state.showRead) {
        items = items.filter((it) => !state.readIds.has(it.id) || it.id === state.selectedId);
      }
    }

    return items.length > 0 ? [{ title: null, hint: null, items }] : [];
  }

  function getFlatVisibleItems() {
    return getViewSections().flatMap((s) => s.items);
  }

  function getAllItemsForCurrentView() {
    if (!state.data) return [];
    const allItems = state.data.items || [];
    if (state.activeView === "today") {
      const { news, slowReads } = buildTodayEdition(allItems);
      return [...news, ...slowReads];
    }
    if (state.activeView === "saved") {
      return allItems.filter((it) => state.savedIds.has(it.id));
    }
    return allItems.filter((it) => it.categoryId === state.activeView);
  }

  function isTodayAllFinished() {
    if (!state.data) return false;
    const { news, slowReads } = buildTodayEdition(state.data.items || []);
    const allToday = [...news, ...slowReads];
    return allToday.length > 0 && allToday.every((it) => state.readIds.has(it.id));
  }

  /* ------------------------------------------------------------------------
     Responsive Navigation helpers
     ------------------------------------------------------------------------ */

  function isMobileViewport() {
    return window.matchMedia("(max-width: 767px)").matches;
  }

  function setMobileView(view) {
    el.app.setAttribute("data-mobile-view", view);
  }

  function closeDrawer() {
    el.app.classList.remove("drawer-open");
  }

  function openNavigation() {
    if (isMobileViewport()) {
      setMobileView("nav");
    } else {
      el.app.classList.add("drawer-open");
    }
  }

  /* ------------------------------------------------------------------------
     Rendering: Sidebar, List, Reader
     ------------------------------------------------------------------------ */

  function renderSidebarState() {
    el.sidebarNav.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === state.activeView);
    });
  }

  function renderListHeader() {
    const meta = VIEW_META[state.activeView] || { title: state.activeView, subtitle: "" };
    el.listTitle.textContent = meta.title;
    el.listSubtitle.textContent = meta.subtitle;

    const isSavedView = state.activeView === "saved";
    el.btnToggleReadFilter.hidden = isSavedView;
    el.btnToggleReadFilter.classList.toggle("is-on", state.showRead);
    el.btnToggleReadFilter.textContent = state.showRead ? "Solo da leggere" : "Mostra già letti";

    const viewItems = getAllItemsForCurrentView();
    const hasUnread = viewItems.some((it) => !state.readIds.has(it.id));
    el.btnMarkSectionRead.hidden = isSavedView || !hasUnread;
  }

  function renderArticleRow(item) {
    const isRead = state.readIds.has(item.id);
    const isSaved = state.savedIds.has(item.id);
    const isSelected = state.selectedId === item.id;

    const row = document.createElement("div");
    row.className = "article-row";
    row.setAttribute("role", "listitem");
    row.setAttribute("tabindex", "0");
    row.dataset.id = item.id;
    if (isRead) row.classList.add("is-read");
    if (isSelected) row.classList.add("selected");

    const estMin = estimateReadingMinutes(item);
    const timeBadge = item.duration
      ? formatDuration(item.duration)
      : estMin
      ? `~${estMin} min`
      : "";
    const dateText = formatShortDate(item.published);

    row.innerHTML = `
      <div class="row-meta">
        <span class="row-source-group">
          <span class="row-source">${escapeHtml(item.source)}</span>
          ${timeBadge ? `<span class="row-reading-time">· ${escapeHtml(timeBadge)}</span>` : ""}
        </span>
        <span class="row-meta-right">
          ${dateText ? `<span class="row-date">${escapeHtml(dateText)}</span>` : ""}
          <span class="row-quick-actions">
            <button
              type="button"
              class="row-quick-btn ${isRead ? "is-active" : ""}"
              data-quick="read"
              title="${isRead ? "Segna come da leggere" : "Segna come letto"}"
              aria-label="${isRead ? "Segna come da leggere" : "Segna come letto"}"
              aria-pressed="${isRead ? "true" : "false"}"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <button
              type="button"
              class="row-quick-btn ${isSaved ? "is-active" : ""}"
              data-quick="save"
              title="${isSaved ? "Rimuovi dai salvati" : "Salva per dopo"}"
              aria-label="${isSaved ? "Rimuovi dai salvati" : "Salva per dopo"}"
              aria-pressed="${isSaved ? "true" : "false"}"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${isSaved ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            </button>
          </span>
        </span>
      </div>
      <h2 class="row-title">${escapeHtml(item.title)}</h2>
      ${item.excerpt ? `<p class="row-excerpt">${escapeHtml(item.excerpt)}</p>` : ""}
    `;

    row.addEventListener("click", (evt) => {
      const quickBtn = evt.target.closest("[data-quick]");
      if (quickBtn) {
        evt.stopPropagation();
        if (quickBtn.dataset.quick === "read") {
          toggleReadFromList(item.id);
        } else if (quickBtn.dataset.quick === "save") {
          toggleSave(item.id);
        }
        return;
      }
      selectArticle(item.id);
    });

    row.addEventListener("keydown", (evt) => {
      if (evt.target !== row) return;
      if (evt.key === "Enter" || evt.key === " ") {
        evt.preventDefault();
        selectArticle(item.id);
      }
    });

    return row;
  }

  function renderFinishedTodayBlock(compact = false) {
    const wrap = document.createElement("div");
    wrap.className = compact ? "calm-state calm-state-compact" : "calm-state";
    wrap.innerHTML = `
      <div class="calm-ornament" aria-hidden="true"></div>
      <h2 class="calm-title">Hai finito per oggi.</h2>
      <p class="calm-copy">
        Hai completato l’edizione quotidiana. Puoi chiudere l’app con calma, oppure dare un’occhiata ai tuoi articoli salvati o allo scaffale opzionale.
      </p>
      <div class="calm-actions">
        <button type="button" class="secondary-btn" data-action="show-read">Mostra letti oggi</button>
        <button type="button" class="secondary-btn" data-action="go-saved">Salvati per dopo</button>
      </div>
    `;
    wrap.querySelector('[data-action="show-read"]').addEventListener("click", () => {
      state.showRead = true;
      renderAll();
    });
    wrap.querySelector('[data-action="go-saved"]').addEventListener("click", () => {
      switchView("saved");
    });
    return wrap;
  }

  function renderList() {
    renderListHeader();
    el.articleList.innerHTML = "";

    const sections = getViewSections();
    if (sections.length === 0) {
      if (state.activeView === "today" && isTodayAllFinished() && !state.showRead) {
        if (isMobileViewport()) {
          el.articleList.appendChild(renderFinishedTodayBlock(true));
        } else {
          const note = document.createElement("div");
          note.className = "calm-state calm-state-compact";
          note.innerHTML = `
            <p class="calm-copy">Nessun articolo da leggere in questa edizione.</p>
          `;
          el.articleList.appendChild(note);
        }
        return;
      }

      const empty = document.createElement("div");
      empty.className = "calm-state calm-state-compact";
      if (state.activeView === "saved") {
        empty.innerHTML = `
          <div class="calm-ornament" aria-hidden="true"></div>
          <h2 class="calm-title">Nessun articolo salvato</h2>
          <p class="calm-copy">Usa il pulsante <strong>Salva</strong> durante la lettura per mettere da parte i saggi più lunghi.</p>
        `;
      } else {
        empty.innerHTML = `
          <div class="calm-ornament" aria-hidden="true"></div>
          <h2 class="calm-title">Tutto letto in questa sezione</h2>
          <p class="calm-copy">Non ci sono altri articoli non letti qui.</p>
          <div class="calm-actions">
            <button type="button" class="secondary-btn" data-action="show-read">Mostra già letti</button>
          </div>
        `;
        const showBtn = empty.querySelector('[data-action="show-read"]');
        if (showBtn) {
          showBtn.addEventListener("click", () => {
            state.showRead = true;
            renderAll();
          });
        }
      }
      el.articleList.appendChild(empty);
      return;
    }

    for (const section of sections) {
      if (section.title) {
        const divider = document.createElement("div");
        divider.className = "list-section-divider";
        divider.innerHTML = `
          <h3 class="list-section-title">${escapeHtml(section.title)}</h3>
          ${section.hint ? `<span class="list-section-hint">${escapeHtml(section.hint)}</span>` : ""}
        `;
        el.articleList.appendChild(divider);
      }
      for (const item of section.items) {
        el.articleList.appendChild(renderArticleRow(item));
      }
    }
  }

  function renderReaderToolbar(item) {
    if (!item) {
      el.readerActions.hidden = true;
      return;
    }
    el.readerActions.hidden = false;

    const isRead = state.readIds.has(item.id);
    const isSaved = state.savedIds.has(item.id);

    el.btnToggleRead.classList.toggle("is-active", isRead);
    el.btnToggleReadLabel.textContent = isRead ? "Letto" : "Segna letto";

    el.btnToggleSave.classList.toggle("is-active", isSaved);
    el.btnToggleSaveLabel.textContent = isSaved ? "Salvato" : "Salva";

    el.btnOpenOriginal.href = item.link || "#";
  }

  function renderReader() {
    const item = state.selectedId ? state.itemsById.get(state.selectedId) : null;
    renderReaderToolbar(item);
    el.readerContent.innerHTML = "";

    if (!item) {
      if (state.activeView === "today" && isTodayAllFinished() && !state.showRead) {
        el.readerContent.appendChild(renderFinishedTodayBlock(false));
        return;
      }

      const placeholder = document.createElement("div");
      placeholder.className = "calm-state";
      placeholder.innerHTML = `
        <div class="calm-ornament" aria-hidden="true"></div>
        <h2 class="calm-title">Scegli una lettura</h2>
        <p class="calm-copy">Seleziona un articolo dall’elenco per leggerlo con calma in questa vista.</p>
      `;
      el.readerContent.appendChild(placeholder);
      return;
    }

    const article = document.createElement("article");
    article.className = "reader-article";

    const metaParts = [];
    if (item.published) metaParts.push(formatFullDate(item.published));
    if (item.duration) {
      metaParts.push(`Durata ${formatDuration(item.duration)}`);
    } else if (item.readingTimeMinutes) {
      metaParts.push(`${item.readingTimeMinutes} min di lettura`);
    }
    if (item.alsoIn && item.alsoIn.length > 0) {
      metaParts.push(`Anche in ${item.alsoIn.join(", ")}`);
    }

    const isVideo = item.categoryId === "video";
    const hasImageInHtml =
      item.image && item.contentHtml && item.contentHtml.includes(item.image);

    let mediaHtml = "";
    if (item.audioUrl) {
      mediaHtml += `
        <div class="podcast-player-box">
          <p class="podcast-player-label">Ascolta episodio</p>
          <audio controls preload="none" src="${escapeHtml(item.audioUrl)}"></audio>
        </div>
      `;
    } else if (isVideo && item.image) {
      mediaHtml += `
        <a class="video-card" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">
          <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" />
          <span class="video-play-pill">▶ Guarda su YouTube</span>
        </a>
      `;
    } else if (item.image && !hasImageInHtml) {
      mediaHtml += `
        <figure class="article-hero">
          <img src="${escapeHtml(item.image)}" alt="" loading="lazy" />
        </figure>
      `;
    }

    let bodyHtml = "";
    if (item.contentHtml) {
      bodyHtml = `<div class="article-body">${item.contentHtml}</div>`;
    } else if (item.excerpt) {
      bodyHtml = `<div class="article-body"><p>${escapeHtml(item.excerpt)}</p></div>`;
    } else {
      bodyHtml = `<div class="article-body"><p>Questo feed fornisce solo il collegamento all’articolo originale.</p></div>`;
    }

    const visibleItems = getFlatVisibleItems();
    const currentIdx = visibleItems.findIndex((x) => x.id === item.id);
    const nextUnread = visibleItems.find(
      (x, idx) => idx > currentIdx && !state.readIds.has(x.id)
    );

    const nextBtnLabel = nextUnread
      ? "Segna letto e passa al prossimo →"
      : state.readIds.has(item.id)
      ? "Già segnato come letto"
      : "Segna come letto";

    article.innerHTML = `
      <header>
        <div class="article-kicker">
          <span class="article-kicker-source">${escapeHtml(item.source)}</span>
          ${metaParts.length ? `<span>·</span><span>${escapeHtml(metaParts.join(" · "))}</span>` : ""}
        </div>
        <h1 class="article-headline">${escapeHtml(item.title)}</h1>
        <hr class="article-byline-rule" />
      </header>
      ${mediaHtml}
      ${bodyHtml}
      <footer class="article-footer">
        <a class="secondary-btn" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">
          Apri sul sito originale ↗
        </a>
        <button type="button" class="primary-btn" id="btn-finish-article">
          ${escapeHtml(nextBtnLabel)}
        </button>
      </footer>
    `;

    const finishBtn = article.querySelector("#btn-finish-article");
    if (finishBtn) {
      finishBtn.addEventListener("click", () => {
        markReadAndAdvance(item.id);
      });
    }

    el.readerContent.appendChild(article);
    el.readerContent.scrollTop = 0;
  }

  function renderAll() {
    renderSidebarState();
    renderList();
    renderReader();
  }

  /* ------------------------------------------------------------------------
     User Actions
     ------------------------------------------------------------------------ */

  function selectArticle(id) {
    state.selectedId = id;
    renderList();
    renderReader();
    if (isMobileViewport()) {
      setMobileView("reader");
    }
  }

  function switchView(view) {
    state.activeView = view;
    state.showRead = false;
    closeDrawer();

    const visible = getFlatVisibleItems();
    state.selectedId = !isMobileViewport() && visible.length > 0 ? visible[0].id : null;

    if (isMobileViewport()) {
      setMobileView("list");
    }
    renderAll();
  }

  function toggleRead(id) {
    if (!id) return;
    if (state.readIds.has(id)) {
      state.readIds.delete(id);
    } else {
      state.readIds.add(id);
    }
    saveIdSet(STORAGE_KEYS.read, state.readIds);
    renderAll();
  }

  function toggleReadFromList(id) {
    if (!id) return;
    const wasSelected = state.selectedId === id;
    if (state.readIds.has(id)) {
      state.readIds.delete(id);
    } else {
      state.readIds.add(id);
      if (wasSelected && !state.showRead) {
        const remaining = getFlatVisibleItems().filter((x) => x.id !== id && !state.readIds.has(x.id));
        state.selectedId = !isMobileViewport() && remaining.length > 0 ? remaining[0].id : null;
      }
    }
    saveIdSet(STORAGE_KEYS.read, state.readIds);
    renderAll();
  }

  function setFocusMode(enabled) {
    state.focusMode = Boolean(enabled);
    el.app.classList.toggle("focus-mode", state.focusMode);
    if (el.btnToggleFocus) {
      el.btnToggleFocus.classList.toggle("is-active", state.focusMode);
      el.btnToggleFocus.setAttribute("aria-pressed", state.focusMode ? "true" : "false");
    }
    if (el.btnToggleFocusLabel) {
      el.btnToggleFocusLabel.textContent = state.focusMode ? "Esci Focus" : "Focus";
    }
    if (el.iconFocusExpand) el.iconFocusExpand.hidden = state.focusMode;
    if (el.iconFocusCollapse) el.iconFocusCollapse.hidden = !state.focusMode;
  }

  function markReadAndAdvance(id) {
    const visibleBefore = getFlatVisibleItems();
    const idx = visibleBefore.findIndex((x) => x.id === id);

    state.readIds.add(id);
    saveIdSet(STORAGE_KEYS.read, state.readIds);

    const nextCandidate = visibleBefore.find(
      (x, i) => i > idx && !state.readIds.has(x.id)
    ) || visibleBefore.find((x) => x.id !== id && !state.readIds.has(x.id));

    if (nextCandidate) {
      state.selectedId = nextCandidate.id;
      renderAll();
    } else {
      state.selectedId = null;
      if (isMobileViewport()) {
        setMobileView("list");
      }
      renderAll();
    }
  }

  function toggleSave(id) {
    if (!id) return;
    if (state.savedIds.has(id)) {
      state.savedIds.delete(id);
    } else {
      state.savedIds.add(id);
    }
    saveIdSet(STORAGE_KEYS.saved, state.savedIds);
    renderAll();
  }

  function markSectionAsRead() {
    const items = getAllItemsForCurrentView();
    for (const item of items) {
      state.readIds.add(item.id);
    }
    saveIdSet(STORAGE_KEYS.read, state.readIds);
    if (!state.showRead) {
      state.selectedId = null;
    }
    if (isMobileViewport()) {
      setMobileView("list");
    }
    renderAll();
  }

  /* ------------------------------------------------------------------------
     Events & Keyboard Shortcuts
     ------------------------------------------------------------------------ */

  function bindEvents() {
    el.sidebarNav.addEventListener("click", (evt) => {
      const btn = evt.target.closest(".nav-item");
      if (!btn) return;
      switchView(btn.dataset.view);
    });

    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.setTheme));
    });

    document.querySelectorAll("[data-set-size]").forEach((btn) => {
      btn.addEventListener("click", () => applyFontSize(btn.dataset.setSize));
    });

    el.btnOpenSidebar.addEventListener("click", openNavigation);
    el.btnCloseSidebar.addEventListener("click", () => {
      closeDrawer();
      if (isMobileViewport()) setMobileView("list");
    });
    el.backdrop.addEventListener("click", closeDrawer);

    el.btnBackToList.addEventListener("click", () => {
      setMobileView("list");
    });

    if (el.btnToggleFocus) {
      el.btnToggleFocus.addEventListener("click", () => setFocusMode(!state.focusMode));
    }

    el.btnToggleReadFilter.addEventListener("click", () => {
      state.showRead = !state.showRead;
      const visible = getFlatVisibleItems();
      if (!state.selectedId && !isMobileViewport() && visible.length > 0) {
        state.selectedId = visible[0].id;
      }
      renderAll();
    });

    el.btnMarkSectionRead.addEventListener("click", markSectionAsRead);

    el.btnToggleRead.addEventListener("click", () => toggleRead(state.selectedId));
    el.btnToggleSave.addEventListener("click", () => toggleSave(state.selectedId));

    // Keyboard shortcuts for desktop & iPad with hardware keyboard
    document.addEventListener("keydown", (evt) => {
      if (evt.target.closest("input, textarea, select")) return;
      if (evt.metaKey || evt.ctrlKey || evt.altKey) return;

      const visible = getFlatVisibleItems();
      const idx = visible.findIndex((x) => x.id === state.selectedId);

      if (evt.key === "j" || evt.key === "ArrowDown") {
        if (visible.length === 0) return;
        evt.preventDefault();
        const next = visible[Math.min(visible.length - 1, idx + 1)] || visible[0];
        selectArticle(next.id);
      } else if (evt.key === "k" || evt.key === "ArrowUp") {
        if (visible.length === 0) return;
        evt.preventDefault();
        const prev = visible[Math.max(0, idx - 1)] || visible[0];
        selectArticle(prev.id);
      } else if (evt.key === "m" && state.selectedId) {
        toggleRead(state.selectedId);
      } else if (evt.key === "s" && state.selectedId) {
        toggleSave(state.selectedId);
      } else if (evt.key === "f" && !isMobileViewport()) {
        setFocusMode(!state.focusMode);
      } else if (evt.key === "Escape" && state.focusMode) {
        setFocusMode(false);
      } else if (evt.key === "o" && state.selectedId) {
        const item = state.itemsById.get(state.selectedId);
        if (item && item.link) window.open(item.link, "_blank", "noopener,noreferrer");
      }
    });

    window.addEventListener("online", updateEditionFooter);
    window.addEventListener("offline", updateEditionFooter);
  }

  function updateEditionFooter() {
    if (!state.data) return;
    const offlineTag = navigator.onLine ? "" : " · Offline";
    const ts = state.data.generatedAt ? formatFullDate(state.data.generatedAt) : "";
    el.editionUpdated.textContent = ts
      ? `Aggiornata: ${ts}${offlineTag}`
      : `Edizione pronta${offlineTag}`;
  }

  /* ------------------------------------------------------------------------
     Bootstrap & Service Worker
     ------------------------------------------------------------------------ */

  async function init() {
    applyTheme(state.theme);
    applyFontSize(state.fontSize);
    el.mastheadDate.textContent = formatEditionDate();
    bindEvents();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignore registration errors in restricted contexts
      });
    }

    try {
      const response = await fetch("./data.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      state.data = data;
      state.itemsById = new Map((data.items || []).map((item) => [item.id, item]));
      updateEditionFooter();

      const visible = getFlatVisibleItems();
      if (!isMobileViewport() && visible.length > 0) {
        state.selectedId = visible[0].id;
      }
      renderAll();
    } catch (err) {
      el.editionUpdated.textContent = "Impossibile caricare data.json";
      el.articleList.innerHTML = `
        <div class="calm-state calm-state-compact">
          <div class="calm-ornament"></div>
          <h2 class="calm-title">Edizione non disponibile</h2>
          <p class="calm-copy">Esegui <code>python3 fetch_feeds.py</code> per generare <code>public/data.json</code>.</p>
        </div>
      `;
    }
  }

  init();
})();
