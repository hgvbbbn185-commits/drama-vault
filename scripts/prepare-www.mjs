import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'www');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

const filesToCopy = [
  'index.html',
  'styles.css',
  'app.js',
  'storage.js',
  'sync.js',
  'search.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

for (const rel of filesToCopy) {
  const src = path.join(root, rel);
  const dst = path.join(outDir, rel);
  fs.copyFileSync(src, dst);
}

console.log(`Prepared www/ with ${filesToCopy.length} files.`);
