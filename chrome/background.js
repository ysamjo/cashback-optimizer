if (typeof importScripts === 'function') importScripts('card-store.js');

const MAIN_URL = 'https://cashback-optimizer.de/';
const DEFAULT_EXCLUDED_DOMAINS = [
  'bing.', 'duckduckgo.', 'kleinanzeigen.de',
  'copilot.microsoft.com/', 'mydealz.de', 'pepper.pl',
  'preisvergleich.', 'idealo.', 'brickmerge.de', 'amazon.',
  'netflix.com/watch', 'netflix.com/browse', 'kartenwelt.rewe.de',
  'kartenwelt.penny.de',
  'signin.ebay.', 'my.ebay.', 'cart.ebay.', 'accounts.ebay.', 'checkout.ebay.', 'secure.ebay.'
];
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

// Wird erhöht, wenn sich Extraktion oder Format der Shop-Liste ändert.
// Ein Versionswechsel verwirft den lokalen Cache, damit neue Shops sofort greifen.
const SHOP_CACHE_VERSION = '3';
const SHOP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Nach einem Fehltreffer wird höchstens alle 10 Minuten frisch nachgeladen.
const SHOP_REVALIDATE_COOLDOWN_MS = 10 * 60 * 1000;
// Eine neue Liste, die deutlich kürzer als der gespeicherte Stand ist, gilt als
// unvollständig. Dann bleibt der alte Stand aktiv und das Popup zeigt einen Hinweis.
const SHOP_LIST_MIN_RATIO = 0.5;
const SHOP_LIST_MIN_SAFE_COUNT = 20;

let namesPromise = null;
let inFlightFetch = null;
let inFlightFetchForced = false;
let shopNamesInMemory = null;
const badgeGenerations = new Map();

const NORMALIZE_SPECIAL = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };
function normalize(value) {
  return String(value || '').toLowerCase()
    .replace(/[äöüß]|[^a-z0-9]/g, (ch) => NORMALIZE_SPECIAL[ch] || '');
}

function normalizeShop(value) {
  return normalize(String(value || '').replace(/\.(de|com|eu|net|org|at|ch)$/i, ''));
}

function matchesDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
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
  for (const [domain, shop] of Object.entries(HOST_OVERRIDES)) {
    if (matchesDomain(host, domain)) return shop;
  }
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

function decodeHtml(value) {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'")
    .replace(/&auml;/g, 'ä').replace(/&ouml;/g, 'ö').replace(/&uuml;/g, 'ü')
    .replace(/&Auml;/g, 'Ä').replace(/&Ouml;/g, 'Ö').replace(/&Uuml;/g, 'Ü')
    .replace(/&szlig;/g, 'ß').replace(/&nbsp;/g, ' ')
    .trim();
}

function parseShopNames(html) {
  const names = [];
  const pattern = /class=["'][^"']*\bshop-area-header\b[^"']*\bfilter-tag\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi;
  for (const match of html.matchAll(pattern)) {
    const name = decodeHtml(match[1]);
    if (name) names.push(name);
  }
  return [...new Set(names)];
}

async function readStoredShopNames() {
  const cache = await chrome.storage.local.get(['cb_optimizer_names']);
  try {
    const names = JSON.parse(cache.cb_optimizer_names || '[]');
    if (Array.isArray(names)) return names;
  } catch {}
  return [];
}

async function readCachedShopNames() {
  const cache = await chrome.storage.local.get(['cb_optimizer_names', 'cb_optimizer_time', 'cb_optimizer_cache_version']);
  if (cache.cb_optimizer_cache_version !== SHOP_CACHE_VERSION) return null;
  if (!cache.cb_optimizer_names) return null;
  if (Date.now() - Number(cache.cb_optimizer_time || 0) >= SHOP_CACHE_TTL_MS) return null;
  try {
    const names = JSON.parse(cache.cb_optimizer_names);
    if (Array.isArray(names) && names.length > 0) return names;
  } catch {}
  return null;
}

