const MAIN_DOMAIN = 'cashback-optimizer.de';
const DEFAULT_EXCLUDED_DOMAINS = [
  'bing.', 'duckduckgo.', 'kleinanzeigen.de',
  'copilot.microsoft.com/', 'mydealz.de', 'pepper.pl',
  'preisvergleich.', 'idealo.', 'brickmerge.de', 'amazon.',
  'netflix.com/watch', 'netflix.com/browse', 'kartenwelt.rewe.de',
  'kartenwelt.penny.de',
  'signin.ebay.', 'my.ebay.', 'cart.ebay.', 'accounts.ebay.', 'checkout.ebay.', 'secure.ebay.'
];
const DEFAULTS = {
  enabled: true,
  cbPrefix: 'samsung',
  enableLinkEnricher: true,
  popupPrefetch: true,
  prefetchMode: 'idle',
  desktopIframePrefetch: true,
  displayMode: 'toolbar',
  excludedDomains: DEFAULT_EXCLUDED_DOMAINS
};
const HOST_OVERRIDES = {
  'store.google.com': 'Google Store',
  'netto-online.de': 'Netto MD',
  'baur.de': 'Baur',
  'g-star.com': 'G-Star RAW',
  'otto.de': 'Otto',
  'rossmann.de': 'Rossmann',
  'snipes.com': 'SNIPES',
  'store.steampowered.com': 'Steam',
  'booking.com': 'Booking.com'
};

// Muss mit background.js übereinstimmen: erzwingt einen Neuladen nach Codeänderungen.
const SHOP_CACHE_VERSION = '3';
const SHOP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Bei einem Fehltreffer wird nur im Hintergrund neu geladen, wenn die Liste älter als das hier ist.
const SHOP_REVALIDATE_MIN_AGE_MS = 30 * 60 * 1000;
// Stale-While-Revalidate: ab diesem Alter wird still im Hintergrund aktualisiert.
const CARD_BACKGROUND_REFRESH_AGE_MS = 60 * 60 * 1000;
const MAX_DISPLAY_CARDS = 25;

const ALLOWED_CARD_TAGS = new Set([
  'DIV', 'SPAN', 'A', 'BR', 'B', 'STRONG', 'I', 'EM', 'SMALL', 'SUP', 'SUB', 'UL', 'OL', 'LI', 'P'
]);

const elements = Object.fromEntries(Object.keys(DEFAULTS).map((id) => [id, document.getElementById(id)]));
const cashbackView = document.getElementById('cashbackView');
const settingsView = document.getElementById('settingsView');
const loadingView = document.getElementById('loading');
const unsupportedView = document.getElementById('unsupported');
const cashbackPanel = document.getElementById('cashbackPanel');
const cashbackCards = document.getElementById('cashbackCards');
const cashbackFooter = document.getElementById('cashbackFooter');
const cashbackStatusNote = document.getElementById('cashbackStatusNote');
const openAllResults = document.getElementById('openAllResults');
const status = document.getElementById('status');
const shopSearch = document.getElementById('shopSearch');
const clearSearch = document.getElementById('clearSearch');
const searchResults = document.getElementById('searchResults');
const popularChips = document.getElementById('popularChips');

let currentFilterUrl = `https://${MAIN_DOMAIN}/`;
let currentDisplayedQuery = null;
let currentSettings = { ...DEFAULTS };
let cachedShopNames = [];
let cachedVoucherNames = [];
let detectedShop = null;
let selectedSearchIndex = -1;
let renderGeneration = 0;
let activeEnricher = null;

