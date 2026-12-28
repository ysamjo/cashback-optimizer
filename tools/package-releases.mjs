// Paketiert Chrome-ZIP, Firefox-XPI (und optional Android-APK) in releases/.
//
// Aufrufe:
//   node tools/package-releases.mjs
//   node tools/package-releases.mjs --with-android

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELEASES_DIR = path.join(ROOT, 'releases');
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

execFileSync(process.execPath, [path.join(ROOT, 'tools/verify-versions.mjs')], {
  cwd: ROOT,
  stdio: 'inherit',
});
execFileSync(process.execPath, [path.join(ROOT, 'tools/sync-clients.mjs'), '--check'], {
  cwd: ROOT,
  stdio: 'inherit',
});

fs.mkdirSync(RELEASES_DIR, { recursive: true });

function zipDirectory(sourceDir, outFile) {
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  execFileSync('zip', ['-r', '-q', outFile, '.', '-x', '*.DS_Store', 'README.md'], {
    cwd: sourceDir,
    stdio: 'inherit',
  });
  const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
  console.log(`OK | ${path.relative(ROOT, outFile)} (${kb} KB)`);
}

zipDirectory(
  path.join(ROOT, 'chrome'),
  path.join(RELEASES_DIR, `cashback-optimizer-chrome-${version}.zip`)
);
zipDirectory(
  path.join(ROOT, 'firefox'),
  path.join(RELEASES_DIR, `cashback-optimizer-firefox-${version}.xpi`)
);

const withAndroid = process.argv.includes('--with-android');
if (withAndroid) {
  execFileSync('./gradlew', ['assembleDebug'], {
    cwd: path.join(ROOT, 'android'),
    stdio: 'inherit',
  });
  const apkSrc = path.join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
  if (fs.existsSync(apkSrc)) {
    const apkDest = path.join(RELEASES_DIR, `cashback-optimizer-android-${version}.apk`);
    fs.copyFileSync(apkSrc, apkDest);
    const mb = (fs.statSync(apkDest).size / (1024 * 1024)).toFixed(2);
    console.log(`OK | ${path.relative(ROOT, apkDest)} (${mb} MB)`);
  }
}