async function fetchShopNames({ force = false } = {}) {
  if (inFlightFetch) {
    if (force && !inFlightFetchForced) {
      await inFlightFetch.catch(() => {});
      return fetchShopNames({ force: true });
    }
    return inFlightFetch;
  }
  inFlightFetchForced = Boolean(force);
  inFlightFetch = (async () => {
    const previous = await readStoredShopNames();
    const meta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
    const hasValidCards = Boolean(meta && meta.version === SHOP_CACHE_VERSION && meta.count > 0);
    const storedMeta = await chrome.storage.local.get(['cb_optimizer_etag', 'cb_optimizer_cache_version']);
    const storedEtag = (!force && previous.length > 0 && hasValidCards && storedMeta.cb_optimizer_cache_version === SHOP_CACHE_VERSION)
      ? String(storedMeta.cb_optimizer_etag || '')
      : '';

    const headers = storedEtag ? { 'If-None-Match': storedEtag } : undefined;
    const response = await fetch(MAIN_URL, {
      credentials: 'omit',
      cache: 'no-cache',
      ...(headers ? { headers } : {})
    });

    if (response.status === 304 && previous.length > 0 && hasValidCards) {
      const now = Date.now();
      await globalThis.CashbackCardStore?.touchMeta(now).catch(() => {});
      await chrome.storage.local.set({ cb_optimizer_time: String(now), cb_optimizer_incomplete: '' });
      shopNamesInMemory = previous;
      namesPromise = Promise.resolve(previous);
      return previous;
    }

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const parsed = globalThis.CashbackCardStore?.parseOptimizerHtml(html);
    const names = parsed?.shopNames?.length ? parsed.shopNames : parseShopNames(html);
    const voucherNames = parsed?.voucherNames || [];
    const cards = parsed?.cards || [];
    // Eine leere Antwort wird nicht gespeichert.
    if (names.length === 0) return names;
    if (previous.length >= SHOP_LIST_MIN_SAFE_COUNT && names.length < previous.length * SHOP_LIST_MIN_RATIO) {
      // Unvollständige Antwort: alten Stand behalten und im Popup warnen.
      await chrome.storage.local.set({
        cb_optimizer_incomplete: JSON.stringify({ found: names.length, expected: previous.length, time: Date.now() })
      });
      return previous;
    }
    const now = Date.now();
    if (cards.length > 0 && globalThis.CashbackCardStore?.saveCards) {
      await globalThis.CashbackCardStore.saveCards(cards, {
        version: SHOP_CACHE_VERSION,
        updatedAt: now,
        shopCount: names.length,
        voucherCount: voucherNames.length
      }).catch(() => {});
    }
    const newEtag = response.headers?.get('ETag') || '';
    await chrome.storage.local.set({
      cb_optimizer_names: JSON.stringify(names),
      cb_optimizer_vouchers: JSON.stringify(voucherNames),
      cb_optimizer_time: String(now),
      cb_optimizer_cache_version: SHOP_CACHE_VERSION,
      cb_optimizer_etag: newEtag,
      cb_optimizer_incomplete: ''
    });
    shopNamesInMemory = names;
    namesPromise = Promise.resolve(names);
    return names;
  })();

  try {
    return await inFlightFetch;
  } finally {
    inFlightFetch = null;
    inFlightFetchForced = false;
  }
}

async function getShopNames() {
  if (shopNamesInMemory) return shopNamesInMemory;
  if (!namesPromise) {
    namesPromise = (async () => {
      const cached = await readCachedShopNames();
      if (cached) return cached;
      return fetchShopNames();
    })()
      .then((names) => {
        shopNamesInMemory = names;
        return names;
      })
      .catch(() => {
        // Fehler nicht dauerhaft merken – der nächste Aufruf darf neu versuchen.
        namesPromise = null;
        return [];
      });
  }
  return namesPromise;
}