const NORMALIZE_SPECIAL = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };
function normalize(value) {
  return String(value || '').toLowerCase().replace(/[äöüß]|[^a-z0-9]/g, (ch) => NORMALIZE_SPECIAL[ch] || '');
}
function normalizeShop(value) {
  return normalize(String(value || '').replace(/\.(de|com|eu|net|org|at|ch)$/i, ''));
}
function unifyTag(value) {
  return globalThis.CashbackCardStore?.unifyTag
    ? globalThis.CashbackCardStore.unifyTag(value)
    : String(value || '').replace(/\s+/g, '').toUpperCase();
}
function matchesDomain(host, domain) { return host === domain || host.endsWith(`.${domain}`); }
// Prüft einen Ausschlusseintrag an der Host-/Pfadgrenze:
//  - "mydealz.de" trifft die Domain und ihre Subdomains, nicht "notmydealz.de".
//  - "amazon." (Punkt am Ende) oder "signin.ebay." trifft nur ganze Host-Labels.
//  - "netflix.com/watch" trifft zusätzlich nur den Pfad "/watch" und darunter.
// Nur Host und Pfad zählen – Affiliate-Parameter wie ?utm_source=mydealz.de
// dürfen die Erkennung auf der Zielseite nicht abschalten.
function matchesExclusion(entry, host, pathname) {
  let raw = String(entry || '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[?#]/)[0];
  if (!raw) return false;
  const slash = raw.indexOf('/');
  const hostPart = slash >= 0 ? raw.slice(0, slash) : raw;
  const pathPart = slash >= 0 ? raw.slice(slash) : '';
  if (!hostPart) return false;

  if (!hostPart.includes('.') || hostPart.endsWith('.')) {
    const labels = hostPart.replace(/\.$/, '').split('.').filter(Boolean);
    const hostLabels = host.split('.');
    let hostMatch = false;
    for (let i = 0; i + labels.length <= hostLabels.length; i += 1) {
      if (labels.every((label, j) => hostLabels[i + j] === label)) { hostMatch = true; break; }
    }
    if (!hostMatch) return false;
  } else if (host !== hostPart && !host.endsWith(`.${hostPart}`)) {
    return false;
  }

  if (!pathPart || pathPart === '/') return true;
  const cleanPath = pathPart.length > 1 ? pathPart.replace(/\/$/, '') : pathPart;
  return pathname === cleanPath || pathname.startsWith(`${cleanPath}/`);
}

function isExcludedUrl(url, excludedDomains) {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (host === 'store.google.com' || host.endsWith('.store.google.com')) return false;
  if (/(^|\.)google\./i.test(host)) return true;
  const pathname = parsed.pathname.toLowerCase();
  return excludedDomains.some((entry) => matchesExclusion(entry, host, pathname));
}
function buildHostIndex(names) {
  const byName = new Map();
  const byKey = new Map();
  for (const name of names) {
    const normName = normalize(name);
    const normShop = normalizeShop(name);
    if (!byName.has(normName)) byName.set(normName, name);
    if (!byKey.has(normShop)) byKey.set(normShop, name);
    if (!byKey.has(normName)) byKey.set(normName, name);
  }
  return { byName, byKey };
}
let hostIndexCache = { names: null, index: null };
function findShopByHost(host, names) {
  for (const [domain, shop] of Object.entries(HOST_OVERRIDES)) if (matchesDomain(host, domain)) return shop;
  if (!names?.length) return null;
  if (hostIndexCache.names !== names) hostIndexCache = { names, index: buildHostIndex(names) };
  const index = hostIndexCache.index;
  const hostWithoutWww = host.replace(/^www\./, '');
  const directDomainMatch = index.byName.get(normalize(hostWithoutWww));
  if (directDomainMatch) return directDomainMatch;

  const segments = host.split('.').filter((part) => !['www', 'de', 'com', 'net', 'shop', 'online', 'at', 'ch'].includes(part));
  for (const segment of segments) {
    const match = index.byKey.get(normalize(segment));
    if (match) return match;
  }
  return null;
}

function parseJsonArray(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function readLocalCatalog() {
  const cache = await chrome.storage.local.get([
    'cb_optimizer_names',
    'cb_optimizer_vouchers',
    'cb_optimizer_time',
    'cb_optimizer_cache_version'
  ]);
  const versionOk = cache.cb_optimizer_cache_version === SHOP_CACHE_VERSION;
  const time = Number(cache.cb_optimizer_time || 0);
  const ageMs = time ? Date.now() - time : null;
  const names = parseJsonArray(cache.cb_optimizer_names);
  const vouchers = parseJsonArray(cache.cb_optimizer_vouchers);
  if (names.length > 0) cachedShopNames = names;
  if (vouchers.length > 0) cachedVoucherNames = vouchers;
  return {
    names,
    vouchers,
    ageMs,
    versionOk,
    fresh: versionOk && names.length > 0 && ageMs !== null && ageMs < SHOP_CACHE_TTL_MS
  };
}

async function ensureCatalogReady({ force = false, backgroundOnly = false } = {}) {
  const result = await chrome.runtime.sendMessage({
    type: 'cashbackOptimizerEnsureCards',
    force,
    backgroundOnly
  }).catch(() => null);
  if (result?.ok && !backgroundOnly) {
    await readLocalCatalog();
  }
  return result;
}

async function refreshShopNames() {
  cachedShopNames = [];
  cachedVoucherNames = [];
  const result = await chrome.runtime.sendMessage({ type: 'cashbackOptimizerRefreshNames' }).catch(() => null);
  if (!result?.ok) return null;
  const catalog = await readLocalCatalog();
  return catalog.names;
}

function rebuildEnricher() {
  if (!globalThis.__cashbackOptimizerEnricher?.createEnricher) {
    activeEnricher = null;
    return;
  }
  activeEnricher = globalThis.__cashbackOptimizerEnricher.createEnricher({
    cbPrefix: currentSettings.cbPrefix,
    onInternalFilter: (filterTerm) => {
      showLinkedTarget(filterTerm, { fallbackToSearch: true });
    },
    onScrollTarget: (targetName) => {
      showLinkedTarget(targetName, { fallbackToSearch: true });
    }
  });
}

function setLoadingText(text) {
  loadingView.textContent = '';
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  loadingView.append(spinner, document.createTextNode(text));
}

function showSettings(show) {
  transitionViews(show ? cashbackView : settingsView, show ? settingsView : cashbackView);
  if (show) renderShopCacheInfo();
}

function formatCacheAge(ms) {
  if (ms === null) return 'noch nicht geladen';
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return 'gerade geladen';
  if (minutes < 60) return `vor ${minutes} min geladen`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `vor ${hours} h geladen`;
  return `vor ${Math.round(hours / 24)} d geladen`;
}

async function renderShopCacheInfo() {
  const info = document.getElementById('shopCacheInfo');
  if (!info) return;
  const cache = await chrome.storage.local.get(['cb_optimizer_names', 'cb_optimizer_time', 'cb_optimizer_cache_version', 'cb_optimizer_incomplete']);
  const count = parseJsonArray(cache.cb_optimizer_names).length;
  if (cache.cb_optimizer_cache_version !== SHOP_CACHE_VERSION) {
    info.textContent = 'Format veraltet – bitte neu laden';
    return;
  }
  const age = cache.cb_optimizer_time ? Date.now() - Number(cache.cb_optimizer_time) : null;
  let warning = '';
  try {
    const incomplete = JSON.parse(cache.cb_optimizer_incomplete || 'null');
    if (incomplete && incomplete.expected) {
      warning = ` · Letzte Antwort wirkte unvollständig (${incomplete.found} statt ${incomplete.expected} Shops) – alter Stand bleibt aktiv.`;
    }
  } catch {}
  info.textContent = `${count} Shops · ${formatCacheAge(age)}${warning}`;
}

const transitionTimers = new Map();

function clearGroupTimers(groupKey, views) {
  const timers = transitionTimers.get(groupKey);
  if (timers) {
    clearTimeout(timers.leave);
    clearTimeout(timers.enter);
    transitionTimers.delete(groupKey);
  }
  for (const view of views) {
    view.classList.remove('view-leave', 'view-enter');
  }
}

function transitionViews(from, to, { immediate = false, groupKey = 'root', groupViews = [from, to] } = {}) {
  clearGroupTimers(groupKey, groupViews);

  if (immediate || from === to) {
    for (const view of groupViews) {
      if (view !== to) view.classList.add('hidden');
    }
    to.classList.remove('hidden');
    return;
  }

  if (from.classList.contains('hidden')) {
    for (const view of groupViews) {
      if (view !== to) view.classList.add('hidden');
    }
    to.classList.remove('hidden');
    return;
  }

  from.classList.add('view-leave');
  const timers = { leave: null, enter: null };
  timers.leave = setTimeout(() => {
    for (const view of groupViews) {
      view.classList.remove('view-leave', 'view-enter');
      if (view !== to) view.classList.add('hidden');
    }
    to.classList.remove('hidden');
    to.classList.add('view-enter');
    timers.enter = setTimeout(() => {
      to.classList.remove('view-enter');
      transitionTimers.delete(groupKey);
    }, 220);
  }, 110);
  transitionTimers.set(groupKey, timers);
}

const MAIN_SUB_VIEWS = [loadingView, unsupportedView, cashbackPanel];

function showMainSubView(target, { immediate = false } = {}) {
  const currentVisible = MAIN_SUB_VIEWS.find((view) => view !== target && !view.classList.contains('hidden'));
  if (currentVisible) {
    transitionViews(currentVisible, target, {
      immediate,
      groupKey: 'main',
      groupViews: MAIN_SUB_VIEWS
    });
    return;
  }
  clearGroupTimers('main', MAIN_SUB_VIEWS);
  for (const view of MAIN_SUB_VIEWS) {
    if (view !== target) view.classList.add('hidden');
  }
  target.classList.remove('hidden');
}

function renderSettings(settings) {
  for (const [key, value] of Object.entries(settings)) {
    const element = elements[key];
    if (!element) continue;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else if (key === 'excludedDomains') element.value = (value || []).join('\n');
    else element.value = value ?? '';
  }
  updateSettingsState();
}
function updateSettingsState() {
  elements.prefetchMode.disabled = !elements.popupPrefetch.checked;
  elements.desktopIframePrefetch.disabled = !elements.popupPrefetch.checked || elements.prefetchMode.value === 'click';
}
function readSettings() {
  return {
    enabled: elements.enabled.checked,
    cbPrefix: elements.cbPrefix.value.trim(),
    enableLinkEnricher: elements.enableLinkEnricher.checked,
    popupPrefetch: elements.popupPrefetch.checked,
    prefetchMode: elements.prefetchMode.value,
    desktopIframePrefetch: elements.desktopIframePrefetch.checked,
    displayMode: elements.displayMode.value,
    excludedDomains: elements.excludedDomains.value.split(/\r?\n/).map((value) => value.trim().toLowerCase()).filter(Boolean)
  };
}
async function openCurrentUrl() { await chrome.tabs.create({ url: currentFilterUrl }); }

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
  if (!ALLOWED_CARD_TAGS.has(tagName)) {
    // Keine aktiven/gefährlichen Elemente übernehmen.
    return null;
  }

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
    if (scrollTarget) {
      el.dataset.scrollTarget = scrollTarget;
    }
  }

  for (const child of sourceNode.childNodes) {
    const cleanChild = sanitizeNode(child, targetDoc);
    if (cleanChild) el.appendChild(cleanChild);
  }
  return el;
}

