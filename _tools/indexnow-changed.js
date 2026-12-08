#!/usr/bin/env node
/* Work out which public URLs a push actually changed, and submit just those to IndexNow.

   Why this exists. indexnow.js was only ever called from the nightly figures workflow, and only
   when that workflow had committed something itself. Every hand-published change therefore went
   out silently: the Dubai retirement on 4 December and the Mumbai date move on 8 December were
   both live for days without Bing, Yandex, Seznam or Naver being told. Those four matter beyond
   their own traffic, because Bing's index is what grounds ChatGPT search and Copilot, so a stale
   copy there is what an answer engine repeats back about this business.

   Why changed URLs rather than the whole sitemap. Resubmitting all 30 pages on every push
   teaches the engines nothing about what moved, and burns the quota that makes a genuine change
   get crawled quickly.

   Two rules keep the submission honest:
     - a URL is only submitted if sitemap.xml lists it, so retired stubs and noindex pages are
       never announced as live content. A retirement is a deliberate one-off: submit that URL by
       hand with indexnow.js so the engine re-reads it and sees the redirect.
     - a change to a shared asset (CSS, JS, a partial, a tool) is not a content change on any one
       page, so it submits nothing on its own rather than every page at once.

   Usage: node _tools/indexnow-changed.js <file> [file ...]
          git diff --name-only A B | node _tools/indexnow-changed.js --stdin   */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const BASE = 'https://www.gccpros.com';

const read = () => {
  if (process.argv.includes('--stdin')) {
    return fs.readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean);
  }
  return process.argv.slice(2).filter((a) => !a.startsWith('--'));
};

/* The sitemap is the list of pages this site is willing to have indexed. Anything outside it
   is excluded by that decision, not by an accident of this script. */
const sitemap = new Set(
  [...fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => m[1].replace(/\/$/, '') || BASE)
);

const toUrl = (f) => {
  const rel = f.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!/\.html$/i.test(rel)) return null;
  if (rel.includes('/')) return null;          /* _partials and the like are not pages */
  if (rel === 'index.html') return BASE;
  if (rel === '404.html') return null;
  return BASE + '/' + rel.replace(/\.html$/i, '');
};

const files = read();
const urls = [...new Set(files.map(toUrl).filter(Boolean))].filter((u) => sitemap.has(u));

console.log('   ' + files.length + ' changed file(s) -> ' + urls.length + ' indexable URL(s)');
for (const u of urls) console.log('      ' + u);

if (!urls.length) { console.log('   nothing to submit'); process.exit(0); }
if (process.argv.includes('--dry-run')) { console.log('   dry run, not submitted'); process.exit(0); }

execFileSync(process.execPath, [path.join(__dirname, 'indexnow.js'), ...urls], { stdio: 'inherit' });