// Wird nur aufgerufen, wenn ein Host gegen die vorhandene Liste nicht erkannt wurde.
// Fängt neue Shops und unvollständig gespeicherte Listen ab, ohne die Seite zu belasten.
async function revalidateShopNames() {
  const state = await chrome.storage.local.get(['cb_optimizer_last_revalidate']);
  const lastRevalidateAt = Number(state.cb_optimizer_last_revalidate || 0);
  if (Date.now() - lastRevalidateAt < SHOP_REVALIDATE_COOLDOWN_MS) return shopNamesInMemory || [];
  await chrome.storage.local.set({ cb_optimizer_last_revalidate: String(Date.now()) });
  try {
    const names = await fetchShopNames();
    if (names.length > 0) {
      shopNamesInMemory = names;
      namesPromise = Promise.resolve(names);
    }
    return names;
  } catch {
    return shopNamesInMemory || [];
  }
}

async function clearShopNamesCache() {
  shopNamesInMemory = null;
  namesPromise = null;
  // Namen und Formatversion bleiben erhalten, damit eine unvollständige
  // Antwort erkannt und im Popup angezeigt werden kann.
  await chrome.storage.local.remove(['cb_optimizer_time', 'cb_optimizer_last_revalidate', 'cb_optimizer_etag']);
}

async function shopCacheInfo() {
  const cache = await chrome.storage.local.get(['cb_optimizer_names', 'cb_optimizer_time', 'cb_optimizer_cache_version']);
  let count = 0;
  try {
    const parsed = JSON.parse(cache.cb_optimizer_names || '[]');
    if (Array.isArray(parsed)) count = parsed.length;
  } catch {}
  const time = Number(cache.cb_optimizer_time || 0);
  const incomplete = await chrome.storage.local.get(['cb_optimizer_incomplete']);
  return {
    count,
    ageMs: time ? Date.now() - time : null,
    versionMatches: cache.cb_optimizer_cache_version === SHOP_CACHE_VERSION,
    incomplete: incomplete.cb_optimizer_incomplete || null
  };
}

async function getSettings() {
  const settings = await chrome.storage.sync.get({
    enabled: true,
    excludedDomains: DEFAULT_EXCLUDED_DOMAINS,
    extraExcludedDomains: []
  });
  settings.excludedDomains = [...new Set([
    ...(Array.isArray(settings.excludedDomains) ? settings.excludedDomains : DEFAULT_EXCLUDED_DOMAINS),
    ...(Array.isArray(settings.extraExcludedDomains) ? settings.extraExcludedDomains : [])
  ].map((entry) => String(entry).trim().toLowerCase()).filter(Boolean))];
  return settings;
}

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
  let parsed;
  try { parsed = new URL(url); } catch { return true; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return true;
  const host = parsed.hostname.toLowerCase();
  if (matchesDomain(host, 'store.google.com')) return false;
  if (/(^|\.)google\./i.test(host)) return true;
  const pathname = parsed.pathname.toLowerCase();
  return excludedDomains.some((entry) => matchesExclusion(entry, host, pathname));
}

async function setBadge(tabId, shop) {
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#b5964c' }),
    chrome.action.setBadgeText({ tabId, text: shop ? '€' : '' }),
    chrome.action.setTitle({ tabId, title: shop ? `${shop}: Cashback verfügbar` : 'Cashback-Optimizer' })
  ]);
}

async function updateBadgeForTab(tabId, url) {
  const generation = (badgeGenerations.get(tabId) || 0) + 1;
  badgeGenerations.set(tabId, generation);
  await setBadge(tabId, null).catch(() => {});
  const settings = await getSettings();
  if (!settings.enabled || isExcludedUrl(url, settings.excludedDomains)) return;

  const host = new URL(url).hostname.toLowerCase();
  const directShop = findShopByHost(host, []);
  let shop = directShop || findShopByHost(host, await getShopNames());
  if (!shop) {
    const fresh = await revalidateShopNames();
    if (fresh.length > 0) shop = findShopByHost(host, fresh);
  }
  if (generation !== badgeGenerations.get(tabId)) return;
  await setBadge(tabId, shop).catch(() => {});
}

