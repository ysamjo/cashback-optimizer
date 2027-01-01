(() => {
  'use strict';

  const MAIN_DOMAIN = 'cashback-optimizer.de';
  const CACHE_VERSION = '3';
  const BACKGROUND_REFRESH_AGE_MS = 60 * 60 * 1000;
  const MAX_DISPLAY_CARDS = 25;
  const SHOP_LIST_MIN_RATIO = 0.5;
  const SHOP_LIST_MIN_SAFE_COUNT = 20;

  const STORAGE_KEYS = {
    settings: 'cb_android_settings_v1',
    recent: 'cb_android_recent_v1',
    shops: 'cb_android_shops_v3',
    vouchers: 'cb_android_vouchers_v3',
    updatedAt: 'cb_android_updated_v3',
    version: 'cb_android_cache_version'
  };

  const CardUi = globalThis.CashbackCardUi;

  const DEFAULT_SETTINGS = {
    cbPrefix: 'samsung',
    enableLinkEnricher: true
  };

  const alertsBtn = document.getElementById('alertsBtn');
  const alertsBadge = document.getElementById('alertsBadge');
  const refreshBtn = document.getElementById('refreshBtn');
  const openWebBtn = document.getElementById('openWebBtn');
  const settingsBtn = document.getElementById('settingsBtn');
  const backBtn = document.getElementById('backBtn');
  const searchBar = document.getElementById('searchBar');
  const shopSearch = document.getElementById('shopSearch');
  const clearSearch = document.getElementById('clearSearch');
  const searchResults = document.getElementById('searchResults');
  const mainView = document.getElementById('mainView');
  const loadingView = document.getElementById('loadingView');
  const loadingText = document.getElementById('loadingText');
  const homeView = document.getElementById('homeView');
  const recentSection = document.getElementById('recentSection');
  const recentChips = document.getElementById('recentChips');
  const watchedSection = document.getElementById('watchedSection');
  const watchedChips = document.getElementById('watchedChips');
  const popularChips = document.getElementById('popularChips');
  const voucherChips = document.getElementById('voucherChips');
  const homeCacheMeta = document.getElementById('homeCacheMeta');
  const cardsPanel = document.getElementById('cardsPanel');
  const cashbackCards = document.getElementById('cashbackCards');
  const cashbackFooter = document.getElementById('cashbackFooter');
  const cashbackStatusNote = document.getElementById('cashbackStatusNote');
  const openAllResults = document.getElementById('openAllResults');
  const alertsView = document.getElementById('alertsView');
  const alertsBackBtn = document.getElementById('alertsBackBtn');
  const alertsCheckNowBtn = document.getElementById('alertsCheckNowBtn');
  const alertsPermissionBanner = document.getElementById('alertsPermissionBanner');
  const alertsGrantPermBtn = document.getElementById('alertsGrantPermBtn');
  const alertsStatusLine = document.getElementById('alertsStatusLine');
  const alertsClearBtn = document.getElementById('alertsClearBtn');
  const alertsList = document.getElementById('alertsList');
  const alertsFilterWrap = document.getElementById('alertsFilterWrap');
  const alertsMarkAllReadBtn = document.getElementById('alertsMarkAllReadBtn');
  const watchlistManage = document.getElementById('watchlistManage');
  const settingsView = document.getElementById('settingsView');
  const cbPrefixInput = document.getElementById('cbPrefix');
  const enableLinkEnricherInput = document.getElementById('enableLinkEnricher');
  const alertsEnabledInput = document.getElementById('alertsEnabled');
  const alertsIntervalSelect = document.getElementById('alertsInterval');
  const alertsOnlyImprovementsInput = document.getElementById('alertsOnlyImprovements');
  const settingsWatchCount = document.getElementById('settingsWatchCount');
  const settingsWatchlist = document.getElementById('settingsWatchlist');
  const settingsWatchSearch = document.getElementById('settingsWatchSearch');
  const settingsWatchClear = document.getElementById('settingsWatchClear');
  const settingsWatchResults = document.getElementById('settingsWatchResults');
  const settingsCheckNowBtn = document.getElementById('settingsCheckNowBtn');
  const settingsTestPushBtn = document.getElementById('settingsTestPushBtn');
  const alertsSettingsHint = document.getElementById('alertsSettingsHint');
  const settingsCacheInfo = document.getElementById('settingsCacheInfo');
  const settingsRefreshBtn = document.getElementById('settingsRefreshBtn');
  const openFullSiteBtn = document.getElementById('openFullSiteBtn');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const settingsStatus = document.getElementById('settingsStatus');

  function normalize(value) {
    return CardUi.normalize(value);
  }
  function unifyTag(value) {
    return CardUi.unifyTag(value);
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  let settings = { ...DEFAULT_SETTINGS, ...readJson(STORAGE_KEYS.settings, {}) };
  let recentShops = Array.isArray(readJson(STORAGE_KEYS.recent, [])) ? readJson(STORAGE_KEYS.recent, []) : [];
  let cachedShopNames = Array.isArray(readJson(STORAGE_KEYS.shops, [])) ? readJson(STORAGE_KEYS.shops, []) : [];
  let cachedVoucherNames = Array.isArray(readJson(STORAGE_KEYS.vouchers, [])) ? readJson(STORAGE_KEYS.vouchers, []) : [];
  let cacheUpdatedAt = Number(localStorage.getItem(STORAGE_KEYS.updatedAt) || 0) || null;

  let currentFilterUrl = `https://${MAIN_DOMAIN}/`;
  let currentQuery = null;
  let renderGeneration = 0;
  let activeEnricher = null;
  let syncPromise = null;
  let syncPromiseForced = false;
  let searchIndexCache = { shops: null, vouchers: null, items: [] };
  let shopOnlyIndexCache = { shops: null, items: [] };
  let lastSettingsWatchQuery = '';
  let currentAlertFilter = 'all'; // 'all' | 'INCREASED' | 'ADDED' | 'CHANGED' | 'DECREASED' | 'REMOVED'
  const READ_ALERTS_KEY = 'cb_android_read_alerts_v1';
  const readAlertIds = new Set(String(readJson(READ_ALERTS_KEY, '')).split(',').filter(Boolean));
  let watchState = {
    alertsEnabled: true,
    intervalHours: 3,
    onlyImprovements: false,
    lastCheckTime: 0,
    lastCheckStatus: 'Noch nicht geprüft',
    unreadCount: 0,
    notificationPermissionGranted: true,
    watchlist: [],
    history: []
  };

  function openExternal(url) {
    if (globalThis.AndroidBridge?.openExternalUrl) {
      globalThis.AndroidBridge.openExternalUrl(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  function rebuildEnricher() {
    if (!globalThis.__cashbackOptimizerEnricher?.createEnricher) {
      activeEnricher = null;
      return;
    }
    activeEnricher = globalThis.__cashbackOptimizerEnricher.createEnricher({
      cbPrefix: settings.cbPrefix,
      onInternalFilter: (filterTerm) => {
        showLinkedTarget(filterTerm, { fallbackToSearch: true });
      },
      onScrollTarget: (targetName) => {
        showLinkedTarget(targetName, { fallbackToSearch: true });
      }
    });
  }

  function formatCacheAge(updatedAt) {
    return CardUi.formatCacheAge(updatedAt ? Date.now() - updatedAt : null, { verb: 'aktualisiert' });
  }

  function updateCacheLabels(extraNote = '') {
    const summary = cachedShopNames.length > 0
      ? `${cachedShopNames.length} Shops · ${cachedVoucherNames.length} Gutscheine · ${formatCacheAge(cacheUpdatedAt)}`
      : 'Noch nicht zwischengespeichert';
    const full = extraNote ? `${summary} · ${extraNote}` : summary;
    homeCacheMeta.textContent = full;
    settingsCacheInfo.textContent = full;
  }

  function renderRecentChips() {
    recentChips.textContent = '';
    if (!recentShops.length) {
      recentSection.classList.add('hidden');
      return;
    }
    for (const shop of recentShops) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.shop = shop;
      btn.textContent = shop;
      recentChips.appendChild(btn);
    }
    recentSection.classList.remove('hidden');
  }

  function saveRecentShop(name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    recentShops = [clean, ...recentShops.filter((item) => item !== clean)].slice(0, 6);
    writeJson(STORAGE_KEYS.recent, recentShops);
    renderRecentChips();
  }

  function showSubView(target) {
    for (const view of [loadingView, homeView, cardsPanel]) {
      view.classList.toggle('hidden', view !== target);
    }
  }

  function parseWatchStateJson(raw) {
    if (!raw) return null;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function isShopWatched(shopName) {
    const tag = unifyTag(shopName);
    if (!tag) return false;
    return (watchState.watchlist || []).some((name) => unifyTag(name) === tag);
  }

  function formatEventTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '';
    }
  }

  function updateCardWatchButtons() {
    cashbackCards.querySelectorAll('.card-watch-btn').forEach((btn) => {
      const shopName = btn.dataset.shopName || '';
      const watched = isShopWatched(shopName);
      btn.classList.toggle('active', watched);
      btn.textContent = watched ? '🔔' : '☆';
      btn.setAttribute('aria-pressed', watched ? 'true' : 'false');
      btn.title = watched ? 'Nicht mehr beobachten' : 'Änderungen beobachten';
    });
  }

  function renderWatchUi() {
    const unread = Number(watchState.unreadCount || 0);
    if (alertsBadge) {
      alertsBadge.textContent = unread > 99 ? '99+' : String(unread);
      alertsBadge.classList.toggle('hidden', unread <= 0);
    }

    const watchlist = Array.isArray(watchState.watchlist) ? watchState.watchlist : [];
    if (watchedChips && watchedSection) {
      watchedChips.textContent = '';
      for (const shop of watchlist) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip chip-watched';
        btn.dataset.shop = shop;
        btn.textContent = shop;
        watchedChips.appendChild(btn);
      }
      watchedSection.classList.toggle('hidden', watchlist.length === 0);
    }

    if (alertsPermissionBanner) {
      const showPerm = Boolean(watchState.alertsEnabled && !watchState.notificationPermissionGranted);
      alertsPermissionBanner.classList.toggle('hidden', !showPerm);
    }

    if (alertsStatusLine) {
      const lastStr = watchState.lastCheckTime
        ? `Zuletzt: ${formatEventTime(watchState.lastCheckTime)} (${watchState.lastCheckStatus || 'OK'})`
        : (watchState.lastCheckStatus || 'Noch nicht geprüft');
      alertsStatusLine.textContent = `${watchlist.length} beobachtet · Alle ${watchState.intervalHours || 3} Std. · ${lastStr}`;
    }

    if (alertsList) {
      alertsList.textContent = '';
      const history = Array.isArray(watchState.history) ? watchState.history : [];
      const filtered = currentAlertFilter === 'all'
        ? history
        : history.filter((e) => (e.items || []).some((i) => i.kind === currentAlertFilter));

      if (alertsFilterWrap) {
        alertsFilterWrap.textContent = '';
        const filterDefs = [
          { id: 'all', label: 'Alle' },
          { id: 'INCREASED', label: '↑ Erhöht' },
          { id: 'ADDED', label: '+ Neu' },
          { id: 'CHANGED', label: '~ Geändert' },
          { id: 'DECREASED', label: '↓ Gesenkt' },
          { id: 'REMOVED', label: '− Entfernt' }
        ];
        for (const def of filterDefs) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `alerts-filter-chip ${currentAlertFilter === def.id ? 'active' : ''} ${def.id === 'all' ? 'all' : ''}`;
          chip.textContent = def.label;
          chip.addEventListener('click', () => {
            currentAlertFilter = def.id;
            renderWatchUi();
          });
          alertsFilterWrap.appendChild(chip);
        }
      }

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'alerts-empty';
        const icon = document.createElement('div');
        icon.className = 'alerts-empty-icon';
        icon.textContent = currentAlertFilter === 'all' ? '🔔' : '🔍';
        const text = document.createElement('div');
        text.className = 'alerts-empty-text';
        text.textContent = currentAlertFilter === 'all'
          ? 'Noch keine Änderungen erkannt. Neue Änderungen erscheinen hier und als Push-Benachrichtigung.'
          : 'Keine Änderungen für diesen Filter gefunden.';
        empty.append(icon, text);
        alertsList.appendChild(empty);
      } else {
        for (const event of filtered) {
          const card = document.createElement('div');
          const isUnread = !readAlertIds.has(event.id);
          card.className = 'alert-card ' + (isUnread ? 'unread new' : 'read');
          card.dataset.eventId = event.id;
          card.addEventListener('click', (e) => {
            if (e.target.closest('.mark-read-btn') || e.target.closest('.delete-alert-btn')) return;
            showAlerts(false);
            displayShop(event.shopName);
          });

          const head = document.createElement('div');
          head.className = 'alert-card-head';
          const title = document.createElement('span');
          title.textContent = event.shopName;
          const time = document.createElement('span');
          time.className = 'alert-card-time';
          time.textContent = formatEventTime(event.timestamp);
          head.append(title, time);

          const markBtn = document.createElement('button');
          markBtn.type = 'button';
          markBtn.className = 'mark-read-btn';
          markBtn.setAttribute('aria-label', 'Als gelesen markieren');
          markBtn.textContent = '✓';
          markBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            markSingleAlertRead(event.id);
          });
          head.appendChild(markBtn);

          const deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.className = 'delete-alert-btn';
          deleteBtn.setAttribute('aria-label', 'Eintrag löschen');
          deleteBtn.textContent = '×';
          deleteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            deleteSingleAlert(event.id);
          });
          head.appendChild(deleteBtn);

          const lines = document.createElement('div');
          lines.className = 'alert-card-lines';
          for (const item of (event.items || [])) {
            const line = document.createElement('div');
            line.className = `alert-line-${item.kind || 'CHANGED'}`;
            line.textContent = item.line || `${item.provider}: ${item.oldRate} → ${item.newRate}`;
            lines.appendChild(line);
          }

          card.append(head, lines);
          alertsList.appendChild(card);
        }
      }
    }

    if (watchlistManage) {
      watchlistManage.textContent = '';
      if (watchlist.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'alerts-empty';
        empty.textContent = 'Keine Shops auf der Watchlist.';
        watchlistManage.appendChild(empty);
      } else {
        for (const shop of watchlist) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chip chip-remove';
          chip.append(document.createTextNode(shop + ' '));
          const x = document.createElement('span');
          x.textContent = '×';
          chip.appendChild(x);
          chip.addEventListener('click', () => {
            toggleWatch(shop);
          });
          watchlistManage.appendChild(chip);
        }
      }
    }

    updateCardWatchButtons();
    renderSettingsWatchPicker();
  }

  function getShopOnlySearchIndex() {
    if (shopOnlyIndexCache.shops !== cachedShopNames) {
      const seen = new Set();
      const items = [];
      for (const name of cachedShopNames) {
        const tag = unifyTag(name);
        if (!tag || seen.has(tag)) continue;
        seen.add(tag);
        items.push({ name, kind: 'shop', norm: normalize(name) });
      }
      shopOnlyIndexCache = { shops: cachedShopNames, items };
    }
    return shopOnlyIndexCache.items;
  }

  function renderSettingsWatchResults() {
    if (!settingsWatchSearch || !settingsWatchResults) return;
    const query = settingsWatchSearch.value.trim();
    const queryChanged = query !== lastSettingsWatchQuery;
    const prevScrollTop = queryChanged ? 0 : settingsWatchResults.scrollTop;
    lastSettingsWatchQuery = query;
    if (settingsWatchClear) settingsWatchClear.classList.toggle('hidden', !query);
    if (!query) {
      settingsWatchResults.classList.add('hidden');
      settingsWatchResults.textContent = '';
      settingsWatchResults.scrollTop = 0;
      return;
    }

    settingsWatchResults.textContent = '';
    if (cachedShopNames.length === 0) {
      const loading = document.createElement('div');
      loading.className = 'settings-watch-empty-row';
      loading.textContent = 'Shop-Liste wird noch geladen …';
      settingsWatchResults.appendChild(loading);
      settingsWatchResults.classList.remove('hidden');
      return;
    }

    const matches = CardUi.filterSearchItems(query, getShopOnlySearchIndex(), { limit: 30 });
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'settings-watch-empty-row';
      empty.textContent = 'Kein passender Shop gefunden.';
      settingsWatchResults.appendChild(empty);
      settingsWatchResults.classList.remove('hidden');
      return;
    }

    for (const item of matches) {
      const watched = isShopWatched(item.name);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = watched ? 'settings-watch-row is-watched' : 'settings-watch-row';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', watched ? 'true' : 'false');

      const nameSpan = document.createElement('span');
      nameSpan.className = 'settings-watch-name';
      appendHighlightedText(nameSpan, item.name, query);

      const pill = document.createElement('span');
      pill.className = 'settings-watch-pill';
      pill.textContent = watched ? '✓ Überwacht' : '+ Überwachen';

      row.append(nameSpan, pill);
      row.addEventListener('click', () => {
        toggleWatch(item.name);
      });
      settingsWatchResults.appendChild(row);
    }
    settingsWatchResults.classList.remove('hidden');
    settingsWatchResults.scrollTop = prevScrollTop;
  }

  function renderSettingsWatchPicker() {
    const watchlist = Array.isArray(watchState.watchlist) ? watchState.watchlist : [];
    if (settingsWatchCount) {
      settingsWatchCount.textContent = String(watchlist.length);
    }
    if (settingsWatchlist) {
      settingsWatchlist.textContent = '';
      if (watchlist.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'settings-watch-empty';
        empty.textContent = 'Keine Shops ausgewählt.';
        settingsWatchlist.appendChild(empty);
      } else {
        for (const shop of watchlist) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chip chip-remove';
          chip.setAttribute('aria-label', `${shop} entfernen`);
          chip.append(document.createTextNode(shop + ' '));
          const x = document.createElement('span');
          x.setAttribute('aria-hidden', 'true');
          x.textContent = '×';
          chip.appendChild(x);
          chip.addEventListener('click', () => {
            toggleWatch(shop);
          });
          settingsWatchlist.appendChild(chip);
        }
      }
    }
    renderSettingsWatchResults();
  }

  function applyWatchState(rawOrObj) {
    const parsed = parseWatchStateJson(rawOrObj);
    if (parsed) {
      watchState = { ...watchState, ...parsed };
      renderWatchUi();
    }
  }

  function loadWatchStateFromBridge() {
    if (globalThis.AndroidBridge?.getWatchStateJson) {
      applyWatchState(globalThis.AndroidBridge.getWatchStateJson());
    } else {
      renderWatchUi();
    }
  }

  function toggleWatch(shopName) {
    if (globalThis.AndroidBridge?.toggleWatchShop) {
      applyWatchState(globalThis.AndroidBridge.toggleWatchShop(shopName));
    }
  }

  function attachShopWatchButton(cardEl, cardMeta) {
    if (cardMeta?.kind !== 'shop') return;
    const header = cardEl.querySelector('.shop-area-header');
    if (!header || header.querySelector('.card-watch-btn')) return;
    const shopName = cardMeta.name || '';
    if (!shopName) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-watch-btn';
    btn.dataset.shopName = shopName;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleWatch(shopName);
    });
    const closeBtn = header.querySelector('.card-close-btn');
    if (closeBtn) header.insertBefore(btn, closeBtn);
    else header.appendChild(btn);
    updateCardWatchButtons();
  }

  function showAlerts(open) {
    alertsView.classList.toggle('hidden', !open);
    if (open) {
      settingsView.classList.add('hidden');
      mainView.classList.add('hidden');
      searchBar.classList.add('hidden');
      hideSearchResults();
      if (globalThis.AndroidBridge?.markAlertsRead) {
        applyWatchState(globalThis.AndroidBridge.markAlertsRead());
      } else {
        renderWatchUi();
      }
    } else if (settingsView.classList.contains('hidden')) {
      mainView.classList.remove('hidden');
      searchBar.classList.remove('hidden');
    }
  }

  function showSettings(open) {
    settingsView.classList.toggle('hidden', !open);
    if (open) {
      alertsView.classList.add('hidden');
      mainView.classList.add('hidden');
      searchBar.classList.add('hidden');
      hideSearchResults();
      cbPrefixInput.value = settings.cbPrefix || '';
      enableLinkEnricherInput.checked = Boolean(settings.enableLinkEnricher);
      if (alertsEnabledInput) alertsEnabledInput.checked = Boolean(watchState.alertsEnabled);
      if (alertsIntervalSelect) alertsIntervalSelect.value = String(watchState.intervalHours || 3);
      if (alertsOnlyImprovementsInput) alertsOnlyImprovementsInput.checked = Boolean(watchState.onlyImprovements);
      if (alertsSettingsHint) alertsSettingsHint.textContent = watchState.lastCheckStatus || '';
      if (settingsWatchSearch) settingsWatchSearch.value = '';
      renderSettingsWatchPicker();
      settingsStatus.textContent = '';
      updateCacheLabels();
    } else if (alertsView.classList.contains('hidden')) {
      mainView.classList.remove('hidden');
      searchBar.classList.remove('hidden');
    }
  }

  function sanitizeCardHtml(rawHtml, cardMeta) {
    return CardUi.sanitizeCardHtml(rawHtml, cardMeta, { mainDomain: MAIN_DOMAIN });
  }

  function applyFolding(section) {
    return CardUi.applyFolding(section);
  }

  function closeOpenTooltips(except = null) {
    cashbackCards.querySelectorAll('.hover-text.tooltip-open').forEach((node) => {
      if (node !== except) node.classList.remove('tooltip-open');
    });
  }

  function wireCardInteractions(cardEl) {
    if (settings.enableLinkEnricher && activeEnricher) {
      activeEnricher.enrichContainer(cardEl);
    }
    cardEl.querySelectorAll('.discountBanner[data-scroll-target]').forEach((banner) => {
      if (banner.closest('a.optimizer-link')) return;
      banner.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const target = banner.dataset.scrollTarget;
        if (target) showLinkedTarget(target, { fallbackToSearch: true });
      });
    });
    cardEl.querySelectorAll('.hover-text').forEach((hoverEl) => {
      if (!hoverEl.querySelector('.tooltip-text')) return;
      hoverEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const willOpen = !hoverEl.classList.contains('tooltip-open');
        closeOpenTooltips(hoverEl);
        hoverEl.classList.toggle('tooltip-open', willOpen);
      });
    });
  }

  function findMatchingCardKeys(query) {
    return CardUi.findMatchingCardKeys(query, {
      shopNames: cachedShopNames,
      voucherNames: cachedVoucherNames,
      maxCards: MAX_DISPLAY_CARDS
    });
  }

  function renderEmptyCardState(title, detail) {
    cashbackCards.textContent = '';
    const box = document.createElement('div');
    box.className = 'cards-empty';

    const heading = document.createElement('strong');
    heading.textContent = title;
    const text = document.createElement('span');
    text.textContent = detail;

    const actions = document.createElement('div');
    actions.className = 'cards-empty-actions';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'primary-btn';
    retryBtn.textContent = 'Erneut laden';
    retryBtn.addEventListener('click', () => {
      if (currentQuery) displayShop(currentQuery, { forceRefresh: true });
    });

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'secondary-btn';
    openBtn.textContent = 'Im Browser öffnen ↗';
    openBtn.addEventListener('click', () => openExternal(currentFilterUrl));

    actions.append(retryBtn, openBtn);
    box.append(heading, text, actions);
    cashbackCards.appendChild(box);
    cashbackFooter.classList.add('hidden');
  }

  function renderCards(cards, totalMatches) {
    cashbackCards.textContent = '';
    for (const card of cards) {
      const el = sanitizeCardHtml(card.html, card);
      if (!el) continue;
      applyFolding(el);
      cashbackCards.appendChild(el);
      wireCardInteractions(el);
      attachShopWatchButton(el, card);
    }
    cashbackCards.scrollTop = 0;

    if (totalMatches > cards.length) {
      cashbackStatusNote.textContent = `${cards.length} von ${totalMatches} Treffern`;
      openAllResults.classList.remove('hidden');
      cashbackFooter.classList.remove('hidden');
    } else {
      cashbackFooter.classList.add('hidden');
      openAllResults.classList.add('hidden');
    }
  }

  async function showLinkedTarget(targetName, { fallbackToSearch = false } = {}) {
    const tag = unifyTag(targetName);
    if (!tag) return;

    const existing = cashbackCards.querySelector(
      `[data-card-key="voucher:${CSS.escape(tag)}"], [data-card-key="shop:${CSS.escape(tag)}"]`
    );
    if (existing) {
      existing.scrollIntoView({ behavior: 'smooth', block: 'start' });
      existing.classList.remove('card-highlight');
      void existing.offsetWidth;
      existing.classList.add('card-highlight');
      return;
    }

    const found = await globalThis.CashbackCardStore?.getCardsByKeys([`voucher:${tag}`, `shop:${tag}`]).catch(() => []);
    if (found && found.length > 0) {
      const card = found[0];
      const el = sanitizeCardHtml(card.html, card);
      if (el) {
        el.dataset.pinned = '1';
        applyFolding(el);
        cashbackCards.appendChild(el);
        wireCardInteractions(el);
        attachShopWatchButton(el, card);
        const header = el.querySelector('.voucher-area-header, .shop-area-header');
        if (header) {
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'card-close-btn';
          closeBtn.title = 'Karte schließen';
          closeBtn.setAttribute('aria-label', 'Karte schließen');
          closeBtn.textContent = '×';
          closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            el.remove();
          });
          header.appendChild(closeBtn);
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.add('card-highlight');
        return;
      }
    }

    if (fallbackToSearch) {
      displayShop(targetName);
    }
  }

  async function syncCatalog({ force = false, silent = false } = {}) {
    if (syncPromise) {
      if (force && !syncPromiseForced) {
        await syncPromise.catch(() => {});
        return syncCatalog({ force: true, silent });
      }
      return syncPromise;
    }

    syncPromiseForced = Boolean(force);
    syncPromise = (async () => {
      if (!silent) refreshBtn.classList.add('spinning');
      try {
        const url = force ? '/api/catalog.html?force=1' : '/api/catalog.html';
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const notModified = response.headers.get('X-Catalog-Not-Modified') === '1';
        const offline = response.headers.get('X-Catalog-Offline') === '1';
        const existingMeta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
        const hasValidDb = Boolean(existingMeta && existingMeta.version === CACHE_VERSION && existingMeta.count > 0);

        if (notModified && hasValidDb && cachedShopNames.length > 0) {
          cacheUpdatedAt = Date.now();
          localStorage.setItem(STORAGE_KEYS.updatedAt, String(cacheUpdatedAt));
          updateCacheLabels();
          return { ok: true, count: cachedShopNames.length, notModified: true };
        }

        const html = await response.text();
        const parsed = globalThis.CashbackCardStore?.parseOptimizerHtml(html);
        if (!parsed || parsed.shopNames.length === 0) {
          throw new Error('Keine Shops in Antwort gefunden');
        }
        if (
          cachedShopNames.length >= SHOP_LIST_MIN_SAFE_COUNT
          && parsed.shopNames.length < cachedShopNames.length * SHOP_LIST_MIN_RATIO
        ) {
          updateCacheLabels(`unvollständige Antwort (${parsed.shopNames.length} statt ${cachedShopNames.length})`);
          return { ok: false, incomplete: true };
        }

        const now = Date.now();
        await globalThis.CashbackCardStore.saveCards(parsed.cards, {
          version: CACHE_VERSION,
          updatedAt: now,
          shopCount: parsed.shopNames.length,
          voucherCount: parsed.voucherNames.length
        });

        cachedShopNames = parsed.shopNames;
        cachedVoucherNames = parsed.voucherNames;
        cacheUpdatedAt = now;
        writeJson(STORAGE_KEYS.shops, cachedShopNames);
        writeJson(STORAGE_KEYS.vouchers, cachedVoucherNames);
        localStorage.setItem(STORAGE_KEYS.updatedAt, String(now));
        localStorage.setItem(STORAGE_KEYS.version, CACHE_VERSION);

        if (globalThis.AndroidBridge?.onCatalogSynced) {
          globalThis.AndroidBridge.onCatalogSynced(JSON.stringify(cachedShopNames));
        }

        updateCacheLabels(offline ? 'Offline-Cache' : '');
        renderSettingsWatchResults();
        return { ok: true, count: cachedShopNames.length, offline };
      } catch (err) {
        updateCacheLabels('Offline');
        return { ok: false, error: String(err?.message || err) };
      } finally {
        refreshBtn.classList.remove('spinning');
        syncPromise = null;
        syncPromiseForced = false;
      }
    })();

    return syncPromise;
  }

  async function displayShop(shopName, { forceRefresh = false, recordRecent = true } = {}) {
    const clean = String(shopName || '').trim();
    if (!clean) {
      showHome();
      return;
    }

    const generation = ++renderGeneration;
    showSettings(false);
    currentQuery = clean;
    currentFilterUrl = `https://${MAIN_DOMAIN}/?filter=${encodeURIComponent(clean)}`;
    openWebBtn.classList.remove('hidden');
    shopSearch.value = clean;
    shopSearch.blur();
    clearSearch.classList.remove('hidden');
    hideSearchResults();
    if (recordRecent) saveRecentShop(clean);

    let { keys, totalMatches } = findMatchingCardKeys(clean);
    let cards = !forceRefresh && keys.length > 0
      ? await globalThis.CashbackCardStore?.getCardsByKeys(keys).catch(() => [])
      : [];

    if (generation !== renderGeneration) return;

    if (!cards || cards.length === 0) {
      loadingText.textContent = 'Cashback-Daten werden geladen …';
      showSubView(loadingView);

      const synced = await syncCatalog({ force: forceRefresh });
      if (generation !== renderGeneration) return;

      if (synced?.ok) {
        ({ keys, totalMatches } = findMatchingCardKeys(clean));
        if (keys.length === 0) {
          const directTag = unifyTag(clean);
          keys = [`shop:${directTag}`, `voucher:${directTag}`];
          totalMatches = 1;
        }
        cards = await globalThis.CashbackCardStore?.getCardsByKeys(keys).catch(() => []);
        if (generation !== renderGeneration) return;
      }
    }

    if (!cards || cards.length === 0) {
      showSubView(cardsPanel);
      renderEmptyCardState(
        `Kein Eintrag für „${clean}“ gefunden.`,
        'Prüfe die Schreibweise oder lade die Shop-Liste neu.'
      );
      return;
    }

    showSubView(cardsPanel);
    renderCards(cards, totalMatches);

    if (!cacheUpdatedAt || (Date.now() - cacheUpdatedAt) >= BACKGROUND_REFRESH_AGE_MS) {
      syncCatalog({ force: false, silent: true }).catch(() => {});
    }
  }

  function showHome() {
    renderGeneration += 1;
    currentQuery = null;
    currentFilterUrl = `https://${MAIN_DOMAIN}/`;
    openWebBtn.classList.add('hidden');
    shopSearch.value = '';
    clearSearch.classList.add('hidden');
    hideSearchResults();
    showSettings(false);
    showSubView(homeView);
  }

  function getSearchIndex() {
    if (
      searchIndexCache.shops !== cachedShopNames
      || searchIndexCache.vouchers !== cachedVoucherNames
    ) {
      searchIndexCache = {
        shops: cachedShopNames,
        vouchers: cachedVoucherNames,
        items: [
          ...cachedShopNames.map((name) => ({ name, kind: 'shop', norm: normalize(name) })),
          ...cachedVoucherNames.map((name) => ({ name, kind: 'voucher', norm: normalize(name) }))
        ]
      };
    }
    return searchIndexCache.items;
  }

  function filterSearch(query) {
    return CardUi.filterSearchItems(query, getSearchIndex(), { limit: 15 });
  }

  function appendHighlightedText(container, text, query) {
    return CardUi.appendHighlightedText(container, text, query);
  }

  function renderSearchResults(matches, query) {
    searchResults.textContent = '';
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'search-empty-hint';
      empty.textContent = 'Kein passender Shop gefunden';
      searchResults.appendChild(empty);
      searchResults.classList.remove('hidden');
      return;
    }
    for (const item of matches) {
      const row = document.createElement('div');
      row.className = 'search-result-item';
      row.setAttribute('role', 'option');
      row.dataset.shop = item.name;

      const nameSpan = document.createElement('span');
      appendHighlightedText(nameSpan, item.name, query);

      const badge = document.createElement('span');
      badge.className = 'search-result-badge';
      badge.textContent = item.kind === 'voucher' ? 'Gutschein →' : 'Cashback →';

      row.append(nameSpan, badge);
      searchResults.appendChild(row);
    }
    searchResults.classList.remove('hidden');
  }

  function hideSearchResults() {
    searchResults.classList.add('hidden');
    searchResults.textContent = '';
  }

  function onSearchInput() {
    const query = shopSearch.value.trim();
    clearSearch.classList.toggle('hidden', !query);
    if (!query) {
      hideSearchResults();
      return;
    }
    renderSearchResults(filterSearch(query), query);
  }

  shopSearch.addEventListener('input', onSearchInput);
  shopSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = searchResults.querySelector('.search-result-item');
      const target = first?.dataset?.shop || shopSearch.value.trim();
      if (target) displayShop(target);
    } else if (e.key === 'Escape') {
      hideSearchResults();
    }
  });

  searchResults.addEventListener('click', (e) => {
    const item = e.target.closest('.search-result-item');
    if (item?.dataset?.shop) displayShop(item.dataset.shop);
  });

  clearSearch.addEventListener('click', () => {
    shopSearch.value = '';
    clearSearch.classList.add('hidden');
    hideSearchResults();
    shopSearch.focus();
  });

  document.addEventListener('click', (e) => {
    if (!shopSearch.contains(e.target) && !searchResults.contains(e.target)) {
      hideSearchResults();
    }
    if (!e.target.closest('.hover-text')) {
      closeOpenTooltips();
    }
  });

  for (const container of [recentChips, watchedChips, popularChips, voucherChips]) {
    if (!container) continue;
    container.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (chip?.dataset?.shop) displayShop(chip.dataset.shop);
    });
  }

  function triggerManualChangeCheck() {
    if (!globalThis.AndroidBridge?.checkChangesNow) return;
    if (alertsCheckNowBtn) {
      alertsCheckNowBtn.disabled = true;
      alertsCheckNowBtn.textContent = 'Prüft …';
    }
    if (settingsCheckNowBtn) settingsCheckNowBtn.disabled = true;
    if (alertsSettingsHint) alertsSettingsHint.textContent = 'Prüfe Änderungen …';
    globalThis.AndroidBridge.checkChangesNow();
  }

  function markSingleAlertRead(eventId) {
    readAlertIds.add(eventId);
    try {
      localStorage.setItem(READ_ALERTS_KEY, Array.from(readAlertIds).join(','));
    } catch {}
    if (globalThis.AndroidBridge?.markSingleAlertRead) {
      const raw = globalThis.AndroidBridge.markSingleAlertRead(eventId);
      if (raw) {
        applyWatchState(raw);
        return;
      }
    }
    renderWatchUi();
  }

  function deleteSingleAlert(eventId) {
    readAlertIds.add(eventId);
    try {
      localStorage.setItem(READ_ALERTS_KEY, Array.from(readAlertIds).join(','));
    } catch {}
    if (globalThis.AndroidBridge?.deleteSingleAlert) {
      const raw = globalThis.AndroidBridge.deleteSingleAlert(eventId);
      if (raw) {
        applyWatchState(raw);
        return;
      }
    }
    if (Array.isArray(watchState.history)) {
      watchState.history = watchState.history.filter((e) => e.id !== eventId);
    }
    renderWatchUi();
  }

  function markAllAlertsRead() {
    const history = Array.isArray(watchState.history) ? watchState.history : [];
    for (const event of history) readAlertIds.add(event.id);
    try {
      localStorage.setItem(READ_ALERTS_KEY, Array.from(readAlertIds).join(','));
    } catch {}
    if (globalThis.AndroidBridge?.markAllRead) {
      globalThis.AndroidBridge.markAllRead();
    } else if (globalThis.AndroidBridge?.markAlertsRead) {
      globalThis.AndroidBridge.markAlertsRead();
    }
    renderWatchUi();
  }

  if (alertsBtn) alertsBtn.addEventListener('click', () => showAlerts(alertsView.classList.contains('hidden')));
  if (settingsWatchSearch) {
    settingsWatchSearch.addEventListener('input', renderSettingsWatchResults);
    settingsWatchSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && settingsWatchSearch.value) {
        e.stopPropagation();
        settingsWatchSearch.value = '';
        renderSettingsWatchResults();
      }
    });
  }
  if (settingsWatchClear && settingsWatchSearch) {
    settingsWatchClear.addEventListener('click', () => {
      settingsWatchSearch.value = '';
      renderSettingsWatchResults();
      settingsWatchSearch.focus();
    });
  }
  if (alertsBackBtn) alertsBackBtn.addEventListener('click', () => showAlerts(false));
  if (alertsCheckNowBtn) alertsCheckNowBtn.addEventListener('click', triggerManualChangeCheck);
  if (settingsCheckNowBtn) settingsCheckNowBtn.addEventListener('click', triggerManualChangeCheck);
  if (alertsGrantPermBtn) {
    alertsGrantPermBtn.addEventListener('click', () => {
      globalThis.AndroidBridge?.requestNotificationPermission?.();
    });
  }
  if (alertsClearBtn) {
    alertsClearBtn.addEventListener('click', () => {
      if (globalThis.AndroidBridge?.clearAlertHistory) {
        applyWatchState(globalThis.AndroidBridge.clearAlertHistory());
      }
    });
  }
  if (settingsTestPushBtn) {
    settingsTestPushBtn.addEventListener('click', () => {
      const res = globalThis.AndroidBridge?.sendTestNotification?.();
      if (alertsSettingsHint) {
        alertsSettingsHint.textContent = res === 'ok'
          ? 'Test-Benachrichtigung gesendet.'
          : 'Bitte Push-Berechtigung erlauben.';
      }
    });
  }

  refreshBtn.addEventListener('click', async () => {
    const res = await syncCatalog({ force: true });
    if (res?.ok && currentQuery) {
      displayShop(currentQuery, { recordRecent: false });
    }
  });

  openWebBtn.addEventListener('click', () => openExternal(currentFilterUrl));
  openAllResults.addEventListener('click', () => openExternal(currentFilterUrl));
  settingsBtn.addEventListener('click', () => showSettings(settingsView.classList.contains('hidden')));
  backBtn.addEventListener('click', () => showSettings(false));

  settingsRefreshBtn.addEventListener('click', async () => {
    settingsRefreshBtn.disabled = true;
    settingsStatus.textContent = 'Lade aktuelle Daten …';
    const res = await syncCatalog({ force: true });
    settingsRefreshBtn.disabled = false;
    settingsStatus.textContent = res?.ok
      ? `${res.count} Shops aktualisiert.`
      : 'Aktualisierung fehlgeschlagen – Cache bleibt aktiv.';
  });

  openFullSiteBtn.addEventListener('click', () => openExternal(currentFilterUrl));

  saveSettingsBtn.addEventListener('click', () => {
    settings = {
      cbPrefix: cbPrefixInput.value.trim(),
      enableLinkEnricher: enableLinkEnricherInput.checked
    };
    writeJson(STORAGE_KEYS.settings, settings);
    rebuildEnricher();
    if (globalThis.AndroidBridge?.updateWatchSettings && alertsEnabledInput && alertsIntervalSelect && alertsOnlyImprovementsInput) {
      applyWatchState(globalThis.AndroidBridge.updateWatchSettings(
        alertsEnabledInput.checked,
        Number(alertsIntervalSelect.value) || 3,
        alertsOnlyImprovementsInput.checked
      ));
    }
    settingsStatus.textContent = 'Gespeichert.';
    if (currentQuery) {
      displayShop(currentQuery, { recordRecent: false });
    }
  });

  globalThis.AndroidApp = {
    showShop(shopName) {
      showAlerts(false);
      displayShop(shopName);
    },
    openAlerts() {
      showAlerts(true);
    },
    onWatchStateUpdated(json) {
      applyWatchState(json);
    },
    onNotificationPermissionResult(granted) {
      watchState.notificationPermissionGranted = Boolean(granted);
      renderWatchUi();
    },
    onWatchCheckFinished(payloadJson) {
      if (alertsCheckNowBtn) {
        alertsCheckNowBtn.disabled = false;
        alertsCheckNowBtn.textContent = 'Prüfen';
      }
      if (settingsCheckNowBtn) settingsCheckNowBtn.disabled = false;
      const payload = parseWatchStateJson(payloadJson);
      if (payload?.state) {
        applyWatchState(payload.state);
      }
      if (alertsSettingsHint) {
        const changed = Number(payload?.changedShops || 0);
        const seeded = Number(payload?.seededCount || 0);
        alertsSettingsHint.textContent = changed > 0
          ? `${changed} Shop(s) mit Änderungen gefunden.`
          : seeded > 0
            ? `${seeded} Basisstände gespeichert.`
            : (payload?.status || 'Keine Änderungen.');
      }
    },
    focusSearch(prefill = '') {
      showAlerts(false);
      showSettings(false);
      if (prefill) {
        shopSearch.value = prefill;
        onSearchInput();
      } else {
        shopSearch.value = '';
        clearSearch.classList.add('hidden');
        hideSearchResults();
      }
      shopSearch.focus();
      if (globalThis.AndroidBridge?.showKeyboard) {
        globalThis.AndroidBridge.showKeyboard();
      }
    },
    handleBack() {
      if (!alertsView.classList.contains('hidden')) {
        showAlerts(false);
        return true;
      }
      if (!settingsView.classList.contains('hidden')) {
        showSettings(false);
        return true;
      }
      if (!searchResults.classList.contains('hidden')) {
        hideSearchResults();
        return true;
      }
      const pinned = cashbackCards.querySelectorAll('[data-pinned="1"]');
      if (pinned.length > 0) {
        pinned[pinned.length - 1].remove();
        return true;
      }
      if (!cardsPanel.classList.contains('hidden')) {
        showHome();
        return true;
      }
      return false;
    }
  };

  async function initApp() {
    rebuildEnricher();
    renderRecentChips();
    loadWatchStateFromBridge();
    updateCacheLabels();

    if (globalThis.AndroidBridge?.onAppReady) {
      globalThis.AndroidBridge.onAppReady();
    }

    const meta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
    const hasValidDb = Boolean(
      meta
      && meta.version === CACHE_VERSION
      && meta.count > 0
      && localStorage.getItem(STORAGE_KEYS.version) === CACHE_VERSION
      && cachedShopNames.length > 0
    );

    if (!hasValidDb) {
      const initGen = renderGeneration;
      if (!currentQuery && settingsView.classList.contains('hidden')) {
        loadingText.textContent = 'Shop-Liste wird erstmals geladen …';
        showSubView(loadingView);
      }
      await syncCatalog({ force: false });
      if (renderGeneration === initGen && !currentQuery && settingsView.classList.contains('hidden')) {
        showSubView(homeView);
      }
    } else if (!cacheUpdatedAt || (Date.now() - cacheUpdatedAt) >= BACKGROUND_REFRESH_AGE_MS) {
      syncCatalog({ force: false, silent: true }).catch(() => {});
    }
  }

  initApp();
})();