function sanitizeCardHtml(rawHtml, cardMeta) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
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

function wireCardInteractions(cardEl) {
  if (currentSettings.enableLinkEnricher && activeEnricher) {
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

const REQUIRED_HOST_ORIGINS = [
  `https://${MAIN_DOMAIN}/*`,
  `https://*.${MAIN_DOMAIN}/*`
];

async function hasOptimizerHostPermission() {
  if (!chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ origins: REQUIRED_HOST_ORIGINS });
  } catch {
    return true;
  }
}

function renderEmptyCardState(title, detail, { showRetry = false, needsPermission = false } = {}) {
  cashbackCards.textContent = '';
  const box = document.createElement('div');
  box.className = 'cards-empty';

  const heading = document.createElement('strong');
  heading.textContent = title;
  const text = document.createElement('span');
  text.textContent = detail;

  const actions = document.createElement('div');
  actions.className = 'cards-empty-actions';

  if (needsPermission && chrome.permissions?.request) {
    const grantBtn = document.createElement('button');
    grantBtn.type = 'button';
    grantBtn.textContent = 'Zugriff erlauben';
    grantBtn.addEventListener('click', () => {
      chrome.permissions.request({ origins: REQUIRED_HOST_ORIGINS })
        .then((granted) => {
          if (granted && currentDisplayedQuery) {
            displayShop(currentDisplayedQuery, { forceRefresh: true });
          }
        })
        .catch(() => {});
    });
    actions.appendChild(grantBtn);
  } else if (showRetry) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.textContent = 'Erneut versuchen';
    retryBtn.addEventListener('click', () => {
      if (currentDisplayedQuery) displayShop(currentDisplayedQuery, { forceRefresh: true });
    });
    actions.appendChild(retryBtn);
  }

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.textContent = 'Im Tab öffnen ↗';
  openBtn.addEventListener('click', openCurrentUrl);
  actions.appendChild(openBtn);

  box.append(heading, text, actions);
  cashbackCards.appendChild(box);
  cashbackFooter.classList.add('hidden');
}

