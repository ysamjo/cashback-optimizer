// Prueft, dass alle Stellen dieselbe Suite-Version tragen und Userscript
// und Android-Asset identisch sind.
//
// Aufruf: node tools/verify-versions.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const version = JSON.parse(read('package.json')).version;
const checks = [];
const expect = (label, actual) => checks.push({ label, actual, ok: actual === version });

expect('chrome/manifest.json', JSON.parse(read('chrome/manifest.json')).version);
expect('firefox/manifest.json', JSON.parse(read('firefox/manifest.json')).version);
expect('chrome/README.md', (read('chrome/README.md').match(/^# Cashback-Optimizer Suite (\S+)/) || [])[1]);
expect('userscript @version', (read('userscript/cashback-optimizer.user.js').match(/^\/\/ @version\s+(\S+)/m) || [])[1]);
expect('android versionName', (read('android/app/build.gradle.kts').match(/versionName\s*=\s*"([^"]+)"/) || [])[1]);

let failed = false;
for (const { label, actual, ok } of checks) {
  if (!ok) failed = true;
  console.log(`${ok ? 'OK  ' : 'FEHL'} | ${label}: ${actual ?? '(nicht gefunden)'} (erwartet: ${version})`);
}

const userscript = read('userscript/cashback-optimizer.user.js');
const asset = read('android/app/src/main/assets/userscript.js');
if (userscript !== asset) {
  failed = true;
  console.error('FEHL | android/app/src/main/assets/userscript.js unterscheidet sich vom Userscript.');
} else {
  console.log('OK   | Userscript und Android-Asset sind identisch.');
}

if (failed) process.exit(1);
console.log(`Alle Versionsangaben stehen auf ${version}.`);
