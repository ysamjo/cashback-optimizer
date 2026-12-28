// Gemeinsame Karten-UI-Hilfsfunktionen für Chrome-/Firefox-Popup und Android-App.
// Keine Abhängigkeiten auf chrome.* oder AndroidBridge.
(() => {
  'use strict';

  const DEFAULT_MAIN_DOMAIN = 'cashback-optimizer.de';
  const ALLOWED_CARD_TAGS = new Set([
    'DIV', 'SPAN', 'A', 'BR', 'B', 'STRONG', 'I', 'EM', 'SMALL', 'SUP', 'SUB', 'UL', 'OL', 'LI', 'P'
  ]);
  const NORMALIZE_SPECIAL = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };

  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[äöüß]|[^a-z0-9]/g, (ch) => NORMALIZE_SPECIAL[ch] || '');
  }

  function unifyTag(value) {
    return globalThis.CashbackCardStore?.unifyTag
      ? globalThis.CashbackCardStore.unifyTag(value)
      : String(value || '').replace(/\s+/g, '').toUpperCase();
  }

  function extractScrollTarget(onclickValue) {
    const match = String(onclickValue || '').match(/displayAndScroll\(\s*(['"])((?:\\.|(?!\1)[\s\S])*)\1\s*\)/);
    if (!match) return null;
    return match[2].replace(/\\(['"\\])/g, '$1').trim() || null;
  }

  function sanitizeNode(sourceNode, targetDoc, mainDomain = DEFAULT_MAIN_DOMAIN) {
    if (sourceNode.nodeType === 3) {
      return targetDoc.createTextNode(sourceNode.nodeValue || '');
    }
    if (sourceNode.nodeType !== 1) return null;

    const tagName = String(sourceNode.tagName || '').toUpperCase();
    if (!ALLOWED_CARD_TAGS.has(tagName)) {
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
          const parsed = new URL(rawHref, `https://${mainDomain}/`);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            el.href = parsed.href;
            el.target = '_blank';
            el.rel = 'noreferrer noopener';
            el.referrerPolicy = 'no-referrer';
          }
        } catch {}
      }
    }

    if (className && /\bdiscountBanner\b/.test(className)) {
      const scrollTarget = extractScrollTarget(sourceNode.getAttribute('onclick'));
      if (scrollTarget) {
        el.dataset.scrollTarget = scrollTarget;
      }
    }

    for (const child of sourceNode.childNodes) {
      const cleanChild = sanitizeNode(child, targetDoc, mainDomain);
      if (cleanChild) el.appendChild(cleanChild);
    }
    return el;
  }

  function sanitizeCardHtml(rawHtml, cardMeta, { mainDomain = DEFAULT_MAIN_DOMAIN, parser = null, targetDoc = null } = {}) {
    const ParserCtor = parser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    const docTarget = targetDoc || (typeof document !== 'undefined' ? document : null);
    if (!ParserCtor || !docTarget) return null;

    const doc = new ParserCtor().parseFromString(rawHtml, 'text/html');
    const root = doc.body.querySelector('.shop-area, .voucher-area');
    if (!root) return null;
    const cleanRoot = sanitizeNode(root, docTarget, mainDomain);
    if (!cleanRoot) return null;
    cleanRoot.classList.add('visible');
    if (cardMeta?.key) cleanRoot.dataset.cardKey = cardMeta.key;
    return cleanRoot;
  }

  function applyFolding(section) {
    const doc = section.ownerDocument || document;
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

      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'toggle-button';

      const leftLine = doc.createElement('div');
      leftLine.className = 'line';
      const label = doc.createElement('span');
      label.textContent = moreText;
      const rightLine = doc.createElement('div');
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

  function findMatchingCardKeys(query, { shopNames = [], voucherNames = [], maxCards = 25 } = {}) {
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
    for (const name of shopNames) {
      const score = scoreName(name);
      if (score >= 0) shopMatches.push({ key: `shop:${unifyTag(name)}`, kind: 'shop', name, score });
    }

    const voucherMatches = [];
    for (const name of voucherNames) {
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
    return { keys: keys.slice(0, maxCards), totalMatches: keys.length };
  }

  function filterSearchItems(query, searchItems = [], { limit = 10 } = {}) {
    const qNorm = normalize(query);
    if (!qNorm) return [];
    const starts = [];
    const contains = [];
    for (let i = 0; i < searchItems.length; i += 1) {
      const item = searchItems[i];
      if (item.norm.startsWith(qNorm)) {
        starts.push(item);
        if (starts.length >= limit) break;
      } else if (contains.length < limit && item.norm.includes(qNorm)) {
        contains.push(item);
      }
    }
    return [...starts, ...contains].slice(0, limit);
  }

  function appendHighlightedText(container, text, query) {
    const doc = container.ownerDocument || document;
    const cleanQ = String(query || '').trim();
    if (!cleanQ) {
      container.appendChild(doc.createTextNode(text));
      return;
    }
    const lowerText = text.toLowerCase();
    const lowerQuery = cleanQ.toLowerCase();
    let cursor = 0;
    let idx = lowerText.indexOf(lowerQuery, cursor);
    while (idx !== -1) {
      if (idx > cursor) container.appendChild(doc.createTextNode(text.slice(cursor, idx)));
      const mark = doc.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = text.slice(idx, idx + cleanQ.length);
      container.appendChild(mark);
      cursor = idx + cleanQ.length;
      idx = lowerText.indexOf(lowerQuery, cursor);
    }
    if (cursor < text.length) container.appendChild(doc.createTextNode(text.slice(cursor)));
  }

  function formatCacheAge(ageMs, { verb = 'geladen' } = {}) {
    if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs)) return 'noch nicht geladen';
    const minutes = Math.round(ageMs / 60000);
    if (minutes < 1) return `gerade ${verb}`;
    if (minutes < 60) return `vor ${minutes} min ${verb}`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `vor ${hours} h ${verb}`;
    return `vor ${Math.round(hours / 24)} d ${verb}`;
  }

  globalThis.CashbackCardUi = {
    ALLOWED_CARD_TAGS,
    normalize,
    unifyTag,
    extractScrollTarget,
    sanitizeNode,
    sanitizeCardHtml,
    applyFolding,
    findMatchingCardKeys,
    filterSearchItems,
    appendHighlightedText,
    formatCacheAge
  };
})();