function renderCardsIntoPanel(cards, totalMatches) {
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

  const existing = cashbackCards.querySelector(`[data-card-key="voucher:${CSS.escape(tag)}"], [data-card-key="shop:${CSS.escape(tag)}"]`);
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
      applyFolding(el);
      cashbackCards.appendChild(el);
      wireCardInteractions(el);
      const header = el.querySelector('.voucher-area-header, .shop-area-header');
      if (header) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'card-close-btn';
        closeBtn.title = 'Eingeblendete Karte schließen';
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

async function displayShop(shopName, { immediate = false, forceRefresh = false } = {}) {
  const generation = ++renderGeneration;
  currentDisplayedQuery = shopName;
  currentFilterUrl = `https://${MAIN_DOMAIN}/?filter=${encodeURIComponent(shopName)}`;
  document.getElementById('openTab').classList.remove('hidden');
  shopSearch.value = shopName;
  if (document.activeElement === shopSearch) {
    shopSearch.blur();
  }
  clearSearch.classList.remove('hidden');
  hideSearchResults();

  let { keys, totalMatches } = findMatchingCardKeys(shopName);
  let cards = !forceRefresh && keys.length > 0
    ? await globalThis.CashbackCardStore?.getCardsByKeys(keys).catch(() => [])
    : [];

  if (generation !== renderGeneration) return;

  if (!cards || cards.length === 0) {
    // Kaltstart, Upgrade oder Cache noch leer → einmalig über Background nachladen.
    setLoadingText('Cashback-Daten werden geladen …');
    showMainSubView(loadingView, { immediate });

    const ensured = await ensureCatalogReady({ force: forceRefresh });
    if (generation !== renderGeneration) return;

    if (ensured?.ok) {
      ({ keys, totalMatches } = findMatchingCardKeys(shopName));
      if (keys.length === 0) {
        const directTag = unifyTag(shopName);
        keys = [`shop:${directTag}`, `voucher:${directTag}`];
        totalMatches = 1;
      }
      cards = await globalThis.CashbackCardStore?.getCardsByKeys(keys).catch(() => []);
      if (generation !== renderGeneration) return;
    }
  }

  if (!cards || cards.length === 0) {
    const hasPermission = await hasOptimizerHostPermission();
    if (generation !== renderGeneration) return;
    showMainSubView(cashbackPanel, { immediate });
    if (!hasPermission) {
      renderEmptyCardState(
        'Zugriff auf cashback-optimizer.de fehlt.',
        'In Firefox müssen Host-Berechtigungen für Manifest-V3-Erweiterungen einmalig bestätigt werden.',
        { needsPermission: true }
      );
    } else {
      renderEmptyCardState(
        `Kein Eintrag für „${shopName}“ gefunden.`,
        'Die Shop-Liste konnte nicht geladen werden oder enthält keinen passenden Eintrag.',
        { showRetry: true }
      );
    }
    return;
  }

  showMainSubView(cashbackPanel, { immediate });
  renderCardsIntoPanel(cards, totalMatches);

  // Stale-While-Revalidate: bei älterem Cache still im Hintergrund aktualisieren.
  const meta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
  const metaAge = meta?.updatedAt ? Date.now() - Number(meta.updatedAt) : null;
  if (metaAge === null || metaAge >= CARD_BACKGROUND_REFRESH_AGE_MS) {
    ensureCatalogReady({ backgroundOnly: true }).catch(() => {});
  }
}

let normalizedSearchItems = [];
let normalizedSearchSource = { shops: null, vouchers: null };
function getSearchIndex() {
  if (
    normalizedSearchSource.shops !== cachedShopNames
    || normalizedSearchSource.vouchers !== cachedVoucherNames
  ) {
    normalizedSearchSource = { shops: cachedShopNames, vouchers: cachedVoucherNames };
    normalizedSearchItems = [
      ...cachedShopNames.map((name) => ({ name, kind: 'shop', norm: normalize(name) })),
      ...cachedVoucherNames.map((name) => ({ name, kind: 'voucher', norm: normalize(name) }))
    ];
  }
  return normalizedSearchItems;
}

function filterShops(query) {
  const qNorm = normalize(query);
  if (!qNorm) return [];
  const items = getSearchIndex();
  const starts = [];
  const contains = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.norm.startsWith(qNorm)) {
      starts.push(item);
      if (starts.length >= 10) break;
    } else if (contains.length < 10 && item.norm.includes(qNorm)) {
      contains.push(item);
    }
  }
  return [...starts, ...contains].slice(0, 10);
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
  selectedSearchIndex = -1;
  searchResults.textContent = '';
  if (!matches.length) {
    const empty = document.createElement('div');
    empty.className = 'search-empty-hint';
    empty.textContent = 'Kein passender Shop gefunden';
    searchResults.appendChild(empty);
    searchResults.classList.remove('hidden');
    return;
  }

  matches.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'search-result-item';
    row.setAttribute('role', 'option');
    row.dataset.shop = item.name;
    row.dataset.index = String(index);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'search-result-name';
    appendHighlightedText(nameSpan, item.name, query);

    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'search-result-badge';
    badgeSpan.textContent = item.kind === 'voucher' ? 'Gutschein →' : 'Cashback →';

    row.append(nameSpan, badgeSpan);
    searchResults.appendChild(row);
  });
  searchResults.classList.remove('hidden');
}

