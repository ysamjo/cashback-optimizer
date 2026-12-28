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

  const DEFAULT_SETTINGS = {
    cbPrefix: 'samsung',
    enableLinkEnricher: true
  };

  const ALLOWED_CARD_TAGS = new Set([
    'DIV', 'SPAN', 'A', 'BR', 'B', 'STRONG', 'I', 'EM', 'SMALL', 'SUP', 'SUB', 'UL', 'OL', 'LI', 'P'
  ]);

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
  const popularChips = document.getElementById('popularChips');
  const voucherChips = document.getElementById('voucherChips');
  const homeCacheMeta = document.getElementById('homeCacheMeta');
  const cardsPanel = document.getElementById('cardsPanel');
  const cashbackCards = document.getElementById('cashbackCards');
  const cashbackFooter = document.getElementById('cashbackFooter');
  const cashbackStatusNote = document.getElementById('cashbackStatusNote');
  const openAllResults = document.getElementById('openAllResults');
  const settingsView = document.getElementById('settingsView');
  const cbPrefixInput = document.getElementById('cbPrefix');
  const enableLinkEnricherInput = document.getElementById('enableLinkEnricher');
  const settingsCacheInfo = document.getElementById('settingsCacheInfo');
  const settingsRefreshBtn = document.getElementById('settingsRefreshBtn');
  const openFullSiteBtn = document.getElementById('openFullSiteBtn');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const settingsStatus = document.getElementById('settingsStatus');

  const NORMALIZE_SPECIAL = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };
  function normalize(value) {
    return String(value || '').toLowerCase().replace(/[äöüß]|[^a-z0-9]/g, (ch) => NORMALIZE_SPECIAL[ch] || '');
  }
  function unifyTag(value) {
    return globalThis.CashbackCardStore?.unifyTag
      ? globalThis.CashbackCardStore.unifyTag(value)
      : String(value || '').replace(/\s+/g, '').toUpperCase();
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
    if (!updatedAt) return 'noch nicht geladen';
    const minutes = Math.round((Date.now() - updatedAt) / 60000);
    if (minutes < 1) return 'gerade aktualisiert';
    if (minutes < 60) return `vor ${minutes} min aktualisiert`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `vor ${hours} h aktualisiert`;
    return `vor ${Math.round(hours / 24)} d aktualisiert`;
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

  function showSettings(open) {
    settingsView.classList.toggle('hidden', !open);
    mainView.classList.toggle('hidden', open);
    searchBar.classList.toggle('hidden', open);
    if (open) {
      hideSearchResults();
      cbPrefixInput.value = settings.cbPrefix || '';
      enableLinkEnricherInput.checked = Boolean(settings.enableLinkEnricher);
      settingsStatus.textContent = '';
      updateCacheLabels();
    }
  }

  function extractScrollTarget(onclickValue) {
    const match = String(onclickValue || '').match(/displayAndScroll\(\s*(['"])((?:\\.|(?!\1)[\s\S])*)\1\s*\)/);
    if (!match) return null;
    return match[2].replace(/\\(['"\\])/g, '$1').trim() || null;
  }

  function sanitizeNode(sourceNode, targetDoc) {
    if (sourceNode.nodeType === Node.TEXT_NODE) {
      return targetDoc.createTextNode(sourceNode.nodeValue || '');
    }
    if (sourceNode.nodeType !== Node.ELEMENT_NODE) return null;

    const tagName = sourceNode.tagName.toUpperCase();
    if (!ALLOWED_CARD_TAGS.has(tagName)) return null;

    const el = targetDoc.createElement(tagName.toLowerCase());
    const className = sourceNode.getAttribute('class');
    if (className) el.className = className;

    const title = sourceNode.getAttribute('title');
    if (title) el.setAttribute('title', title);

    if (tagName === 'A') {
      const rawHref = sourceNode.getAttribute('href');
      if (rawHref) {
        try {
          const parsed = new URL(rawHref, `https://${MAIN_DOMAIN}/`);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            el.href = parsed.href;
            el.target = '_blank';
            el.rel = 'noreferrer noopener';
            el.referrerPolicy = 'no-referrer';
          }
        } catch {}
      }
    }

    if (el.classList.contains('discountBanner')) {
      const scrollTarget = extractScrollTarget(sourceNode.getAttribute('onclick'));
      if (scrollTarget) el.dataset.scrollTarget = scrollTarget;
    }

    for (const child of sourceNode.childNodes) {
      const cleanChild = sanitizeNode(child, targetDoc);
      if (cleanChild) el.appendChild(cleanChild);
    }
    return el;
  }

  function sanitizeCardHtml(rawHtml, cardMeta) {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    const root = doc.body.querySelector('.shop-area, .voucher-area');
    if (!root) return null;
    const cleanRoot = sanitizeNode(root, document);
    if (!cleanRoot) return null;
    cleanRoot.classList.add('visible');
    if (cardMeta?.key) cleanRoot.dataset.cardKey = cardMeta.key;
    return cleanRoot;
  }

  function applyFolding(section) {
    const foldThreshold = 22;
    const visibleCount = 20;
    const children = Array.from(section.children);
    let currentType = null;
    let currentGroup = [];

    const foldGroup = (items) => {
      if (items.length <= foldThreshold) return;
      const numberMore = Math.ceil((items.length - visibleCount) / 2);
      const moreText = `${numberMore} mehr anzeigen ▼`;
      const lessText = 'Weniger anzeigen ▲';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'toggle-button';

      const leftLine = document.createElement('div');
      leftLine.className = 'line';
      const label = document.createElement('span');
      label.textContent = moreText;
      const rightLine = document.createElement('div');
      rightLine.className = 'line';
      toggle.append(leftLine, label, rightLine);

      let expanded = false;
      items.forEach((el, i) => {
        if (i >= visibleCount) el.classList.add('folded');
      });

      toggle.addEventListener('click', () => {
        expanded = !expanded;
        items.forEach((el, i) => {
          if (i >= visibleCount) el.classList.toggle('folded', !expanded);
        });
        label.textContent = expanded ? lessText : moreText;
      });

      items[items.length - 1].insertAdjacentElement('afterend', toggle);
    };

    for (const el of children) {
      if (el.classList.contains('type-area')) {
        if (currentType && currentGroup.length > 0) foldGroup(currentGroup);
        currentType = el;
        currentGroup = [];
      } else if (el.classList.contains('item-name') || el.classList.contains('item-value')) {
        currentGroup.push(el);
      }
    }
    if (currentType && currentGroup.length > 0) foldGroup(currentGroup);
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
    const trimmed = String(query || '').trim();
    if (!trimmed) return { keys: [], totalMatches: 0 };

    const unifiedQuery = unifyTag(trimmed);
    const normQuery = normalize(trimmed);
    const tokens = trimmed.toUpperCase().split(/\s+/).filter(Boolean);

    const scoreName = (name) => {
      const tag = unifyTag(name);
      const norm = normalize(name);
      if (tag === unifiedQuery || (normQuery && norm === normQuery)) return 0;
      if (tag.startsWith(unifiedQuery) || (normQuery && norm.startsWith(normQuery))) return 1;
      if (tokens.every((token) => tag.includes(token))) return 2;
      if (normQuery && norm.includes(normQuery)) return 3;
      return -1;
    };

    const shopMatches = [];
    for (const name of cachedShopNames) {
      const score = scoreName(name);
      if (score >= 0) shopMatches.push({ key: `shop:${unifyTag(name)}`, kind: 'shop', name, score });
    }

    const voucherMatches = [];
    for (const name of cachedVoucherNames) {
      const score = scoreName(name);
      if (score >= 0) voucherMatches.push({ key: `voucher:${unifyTag(name)}`, kind: 'voucher', name, score });
    }

    const exactVoucher = voucherMatches.some((item) => item.score === 0);
    const exactShop = shopMatches.some((item) => item.score === 0);
    const combined = exactVoucher && !exactShop
      ? [...voucherMatches, ...shopMatches]
      : [...shopMatches, ...voucherMatches];

    combined.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.kind !== b.kind) {
        if (exactVoucher && !exactShop) return a.kind === 'voucher' ? -1 : 1;
        return a.kind === 'shop' ? -1 : 1;
      }
      return a.name.localeCompare(b.name, 'de');
    });

    const seen = new Set();
    const keys = [];
    for (const item of combined) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      keys.push(item.key);
    }
    return { keys: keys.slice(0, MAX_DISPLAY_CARDS), totalMatches: keys.length };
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
    const qNorm = normalize(query);
    if (!qNorm) return [];
    const items = getSearchIndex();
    const starts = [];
    const contains = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.norm.startsWith(qNorm)) {
        starts.push(item);
        if (starts.length >= 15) break;
      } else if (contains.length < 15 && item.norm.includes(qNorm)) {
        contains.push(item);
      }
    }
    return [...starts, ...contains].slice(0, 15);
  }

  function appendHighlightedText(container, text, query) {
    const cleanQ = query.trim();
    if (!cleanQ) {
      container.textContent = text;
      return;
    }
    const lowerText = text.toLowerCase();
    const lowerQuery = cleanQ.toLowerCase();
    let cursor = 0;
    let idx = lowerText.indexOf(lowerQuery, cursor);
    while (idx !== -1) {
      if (idx > cursor) container.appendChild(document.createTextNode(text.slice(cursor, idx)));
      const mark = document.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = text.slice(idx, idx + cleanQ.length);
      container.appendChild(mark);
      cursor = idx + cleanQ.length;
      idx = lowerText.indexOf(lowerQuery, cursor);
    }
    if (cursor < text.length) container.appendChild(document.createTextNode(text.slice(cursor)));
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

  for (const container of [recentChips, popularChips, voucherChips]) {
    container.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (chip?.dataset?.shop) displayShop(chip.dataset.shop);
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
    settingsStatus.textContent = 'Gespeichert.';
    if (currentQuery) {
      displayShop(currentQuery, { recordRecent: false });
    }
  });

  globalThis.AndroidApp = {
    showShop(shopName) {
      displayShop(shopName);
    },
    focusSearch(prefill = '') {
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
