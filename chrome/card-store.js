// IndexedDB-Speicher und HTML-Parser für einzelne Shop- und Gutschein-Karten
// von cashback-optimizer.de. Wird sowohl im Service Worker (background.js) als
// auch im Popup (popup.js) geladen.
(() => {
  'use strict';

  const DB_NAME = 'cb_optimizer_cards_db';
  const DB_VERSION = 1;
  const CARDS_STORE = 'cards';
  const META_STORE = 'meta';

  let dbPromise = null;

  function unifyTag(text) {
    return String(text || '').replace(/\s+/g, '').toUpperCase();
  }

  const NAMED_ENTITIES = {
    amp: '&',
    quot: '"',
    apos: "'",
    lt: '<',
    gt: '>',
    nbsp: ' ',
    auml: 'ä',
    ouml: 'ö',
    uuml: 'ü',
    Auml: 'Ä',
    Ouml: 'Ö',
    Uuml: 'Ü',
    szlig: 'ß',
    eacute: 'é',
    Eacute: 'É',
    egrave: 'è',
    agrave: 'à',
    ccedil: 'ç',
    ntilde: 'ñ',
    reg: '®',
    copy: '©',
    trade: '™',
    ndash: '–',
    mdash: '—',
    euro: '€',
    deg: '°',
    times: '×',
    plusmn: '±'
  };

  function decodeHtml(value) {
    return String(value || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-zA-Z]+));/g, (full, hex, dec, name) => {
        if (hex) {
          const cp = parseInt(hex, 16);
          return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        }
        if (dec) {
          const cp = Number(dec);
          return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        }
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : full;
      })
      .trim();
  }

  function extractAreaBlocks(html, kind, areaClass, headerClass) {
    const blocks = [];
    const seenKeys = new Set();
    const openRe = new RegExp(`<div\\b[^>]*\\bclass=["'][^"']*\\b${areaClass}\\b[^"']*["'][^>]*>`, 'gi');
    const headerRe = new RegExp(`<div\\b[^>]*\\bclass=["'][^"']*\\b${headerClass}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/div>`, 'i');
    const divTokenRe = /<!--[\s\S]*?-->|<\/?div\b[^>]*>/gi;

    let match;
    while ((match = openRe.exec(html)) !== null) {
      const start = match.index;
      divTokenRe.lastIndex = start + match[0].length;
      let depth = 1;
      let end = -1;
      let token;
      while ((token = divTokenRe.exec(html)) !== null) {
        const raw = token[0];
        if (raw.startsWith('<!--')) continue;
        if (raw.startsWith('</')) depth -= 1;
        else if (!raw.endsWith('/>')) depth += 1;
        if (depth === 0) {
          end = divTokenRe.lastIndex;
          break;
        }
      }
      if (end <= start) break;

      const blockHtml = html.slice(start, end);
      openRe.lastIndex = end;

      const headerMatch = blockHtml.match(headerRe);
      if (!headerMatch) continue;
      const name = decodeHtml(headerMatch[1]);
      if (!name) continue;

      const tag = unifyTag(name);
      const key = `${kind}:${tag}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      blocks.push({ key, kind, name, tag, html: blockHtml });
    }
    return blocks;
  }

  function parseOptimizerHtml(html) {
    const vouchers = extractAreaBlocks(html, 'voucher', 'voucher-area', 'voucher-area-header');
    const shops = extractAreaBlocks(html, 'shop', 'shop-area', 'shop-area-header');
    return {
      shopNames: shops.map((item) => item.name),
      voucherNames: vouchers.map((item) => item.name),
      cards: [...vouchers, ...shops]
    };
  }

  function openDb() {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB nicht verfügbar'));
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CARDS_STORE)) {
          db.createObjectStore(CARDS_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('IndexedDB konnte nicht geöffnet werden'));
      };
      request.onblocked = () => {
        dbPromise = null;
        reject(new Error('IndexedDB blockiert'));
      };
    });
    return dbPromise;
  }

  async function saveCards(cards, { version, updatedAt = Date.now(), shopCount = 0, voucherCount = 0 } = {}) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([CARDS_STORE, META_STORE], 'readwrite');
      const cardsStore = tx.objectStore(CARDS_STORE);
      const metaStore = tx.objectStore(META_STORE);

      cardsStore.clear();
      for (const card of cards) {
        cardsStore.put(card);
      }
      metaStore.put({
        key: 'summary',
        version: String(version || ''),
        updatedAt,
        count: cards.length,
        shopCount,
        voucherCount
      });

      tx.oncomplete = () => resolve(cards.length);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB-Schreibfehler'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB-Transaktion abgebrochen'));
    });
  }

  async function getCardsByKeys(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return [];
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CARDS_STORE, 'readonly');
      const store = tx.objectStore(CARDS_STORE);
      const results = new Array(keys.length).fill(null);

      keys.forEach((key, index) => {
        const req = store.get(key);
        req.onsuccess = () => {
          results[index] = req.result || null;
        };
      });

      tx.oncomplete = () => resolve(results.filter(Boolean));
      tx.onerror = () => reject(tx.error || new Error('IndexedDB-Lesefehler'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB-Lesetransaktion abgebrochen'));
    });
  }

  async function getMeta() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      let result = null;
      const req = tx.objectStore(META_STORE).get('summary');
      req.onsuccess = () => {
        result = req.result || null;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || req.error || new Error('IndexedDB-Metadaten-Lesefehler'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB-Metadaten-Transaktion abgebrochen'));
    });
  }

  async function touchMeta(updatedAt = Date.now()) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      const req = store.get('summary');
      let updated = false;
      req.onsuccess = () => {
        if (req.result) {
          store.put({ ...req.result, updatedAt });
          updated = true;
        }
      };
      tx.oncomplete = () => resolve(updated);
      tx.onerror = () => reject(tx.error || req.error || new Error('IndexedDB-Metadaten-Schreibfehler'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB-Metadaten-Transaktion abgebrochen'));
    });
  }

  globalThis.CashbackCardStore = {
    unifyTag,
    decodeHtml,
    parseOptimizerHtml,
    saveCards,
    getCardsByKeys,
    getMeta,
    touchMeta
  };
})();