function hideSearchResults() {
  searchResults.classList.add('hidden');
  searchResults.textContent = '';
  selectedSearchIndex = -1;
}

function updateSelectedResult(items) {
  items.forEach((item, i) => {
    if (i === selectedSearchIndex) {
      item.classList.add('selected');
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('selected');
    }
  });
}

function onSearchInput() {
  const query = shopSearch.value.trim();
  if (!query) {
    clearSearch.classList.add('hidden');
    hideSearchResults();
    return;
  }
  clearSearch.classList.remove('hidden');
  const matches = filterShops(query);
  renderSearchResults(matches, query);
}

searchResults.addEventListener('click', (e) => {
  const item = e.target.closest('.search-result-item');
  if (!item) return;
  const shop = item.dataset.shop;
  if (shop) displayShop(shop);
});

clearSearch.addEventListener('click', () => {
  shopSearch.value = '';
  clearSearch.classList.add('hidden');
  hideSearchResults();
  if (detectedShop) {
    displayShop(detectedShop);
  } else {
    document.getElementById('openTab').classList.add('hidden');
    currentDisplayedQuery = null;
    currentFilterUrl = `https://${MAIN_DOMAIN}/`;
    if (!cashbackPanel.classList.contains('hidden')) showMainSubView(unsupportedView);
    shopSearch.focus();
  }
});

