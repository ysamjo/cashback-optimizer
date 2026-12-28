// Erzeugt und prüft abgeleitete Client-Dateien aus chrome/ (Single Source of Truth):
//   - firefox/                                   (Firefox MV3 Desktop & Android)
//   - android/app/src/main/assets/local/         (card-store.js, card-ui.js & enricher.js)
//
// Aufrufe:
//   node tools/sync-clients.mjs --write   # Dateien synchronisieren
//   node tools/sync-clients.mjs --check   # Gleichstand prüfen (CI / npm run verify)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_DIR = path.join(ROOT, 'chrome');
const FIREFOX_DIR = path.join(ROOT, 'firefox');
const ANDROID_LOCAL_DIR = path.join(ROOT, 'android/app/src/main/assets/local');

const SHARED_EXTENSION_FILES = [
  'background.js',
  'card-store.js',
  'card-ui.js',
  'content.js',
  'optimizer-preload.js',
  'popup.css',
  'popup.html',
  'popup.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
  'icons/logo-wide.png',
];

const ANDROID_SHARED_MAP = [
  ['card-store.js', 'card-store.js'],
  ['card-ui.js', 'card-ui.js'],
  ['content.js', 'enricher.js'],
];

function buildFirefoxManifest(chromeManifestText) {
  const manifest = JSON.parse(chromeManifestText);
  manifest.background = {
    scripts: ['card-store.js', 'background.js'],
  };
  manifest.browser_specific_settings = {
    gecko: {
      id: 'cashback-optimizer@stegmann.tk',
      strict_min_version: '121.0',
    },
    gecko_android: {
      strict_min_version: '121.0',
    },
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function buildFirefoxReadme(version) {
  return `# Cashback-Optimizer Suite ${version} (Firefox)

Abgeleitet aus [chrome/](../chrome/) via \`npm run sync:clients\`. Keine manuelle Bearbeitung in diesem Ordner – Änderungen immer in \`chrome/\` vornehmen und anschließend \`npm run sync:clients\` ausführen.

## Temporär testen (Desktop)

1. In Firefox \`about:debugging#/runtime/this-firefox\` öffnen.
2. **Temporäres Add-on laden…** klicken und \`firefox/manifest.json\` auswählen.
3. Beim ersten Öffnen oben im Popup im Hinweis-Banner auf **Erlauben** klicken (Firefox MV3 behandelt Host-Berechtigungen standardmäßig als optional).

## Dauerhaft installieren (Desktop & Firefox für Android)

Firefox lädt unsignierte Erweiterungen dauerhaft nur nach Signierung über AMO (auch als *Unlisted* / Eigenverteilung kostenlos möglich). Paket erzeugen:

\`\`\`bash
npm run package
# erzeugt releases/cashback-optimizer-firefox-${version}.xpi
# alternativ mit Mozilla-Tooling:
npx web-ext build --source-dir firefox --artifacts-dir releases
\`\`\`

Das erzeugte \`.xpi\` anschließend im Mozilla Add-on Developer Hub signieren (oder per \`web-ext sign\`).

## Unterschiede zu Chrome

- \`background.scripts: ["card-store.js", "background.js"]\` statt \`service_worker\`.
- \`browser_specific_settings.gecko\` & \`gecko_android\` (\`strict_min_version: 121.0\`).
- Automatische Berechtigungs-Rückfrage im Popup, falls \`cashback-optimizer.de\` noch nicht freigegeben wurde.
`;
}

function getExpectedOutputs() {
  const outputs = new Map();
  const chromeManifestText = fs.readFileSync(path.join(CHROME_DIR, 'manifest.json'), 'utf8');
  const version = JSON.parse(chromeManifestText).version;

  for (const rel of SHARED_EXTENSION_FILES) {
    outputs.set(
      path.join(FIREFOX_DIR, rel),
      fs.readFileSync(path.join(CHROME_DIR, rel))
    );
  }
  outputs.set(
    path.join(FIREFOX_DIR, 'manifest.json'),
    Buffer.from(buildFirefoxManifest(chromeManifestText), 'utf8')
  );
  outputs.set(
    path.join(FIREFOX_DIR, 'README.md'),
    Buffer.from(buildFirefoxReadme(version), 'utf8')
  );

  for (const [srcRel, destRel] of ANDROID_SHARED_MAP) {
    outputs.set(
      path.join(ANDROID_LOCAL_DIR, destRel),
      fs.readFileSync(path.join(CHROME_DIR, srcRel))
    );
  }
  return outputs;
}

const mode = process.argv.includes('--write') ? 'write' : 'check';
const expected = getExpectedOutputs();

if (mode === 'write') {
  for (const [filePath, content] of expected) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  console.log(`Synchronisiert: ${expected.size} Dateien (firefox/ + android/assets/local/).`);
} else {
  let mismatches = 0;
  for (const [filePath, content] of expected) {
    const rel = path.relative(ROOT, filePath);
    if (!fs.existsSync(filePath)) {
      console.error(`FEHL | fehlt: ${rel}`);
      mismatches += 1;
      continue;
    }
    const actual = fs.readFileSync(filePath);
    if (!actual.equals(content)) {
      console.error(`FEHL | weicht ab: ${rel} (bitte 'npm run sync:clients' ausfuehren)`);
      mismatches += 1;
    }
  }
  if (mismatches > 0) {
    process.exit(1);
  }
  console.log(`Client-Sync OK: ${expected.size} abgeleitete Dateien identisch.`);
}
