// Copies the two browser libraries out of node_modules into public/vendor/, so the page loads them
// from this site instead of a CDN. The copied files are committed, because the deploy runs no build
// step. Run after changing either version: npm run vendor
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = (name) => pkg.devDependencies[name].replace(/^[\^~]/, '');

const files = [
  {
    from: 'node_modules/@tailwindcss/browser/dist/index.global.js',
    to: `public/vendor/tailwind-browser-${version('@tailwindcss/browser')}.js`,
  },
  {
    from: 'node_modules/chart.js/dist/chart.umd.min.js',
    to: `public/vendor/chart-${version('chart.js')}.umd.min.js`,
  },
];

mkdirSync(join(root, 'public/vendor'), { recursive: true });
for (const { from, to } of files) {
  copyFileSync(join(root, from), join(root, to));
  console.log(`${from} -> ${to}`);
}
