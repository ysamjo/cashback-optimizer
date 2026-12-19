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
const SHOP_CACHE_VERSION = '2';
const SHOP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Bei einem Fehltreffer wird nur neu geladen, wenn die Liste älter als das hier ist.
const SHOP_REVALIDATE_MIN_AGE_MS = 30 * 60 * 1000;
// Muss mit background.js übereinstimmen: kürzere Listen gelten als unvollständig.
const SHOP_LIST_MIN_RATIO = 0.5;
const SHOP_LIST_MIN_SAFE_COUNT = 20;

const elements = Object.fromEntries(Object.keys(DEFAULTS).map((id) => [id, document.getElementById(id)]));
const cashbackView = document.getElementById('cashbackView');
const settingsView = document.getElementById('settingsView');
const status = document.getElementById('status');
const shopSearch = document.getElementById('shopSearch');
const clearSearch = document.getElementById('clearSearch');
const searchResults = document.getElementById('searchResults');
const popularChips = document.getElementById('popularChips');

let currentFilterUrl = `https://${MAIN_DOMAIN}/`;
let cachedShopNames = [];
let detectedShop = null;
let selectedSearchIndex = -1;

const NORMALIZE_SPECIAL = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };
function normalize(value) {
  return String(value || '').toLowerCase().replace(/[äöüß]|[^a-z0-9]/g, (ch) => NORMALIZE_SPECIAL[ch] || '');
}
function normalizeShop(value) {
  return normalize(String(value || '').replace(/\.(de|com|eu|net|org|at|ch)$/i, ''));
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
async function requestText(url) {
  const result = await chrome.runtime.sendMessage({ type: 'cashbackOptimizerFetch', url });
  if (!result?.ok) throw new Error(result?.error || 'Abruf fehlgeschlagen');
  return result.responseText;
}
async function fetchShopNames() {
  const html = await requestText(`https://${MAIN_DOMAIN}/`);
  const pattern = /class=["'][^"']*\bshop-area-header\b[^"']*\bfilter-tag\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi;
  const names = [];
  for (const match of html.matchAll(pattern)) {
    const clean = match[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").trim();
    if (clean) names.push(clean);
  }
  const uniqueNames = [...new Set(names)];
  if (uniqueNames.length === 0) return uniqueNames;
  let previous = [];
  try {
    const stored = await chrome.storage.local.get(['cb_optimizer_names']);
    const parsed = JSON.parse(stored.cb_optimizer_names || '[]');
    if (Array.isArray(parsed)) previous = parsed;
  } catch {}
  if (previous.length >= SHOP_LIST_MIN_SAFE_COUNT && uniqueNames.length < previous.length * SHOP_LIST_MIN_RATIO) {
    // Unvollständige Antwort: alten Stand behalten und in den Einstellungen warnen.
    await chrome.storage.local.set({
      cb_optimizer_incomplete: JSON.stringify({ found: uniqueNames.length, expected: previous.length, time: Date.now() })
    });
    cachedShopNames = previous;
    return previous;
  }
  cachedShopNames = uniqueNames;
  await chrome.storage.local.set({
    cb_optimizer_names: JSON.stringify(uniqueNames),
    cb_optimizer_time: String(Date.now()),
    cb_optimizer_cache_version: SHOP_CACHE_VERSION,
    cb_optimizer_incomplete: ''
  });
  return uniqueNames;
}

async function getShopNames({ force = false } = {}) {
  if (!force && cachedShopNames.length > 0) return cachedShopNames;
  if (!force) {
    const cache = await chrome.storage.local.get(['cb_optimizer_names', 'cb_optimizer_time', 'cb_optimizer_cache_version']);
    const fresh = cache.cb_optimizer_cache_version === SHOP_CACHE_VERSION
      && cache.cb_optimizer_names
      && Date.now() - Number(cache.cb_optimizer_time || 0) < SHOP_CACHE_TTL_MS;
    if (fresh) {
      try {
        const names = JSON.parse(cache.cb_optimizer_names);
        if (Array.isArray(names) && names.length > 0) {
          cachedShopNames = names;
          return names;
        }
      } catch {}
    }
  }
  return fetchShopNames();
}

async function shopCacheAgeMs() {
  const cache = await chrome.storage.local.get(['cb_optimizer_time']);
  const time = Number(cache.cb_optimizer_time || 0);
  return time ? Date.now() - time : null;
}

async function refreshShopNames() {
  cachedShopNames = [];
  const result = await chrome.runtime.sendMessage({ type: 'cashbackOptimizerRefreshNames' }).catch(() => null);
  if (!result?.ok) return null;
  return getShopNames();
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
  let count = 0;
  try {
    const parsed = JSON.parse(cache.cb_optimizer_names || '[]');
    if (Array.isArray(parsed)) count = parsed.length;
  } catch {}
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
function transitionViews(from, to) {
  if (from.classList.contains('hidden') || !to.classList.contains('hidden')) return;
  from.classList.add('view-leave');
  setTimeout(() => {
    from.classList.add('hidden');
    from.classList.remove('view-leave');
    to.classList.remove('hidden');
    to.classList.add('view-enter');
    setTimeout(() => to.classList.remove('view-enter'), 220);
  }, 110);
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

function displayShop(shopName) {
  currentFilterUrl = `https://${MAIN_DOMAIN}/?filter=${encodeURIComponent(shopName)}`;
  document.getElementById('cashbackFrame').src = currentFilterUrl;
  document.getElementById('openTab').classList.remove('hidden');
  shopSearch.value = shopName;
  if (document.activeElement === shopSearch) {
    shopSearch.blur();
  }
  clearSearch.classList.remove('hidden');
  hideSearchResults();

  const loading = document.getElementById('loading');
  const unsupported = document.getElementById('unsupported');
  const panel = document.getElementById('cashbackPanel');
  if (!loading.classList.contains('hidden')) transitionViews(loading, panel);
  else if (!unsupported.classList.contains('hidden')) transitionViews(unsupported, panel);
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let normalizedShopNames = [];
let normalizedShopNamesSource = null;
function filterShops(query) {
  const qNorm = normalize(query);
  if (!qNorm) return [];
  if (normalizedShopNamesSource !== cachedShopNames || normalizedShopNames.length !== cachedShopNames.length) {
    normalizedShopNamesSource = cachedShopNames;
    normalizedShopNames = cachedShopNames.map(normalize);
  }
  const starts = [];
  const contains = [];
  for (let i = 0; i < cachedShopNames.length; i++) {
    const name = cachedShopNames[i];
    const nNorm = normalizedShopNames[i];
    if (nNorm.startsWith(qNorm)) starts.push(name);
    else if (nNorm.includes(qNorm)) contains.push(name);
    if (starts.length + contains.length >= 10) break;
  }
  return [...starts, ...contains].slice(0, 10);
}

function highlightMatch(text, query) {
  const cleanQ = query.trim();
  if (!cleanQ) return text;
  const regex = new RegExp(`(${escapeRegex(cleanQ)})`, 'gi');
  return text.replace(regex, '<mark class="search-highlight">$1</mark>');
}

function renderSearchResults(matches, query) {
  selectedSearchIndex = -1;
  if (!matches.length) {
    searchResults.innerHTML = '<div class="search-empty-hint">Kein passender Shop gefunden</div>';
    searchResults.classList.remove('hidden');
    return;
  }
  searchResults.innerHTML = matches.map((shop, i) => `
    <div class="search-result-item" role="option" data-shop="${shop}" data-index="${i}">
      <span class="search-result-name">${highlightMatch(shop, query)}</span>
      <span class="search-result-badge">Cashback →</span>
    </div>
  `).join('');
  searchResults.classList.remove('hidden');
}

function hideSearchResults() {
  searchResults.classList.add('hidden');
  searchResults.innerHTML = '';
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
    const panel = document.getElementById('cashbackPanel');
    const unsupported = document.getElementById('unsupported');
    document.getElementById('openTab').classList.add('hidden');
    currentFilterUrl = `https://${MAIN_DOMAIN}/`;
    if (!panel.classList.contains('hidden')) transitionViews(panel, unsupported);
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
  const settings = await chrome.storage.sync.get({ ...DEFAULTS, extraExcludedDomains: [] });
  settings.excludedDomains = [...new Set([
    ...(Array.isArray(settings.excludedDomains) ? settings.excludedDomains : DEFAULT_EXCLUDED_DOMAINS),
    ...(Array.isArray(settings.extraExcludedDomains) ? settings.extraExcludedDomains : [])
  ])];
  renderSettings(settings);
  if (!settings.enabled) {
    document.querySelector('#unsupported strong').textContent = 'Die Erweiterung ist deaktiviert.';
    transitionViews(document.getElementById('loading'), document.getElementById('unsupported'));
    focusSearchInput();
    return;
  }
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const allShopNames = await getShopNames();
    if (isExcludedUrl(tab.url, settings.excludedDomains)) {
      document.querySelector('#unsupported strong').textContent = 'Diese Seite ist ausgeschlossen.';
      transitionViews(document.getElementById('loading'), document.getElementById('unsupported'));
      focusSearchInput();
      return;
    }
    const host = new URL(tab.url).hostname.toLowerCase();
    let shop = findShopByHost(host, allShopNames);
    if (!shop) {
      // Einmal frisch nachladen: fängt neue Shops und unvollständig gespeicherte Listen ab.
      const age = await shopCacheAgeMs();
      if (age === null || age > SHOP_REVALIDATE_MIN_AGE_MS) {
        const refreshed = await getShopNames({ force: true }).catch(() => []);
        if (refreshed.length !== allShopNames.length) shop = findShopByHost(host, refreshed);
      }
    }
    if (!shop) {
      transitionViews(document.getElementById('loading'), document.getElementById('unsupported'));
      focusSearchInput();
      return;
    }
    detectedShop = shop;
    displayShop(shop);
  } catch {
    transitionViews(document.getElementById('loading'), document.getElementById('unsupported'));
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
document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.sync.set(readSettings());
  await chrome.storage.sync.remove('extraExcludedDomains');
  status.textContent = 'Gespeichert – offene Seiten neu laden.';
});
document.getElementById('reset').addEventListener('click', () => {
  renderSettings(DEFAULTS);
  status.textContent = 'Standardwerte eingesetzt – noch speichern.';
});
elements.popupPrefetch.addEventListener('change', updateSettingsState);
elements.prefetchMode.addEventListener('change', updateSettingsState);
loadCashback();

