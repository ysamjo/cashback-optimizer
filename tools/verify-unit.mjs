// Unit-Tests für card-store.js, card-ui.js und findShopByHost (ohne Netzwerk/Browser).
// Aufruf: node --test tools/verify-unit.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadCardModules() {
  const ctx = {
    globalThis: null,
    URL,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'chrome/card-store.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'chrome/card-ui.js'), 'utf8'), ctx);
  return { store: ctx.CashbackCardStore, ui: ctx.CashbackCardUi };
}

function extractFunction(source, name, file) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${file}: function ${name} nicht gefunden`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${file}: function ${name} nicht abgeschlossen`);
}

function loadFindShopByHost() {
  const source = fs.readFileSync(path.join(ROOT, 'chrome/background.js'), 'utf8');
  const overridesMatch = source.match(/const HOST_OVERRIDES = (\{[\s\S]*?\n\});/);
  assert.ok(overridesMatch, 'HOST_OVERRIDES nicht gefunden');
  const ctx = {
    NORMALIZE_SPECIAL: { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' },
    hostIndexCache: { names: null, index: null },
  };
  vm.createContext(ctx);
  vm.runInContext(
    `const HOST_OVERRIDES = ${overridesMatch[1]};\n` +
    'let hostIndexCache = { names: null, index: null };\n' +
    `${extractFunction(source, 'normalize', 'chrome/background.js')}\n` +
    `${extractFunction(source, 'normalizeShop', 'chrome/background.js')}\n` +
    `${extractFunction(source, 'matchesDomain', 'chrome/background.js')}\n` +
    `${extractFunction(source, 'buildHostIndex', 'chrome/background.js')}\n` +
    `${extractFunction(source, 'findShopByHost', 'chrome/background.js')}\n` +
    'globalThis.__find = findShopByHost;',
    ctx
  );
  return ctx.__find;
}

const { store, ui } = loadCardModules();
const findShopByHost = loadFindShopByHost();

test('decodeHtml dekodiert Single-Pass ohne Doppel-Dekodierung von &amp;', () => {
  assert.equal(store.decodeHtml('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(store.decodeHtml('&eacute; &reg; &#39;ok&#39; &#x27;x&#x27;'), "é ® 'ok' 'x'");
  assert.equal(store.decodeHtml('B&uuml;cher &amp; M&ouml;bel <b>test</b>'), 'Bücher & Möbel test');
});

test('parseOptimizerHtml parst verschachtelte divs, Kommentare und dedupliziert Keys', () => {
  const html = `
    <div class="vouchers">
      <div class="voucher-area">
        <div class="voucher-area-header filter-tag">BestChoice DIY &amp; Garden</div>
        <!-- <div>Kommentar ignorieren -->
        <div class="item-name"><div>7%</div></div>
      </div>
      <div class="voucher-area">
        <div class="voucher-area-header filter-tag">BestChoice DIY &amp; Garden</div>
        <div class="item-name">Duplikat</div>
      </div>
    </div>
    <div class="shops">
      <div class="shop-area">
        <div class="shop-area-header filter-tag">Otto</div>
        <div class="item-name"><div class="discountBanner" onclick="displayAndScroll('BestChoice DIY &amp; Garden')">7%</div>BestChoice DIY &amp; Garden</div>
      </div>
      <div class="shop-area">
        <div class="shop-area-header filter-tag">C&amp;A</div>
        <div class="item-name">Payback</div>
      </div>
    </div>
  `;
  const parsed = store.parseOptimizerHtml(html);
  assert.deepEqual([...parsed.voucherNames], ['BestChoice DIY & Garden']);
  assert.deepEqual([...parsed.shopNames], ['Otto', 'C&A']);
  assert.equal(parsed.cards.length, 3);
  const otto = parsed.cards.find((c) => c.key === 'shop:OTTO');
  assert.ok(otto.html.includes('displayAndScroll('));
  const bc = parsed.cards.find((c) => c.key === 'voucher:BESTCHOICEDIY&GARDEN');
  assert.ok(bc.html.includes('Kommentar ignorieren'));
  assert.ok(bc.html.includes('<div>7%</div>'));
});

test('extractScrollTarget extrahiert sichere displayAndScroll-Ziele', () => {
  assert.equal(ui.extractScrollTarget("displayAndScroll('BestChoice DIY & Garden')"), 'BestChoice DIY & Garden');
  assert.equal(ui.extractScrollTarget('displayAndScroll("L\'Occitane")'), "L'Occitane");
  assert.equal(ui.extractScrollTarget("displayAndScroll('Bob\\'s Shop')"), "Bob's Shop");
  assert.equal(ui.extractScrollTarget('alert(1)'), null);
  assert.equal(ui.extractScrollTarget(''), null);
});

test('findMatchingCardKeys priorisiert exakte Treffer und Gutscheine', () => {
  const shopNames = ['Otto', 'Otto Office', 'Otto Gourmet', 'BestShop1', 'BestShop2'];
  const voucherNames = ['BestChoice Classic', 'Wunschgutschein'];

  const otto = ui.findMatchingCardKeys('otto', { shopNames, voucherNames });
  assert.equal(otto.keys[0], 'shop:OTTO');
  assert.equal(otto.keys.length, 3);

  const exactVoucher = ui.findMatchingCardKeys('BestChoice Classic', { shopNames, voucherNames });
  assert.equal(exactVoucher.keys[0], 'voucher:BESTCHOICECLASSIC');

  const capped = ui.findMatchingCardKeys('shop', {
    shopNames: Array.from({ length: 40 }, (_, i) => `Shop ${i}`),
    voucherNames: [],
    maxCards: 10,
  });
  assert.equal(capped.keys.length, 10);
  assert.equal(capped.totalMatches, 40);
});

test('filterSearchItems bricht nicht bei substring-Treffern vor Gutscheinen ab', () => {
  const items = [
    ...Array.from({ length: 15 }, (_, i) => ({
      name: `AlphaBest${i}`,
      kind: 'shop',
      norm: ui.normalize(`AlphaBest${i}`),
    })),
    { name: 'BestChoice Classic', kind: 'voucher', norm: ui.normalize('BestChoice Classic') },
  ];
  const results = ui.filterSearchItems('best', items, { limit: 10 });
  assert.equal(results[0].name, 'BestChoice Classic');
  assert.equal(results.length, 10);
});

test('sanitizeNode entfernt aktive Tags, onclick und javascript:-URLs', () => {
  function makeMockDoc() {
    return {
      createTextNode: (text) => ({ nodeType: 3, nodeValue: text, childNodes: [] }),
      createElement: (tag) => {
        const attrs = new Map();
        const children = [];
        return {
          nodeType: 1,
          tagName: tag.toUpperCase(),
          className: '',
          dataset: {},
          childNodes: children,
          setAttribute: (k, v) => attrs.set(k, v),
          getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
          appendChild: (c) => children.push(c),
        };
      },
    };
  }

  const targetDoc = makeMockDoc();
  const makeSrc = (tagName, attrs = {}, children = []) => ({
    nodeType: 1,
    tagName,
    childNodes: children,
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
  });

  const srcRoot = makeSrc('DIV', { class: 'shop-area', onclick: 'alert(1)' }, [
    makeSrc('SCRIPT', {}, [{ nodeType: 3, nodeValue: 'alert(1)' }]),
    makeSrc('DIV', { class: 'discountBanner', onclick: "displayAndScroll('Wunschgutschein')" }, [
      { nodeType: 3, nodeValue: '7%' },
    ]),
    makeSrc('A', { href: 'javascript:alert(1)' }, [{ nodeType: 3, nodeValue: 'Bad' }]),
    makeSrc('A', { href: 'https://www.payback.de/shop/lp516490' }, [{ nodeType: 3, nodeValue: 'Payback' }]),
  ]);

  const clean = ui.sanitizeNode(srcRoot, targetDoc, 'cashback-optimizer.de');
  assert.equal(clean.tagName, 'DIV');
  assert.equal(clean.getAttribute('onclick'), null);
  assert.equal(clean.childNodes.length, 3); // SCRIPT entfernt
  assert.equal(clean.childNodes[0].dataset.scrollTarget, 'Wunschgutschein');
  assert.equal(clean.childNodes[1].href, undefined); // javascript: entfernt
  assert.equal(clean.childNodes[2].href, 'https://www.payback.de/shop/lp516490');
  assert.equal(clean.childNodes[2].target, '_blank');
});

test('formatCacheAge formatiert Minuten, Stunden und Tage korrekt', () => {
  assert.equal(ui.formatCacheAge(null), 'noch nicht geladen');
  assert.equal(ui.formatCacheAge(10_000), 'gerade geladen');
  assert.equal(ui.formatCacheAge(5 * 60_000, { verb: 'aktualisiert' }), 'vor 5 min aktualisiert');
  assert.equal(ui.formatCacheAge(3 * 60 * 60_000), 'vor 3 h geladen');
  assert.equal(ui.formatCacheAge(2 * 24 * 60 * 60_000), 'vor 2 d geladen');
});

test('findShopByHost nutzt HOST_OVERRIDES, normalisiert Domains und ignoriert TLDs', () => {
  const names = ['Zalando', 'Bücher.de', 'Ebay', 'Media Markt'];
  assert.equal(findShopByHost('www.otto.de', names), 'Otto');
  assert.equal(findShopByHost('store.google.com', names), 'Google Store');
  assert.equal(findShopByHost('www.zalando.de', names), 'Zalando');
  assert.equal(findShopByHost('shop.zalando.de', names), 'Zalando');
  assert.equal(findShopByHost('www.buecher.de', names), 'Bücher.de');
  assert.equal(findShopByHost('www.unbekannt-example.de', names), null);
});
