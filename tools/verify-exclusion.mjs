// Prueft die Ausschlusslogik der Erweiterung (background.js, content.js, popup.js)
// mit denselben Faellen. Die Funktionen werden direkt aus den Quelldateien
// gelesen und in einer Node-Sandbox ausgefuehrt, damit es keine Kopie gibt.
//
// Aufruf: node tools/verify-exclusion.mjs

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function readDefaultExclusions(source, file) {
  const match = source.match(/const DEFAULT_EXCLUDED_DOMAINS = (\[[\s\S]*?\n[ \t]*\]|\w+);/);
  if (!match) throw new Error(`${file}: DEFAULT_EXCLUDED_DOMAINS nicht gefunden`);
  return [...vm.runInNewContext(`(${match[1]})`)];
}

const backgroundSource = fs.readFileSync(path.join(ROOT, 'chrome/background.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(ROOT, 'chrome/content.js'), 'utf8');
const popupSource = fs.readFileSync(path.join(ROOT, 'chrome/popup.js'), 'utf8');

const defaults = readDefaultExclusions(backgroundSource, 'chrome/background.js');
assert.deepEqual(readDefaultExclusions(contentSource, 'chrome/content.js'), defaults, 'Standard-Ausschluesse in content.js weichen ab');
assert.deepEqual(readDefaultExclusions(popupSource, 'chrome/popup.js'), defaults, 'Standard-Ausschluesse in popup.js weichen ab');

function buildUrlChecker(file, source) {
  const context = vm.createContext({
    URL,
    matchesDomain: (host, domain) => host === domain || host.endsWith(`.${domain}`)
  });
  vm.runInContext(
    `${extractFunction(source, 'matchesExclusion', file)}\n` +
    `${extractFunction(source, 'isExcludedUrl', file)}\n` +
    'globalThis.__check = isExcludedUrl;',
    context
  );
  return (url, entries) => context.__check(url, entries);
}

function buildPageChecker() {
  const context = vm.createContext({ URL, location: { hostname: '', pathname: '' }, EXCLUDED_DOMAINS: [] });
  vm.runInContext(
    `${extractFunction(contentSource, 'matchesExclusion', 'chrome/content.js')}\n` +
    `${extractFunction(contentSource, 'isExcludedPage', 'chrome/content.js')}\n` +
    'globalThis.__set = (url) => { const parsed = new URL(url); location.hostname = parsed.hostname.toLowerCase(); location.pathname = parsed.pathname; };\n' +
    'globalThis.__setEntries = (entries) => { EXCLUDED_DOMAINS = entries; };\n' +
    'globalThis.__check = () => isExcludedPage();',
    context
  );
  return (url, entries) => {
    context.__set(url);
    context.__setEntries(entries);
    return context.__check();
  };
}

const checkers = {
  background: buildUrlChecker('chrome/background.js', backgroundSource),
  popup: buildUrlChecker('chrome/popup.js', popupSource),
  content: buildPageChecker()
};

// [URL, Eintraege, erwartet ausgeschlossen]
const CASES = [
  ['https://www.travelcircus.de/?utm_source=mydealz.de', defaults, false],
  ['https://www.mydealz.de/deals', defaults, true],
  ['https://www.amazon.de/dp/123', defaults, true],
  ['https://notamazon.de/', defaults, false],
  ['https://www.idealo.de/preisvergleich', defaults, true],
  ['https://www.myidealo.de/', defaults, false],
  ['https://www.preisvergleich.de/', defaults, true],
  ['https://www.netflix.com/watch/123', defaults, true],
  ['https://www.netflix.com/browse', defaults, true],
  ['https://www.netflix.com/title/123', defaults, false],
  ['https://signin.ebay.de/', defaults, true],
  ['https://www.ebay.de/itm/1', defaults, false],
  ['https://ebay.de/', defaults, false],
  ['https://store.google.com/', defaults, false],
  ['https://www.google.com/', defaults, true],
  ['https://www.bing.com/', defaults, true],
  ['https://notbing.com/', defaults, false],
  ['https://kartenwelt.rewe.de/', defaults, true],
  ['https://sub.kartenwelt.rewe.de/', defaults, true],
  ['https://kartenwelt.rewe.de.example.com/', defaults, false],
  ['https://example.com/', [...defaults, 'example.com'], true],
  ['https://shop.example.com/', [...defaults, 'example.com'], true],
  ['https://myexample.com/', [...defaults, 'example.com'], false],
  ['https://www.test.de/path', [...defaults, 'https://www.test.de/path'], true],
  ['https://www.test.de/path/deep', [...defaults, 'https://www.test.de/path'], true],
  ['https://www.test.de/pathology', [...defaults, 'https://www.test.de/path'], false],
  ['https://foo.de/', [...defaults, 'foo.'], true],
  ['https://foobar.de/', [...defaults, 'foo.'], false],
  ['https://quix.de/', [...defaults, 'quix'], true],
  ['https://myquix.de/', [...defaults, 'quix'], false],
  ['https://example.org/deals/', [...defaults, 'example.org/deals/'], true],
  ['https://example.org/deals', [...defaults, 'example.org/deals/'], true],
  ['https://example.org/deals/x', [...defaults, 'example.org/deals/'], true],
  ['https://example.org/dealsx', [...defaults, 'example.org/deals/'], false],
  ['https://example.org/watch', [...defaults, 'example.org/watch?x=1'], true]
];

let failures = 0;
for (const [name, check] of Object.entries(checkers)) {
  for (const [url, entries, expected] of CASES) {
    const actual = check(url, entries);
    if (actual !== expected) {
      failures += 1;
      console.error(`FEHL | ${name} | ${url} | erwartet: ${expected} | tatsaechlich: ${actual}`);
    }
  }
}

if (failures) {
  console.error(`${failures} von ${CASES.length * Object.keys(checkers).length} Faellen fehlgeschlagen.`);
  process.exit(1);
}
console.log(`Ausschlusslogik OK: ${CASES.length} Faelle in ${Object.keys(checkers).length} Dateien.`);