shopSearch.addEventListener('input', onSearchInput);
shopSearch.addEventListener('keydown', (e) => {
  const items = searchResults.querySelectorAll('.search-result-item');
  if (!items.length) {
    if (e.key === 'Enter') {
      const q = shopSearch.value.trim();
      if (q) displayShop(q);
    }
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectedSearchIndex = (selectedSearchIndex + 1) % items.length;
    updateSelectedResult(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectedSearchIndex = (selectedSearchIndex - 1 + items.length) % items.length;
    updateSelectedResult(items);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const targetItem = selectedSearchIndex >= 0 ? items[selectedSearchIndex] : items[0];
    if (targetItem && targetItem.dataset.shop) {
      displayShop(targetItem.dataset.shop);
    } else if (shopSearch.value.trim()) {
      displayShop(shopSearch.value.trim());
    }
  } else if (e.key === 'Escape') {
    hideSearchResults();
  }
});

document.addEventListener('click', (e) => {
  if (!shopSearch.contains(e.target) && !searchResults.contains(e.target)) {
    hideSearchResults();
  }
});

if (popularChips) {
  popularChips.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip && chip.dataset.shop) displayShop(chip.dataset.shop);
  });
}

function focusSearchInput() {
  requestAnimationFrame(() => {
    if (!detectedShop) {
      shopSearch.focus();
      setTimeout(() => {
        if (!detectedShop && document.activeElement !== shopSearch) {
          shopSearch.focus();
        }
      }, 50);
    }
  });
}

