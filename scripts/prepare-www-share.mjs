import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'www-share');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

// Pair of [source relative to root, destination relative to www-share]
const copyMap = [
  ['share/index.html', 'index.html'],
  ['share/app.js', 'app.js'],
  ['share/storage.js', 'storage.js'],
  ['share/search.js', 'search.js'],
  ['share/daily.js', 'daily.js'],
  ['share/manifest.webmanifest', 'manifest.webmanifest'],
  ['share/sw.js', 'sw.js'],
  ['styles.css', 'styles.css'],
  ['canvas.js', 'canvas.js'],
  ['icons/icon-192.png', 'icons/icon-192.png'],
  ['icons/icon-512.png', 'icons/icon-512.png'],
  ['icons/icon-maskable-512.png', 'icons/icon-maskable-512.png'],
];

for (const [srcRel, dstRel] of copyMap) {
  const src = path.join(root, srcRel);
  const dst = path.join(outDir, dstRel);
  fs.copyFileSync(src, dst);
}

// Strict privacy gate: guarantee zero personal usernames, repo names, or credential fields inside Share Edition
const forbidden = [
  /hgvbbbn/i,
  /drama-vault-data/i,
  /github/i,
  /personal-access-token/i,
  /\btoken\b/i,
  /\btmdb\b/i,
  /sync\.js/i,
];

const textFiles = ['index.html', 'app.js', 'storage.js', 'search.js', 'daily.js', 'canvas.js', 'styles.css', 'manifest.webmanifest', 'sw.js'];
const violations = [];
for (const rel of textFiles) {
  const content = fs.readFileSync(path.join(outDir, rel), 'utf8');
  for (const re of forbidden) {
    if (re.test(content)) {
      violations.push(`${rel} matched ${re}`);
    }
  }
}

if (violations.length > 0) {
  console.error('PRIVACY GATE FAILED for Share Edition:\n' + violations.join('\n'));
  process.exit(1);
}

console.log(`Prepared www-share/ (${copyMap.length} assets) — PRIVACY GATE PASSED (0 leaks).`);