async function refreshAllTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => tab.id !== undefined && tab.url
    ? updateBadgeForTab(tab.id, tab.url)
    : Promise.resolve()));
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'cashbackOptimizerShopInfo') {
    shopCacheInfo().then((info) => sendResponse({ ok: true, ...info }));
    return true;
  }

  if (message?.type === 'cashbackOptimizerEnsureCards') {
    (async () => {
      try {
        const meta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
        const hasValidCards = Boolean(
          meta
          && meta.version === SHOP_CACHE_VERSION
          && meta.count > 0
        );
        const isFresh = hasValidCards && (Date.now() - Number(meta.updatedAt || 0) < SHOP_CACHE_TTL_MS);

        if (!message.force && isFresh) {
          sendResponse({ ok: true, cached: true, count: meta.count, updatedAt: meta.updatedAt });
          return;
        }
        if (message.backgroundOnly && hasValidCards) {
          fetchShopNames().catch(() => {});
          sendResponse({ ok: true, cached: true, refreshing: true, count: meta.count, updatedAt: meta.updatedAt });
          return;
        }
        const names = await fetchShopNames({ force: Boolean(message.force) });
        const updatedMeta = await globalThis.CashbackCardStore?.getMeta().catch(() => null);
        sendResponse({
          ok: names.length > 0,
          cached: false,
          count: updatedMeta?.count || names.length,
          shopCount: names.length,
          updatedAt: updatedMeta?.updatedAt || Date.now()
        });
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message || error) });
      }
    })();
    return true;
  }

  if (message?.type === 'cashbackOptimizerRefreshNames') {
    (async () => {
      await clearShopNamesCache();
      try {
        const names = await fetchShopNames({ force: true });
        shopNamesInMemory = names;
        namesPromise = Promise.resolve(names);
        sendResponse({ ok: true, count: names.length });
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message || error) });
      }
    })();
    return true;
  }

  if (message?.type !== 'cashbackOptimizerFetch') return false;

  let url;
  try { url = new URL(message.url); }
  catch {
    sendResponse({ ok: false, error: 'Ungültige URL' });
    return false;
  }
  if (url.origin !== new URL(MAIN_URL).origin) {
    sendResponse({ ok: false, error: 'Domain nicht erlaubt' });
    return false;
  }
  fetch(url.href, { method: 'GET', credentials: 'omit', cache: message.cache || 'default' })
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      sendResponse({ ok: true, responseText: await response.text() });
    })
    .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading') setBadge(tabId, null).catch(() => {});
  if (changeInfo.url || changeInfo.status === 'complete') {
    updateBadgeForTab(tabId, changeInfo.url || tab.url).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId);
  if (tab.url) updateBadgeForTab(tabId, tab.url).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'sync') return;
  if (changes.enabled || changes.excludedDomains || changes.extraExcludedDomains) refreshAllTabs().catch(() => {});
});

const CONTEXT_MENU_SEARCH_ID = 'search_cashback';

function setupContextMenu() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_SEARCH_ID,
      title: 'Im Cashback-Optimizer nach „%s“ suchen',
      contexts: ['selection']
    }, () => {
      if (chrome.runtime.lastError) {}
    });
  });
}

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_SEARCH_ID) return;
  const selection = String(info.selectionText || '').trim();
  if (!selection) return;

  const targetUrl = `https://cashback-optimizer.de/?filter=${encodeURIComponent(selection)}`;
  if (tab && tab.id !== undefined) {
    chrome.tabs.create({ url: targetUrl, index: tab.index + 1 });
  } else {
    chrome.tabs.create({ url: targetUrl });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenu();
  getShopNames().catch(() => {});
  refreshAllTabs().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  setupContextMenu();
  getShopNames().catch(() => {});
  refreshAllTabs().catch(() => {});
});