// Sofortige Fokussierung des Suchfelds, wenn kein '€'-Symbol an der Erweiterung angezeigt wird
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (tab?.id !== undefined) {
    chrome.action.getBadgeText({ tabId: tab.id }).then((badgeText) => {
      if (!badgeText || badgeText !== '€') {
        focusSearchInput();
      }
    }).catch(() => focusSearchInput());
  } else {
    focusSearchInput();
  }
}).catch(() => {});

async function loadCashback() {
  const [settings, tabs, catalog] = await Promise.all([
    chrome.storage.sync.get({ ...DEFAULTS, extraExcludedDomains: [] }),
    chrome.tabs.query({ active: true, currentWindow: true }),
    readLocalCatalog()
  ]);

  settings.excludedDomains = [...new Set([
    ...(Array.isArray(settings.excludedDomains) ? settings.excludedDomains : DEFAULT_EXCLUDED_DOMAINS),
    ...(Array.isArray(settings.extraExcludedDomains) ? settings.extraExcludedDomains : [])
  ])];
  currentSettings = settings;
  rebuildEnricher();
  renderSettings(settings);

  if (!settings.enabled) {
    document.querySelector('#unsupported strong').textContent = 'Die Erweiterung ist deaktiviert.';
    showMainSubView(unsupportedView, { immediate: true });
    focusSearchInput();
    return;
  }

  const [tab] = tabs;
  try {
    if (!tab?.url) {
      showMainSubView(unsupportedView, { immediate: true });
      focusSearchInput();
      if (!catalog.fresh) ensureCatalogReady({ backgroundOnly: catalog.names.length > 0 }).catch(() => {});
      return;
    }

    const parsedTabUrl = new URL(tab.url);
    if (!['http:', 'https:'].includes(parsedTabUrl.protocol)) {
      showMainSubView(unsupportedView, { immediate: true });
      focusSearchInput();
      if (!catalog.fresh) ensureCatalogReady({ backgroundOnly: catalog.names.length > 0 }).catch(() => {});
      return;
    }

    if (isExcludedUrl(tab.url, settings.excludedDomains)) {
      document.querySelector('#unsupported strong').textContent = 'Diese Seite ist ausgeschlossen.';
      showMainSubView(unsupportedView, { immediate: true });
      focusSearchInput();
      if (!catalog.fresh) ensureCatalogReady({ backgroundOnly: catalog.names.length > 0 }).catch(() => {});
      return;
    }

    const host = parsedTabUrl.hostname.toLowerCase();
    // 1. HOST_OVERRIDES und lokalen Cache sofort prüfen (0 ms Netzwerk).
    let shop = findShopByHost(host, catalog.names);
    if (shop) {
      detectedShop = shop;
      await displayShop(shop, { immediate: true });
      return;
    }

    // 2. Kein Treffer im Cache: Suchfeld sofort anzeigen, nicht auf 1,6-MB-Download blockieren.
    showMainSubView(unsupportedView, { immediate: true });
    focusSearchInput();

    // 3. Falls Liste fehlt oder älter als 30 Min.: still im Hintergrund nachladen und ggf. nachreichen.
    if (!catalog.fresh || catalog.ageMs === null || catalog.ageMs > SHOP_REVALIDATE_MIN_AGE_MS) {
      const refreshed = await ensureCatalogReady({ force: catalog.ageMs === null || catalog.ageMs > SHOP_REVALIDATE_MIN_AGE_MS });
      if (refreshed?.ok && !shopSearch.value.trim() && settingsView.classList.contains('hidden')) {
        const lateShop = findShopByHost(host, cachedShopNames);
        if (lateShop) {
          detectedShop = lateShop;
          await displayShop(lateShop);
        }
      }
    }
  } catch {
    showMainSubView(unsupportedView, { immediate: true });
    focusSearchInput();
  }
}

document.getElementById('settingsButton').addEventListener('click', () => showSettings(true));
document.getElementById('backButton').addEventListener('click', () => showSettings(false));
document.getElementById('refreshShops').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  status.textContent = 'Lade Shop-Liste …';
  const names = await refreshShopNames();
  button.disabled = false;
  await renderShopCacheInfo();
  if (!names?.length) {
    status.textContent = 'Shop-Liste konnte nicht geladen werden.';
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) {
    status.textContent = `${names.length} Shops geladen.`;
    return;
  }
  const settings = await chrome.storage.sync.get({ ...DEFAULTS, extraExcludedDomains: [] });
  const excluded = [...new Set([
    ...(Array.isArray(settings.excludedDomains) ? settings.excludedDomains : DEFAULT_EXCLUDED_DOMAINS),
    ...(Array.isArray(settings.extraExcludedDomains) ? settings.extraExcludedDomains : [])
  ])];
  let shop = null;
  try {
    if (isExcludedUrl(tab.url, excluded)) {
      status.textContent = `${names.length} Shops geladen – diese Seite ist ausgeschlossen.`;
      return;
    }
    shop = findShopByHost(new URL(tab.url).hostname.toLowerCase(), names);
  } catch {
    status.textContent = `${names.length} Shops geladen.`;
    return;
  }
  if (shop) {
    detectedShop = shop;
    showSettings(false);
    displayShop(shop);
  } else {
    status.textContent = `${names.length} Shops geladen – für diese Seite ist keiner dabei.`;
  }
});
document.getElementById('openMain').addEventListener('click', openCurrentUrl);
document.getElementById('openTab').addEventListener('click', openCurrentUrl);
openAllResults.addEventListener('click', openCurrentUrl);
document.getElementById('save').addEventListener('click', async () => {
  const updated = readSettings();
  await chrome.storage.sync.set(updated);
  await chrome.storage.sync.remove('extraExcludedDomains');
  currentSettings = updated;
  rebuildEnricher();
  if (currentDisplayedQuery) {
    displayShop(currentDisplayedQuery, { immediate: true });
  }
  status.textContent = 'Gespeichert – offene Seiten neu laden.';
});
document.getElementById('reset').addEventListener('click', () => {
  renderSettings(DEFAULTS);
  status.textContent = 'Standardwerte eingesetzt – noch speichern.';
});
elements.popupPrefetch.addEventListener('change', updateSettingsState);
elements.prefetchMode.addEventListener('change', updateSettingsState);
loadCashback();
