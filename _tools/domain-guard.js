/* Stops a large function (domain) from being published as 0.
   atlas_stats() and atlas_city_profile() sort each centre's gcc_domains labels into buckets by name.
   On 15 December 2026 the labels were renamed ("Technology" became "Technology & IT Infrastructure"),
   two buckets matched nothing, and the site said 0 centres run technology for two weeks.

   Every run compares the live counts with the last set that passed (domain-last-good.json):
   - all well: the live counts are used and saved as the new last good set.
   - a function run by 5% or more of India's centres is missing, or has lost more than half its share:
     that function keeps its last good counts in every city, and the run prints a warning.
   - that, and the saved counts are over 45 days old or India's total has moved by over 10%:
     the run stops, because the saved counts no longer describe the same database. */
const fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, 'domain-last-good.json');
const DAY = 864e5;

function guardDomains(X, EXTRA, opts = {}) {
  const file = opts.file || FILE;
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const good = JSON.parse(fs.readFileSync(file, 'utf8'));
  const live = {};
  for (const [s, label, n] of X.dims.domain) (live[s] = live[s] || {})[label] = n;
  for (const [c, p] of Object.entries(EXTRA)) live[c] = Object.fromEntries((p.dims && p.dims.domain) || []);

  const share = (rows, label, total) => (rows[label] || 0) / total;
  const lost = Object.keys(good.rows.India).filter(l => {
    const was = share(good.rows.India, l, good.india_total);
    return was >= 0.05 && share(live.India || {}, l, X.total_india) < was / 2;
  });

  if (!lost.length) {
    const rows = {};
    for (const s of [...new Set([...Object.keys(good.rows), ...Object.keys(live)])]) {
      if (!live[s]) continue;
      rows[s] = Object.fromEntries(Object.entries(live[s]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
    }
    fs.writeFileSync(file, JSON.stringify({ _about: good._about, as_of: today, india_total: X.total_india, rows }, null, 1) + '\n');
    return lost;
  }

  const age = Math.round((new Date(today) - new Date(good.as_of)) / DAY);
  const moved = Math.abs(X.total_india - good.india_total) / good.india_total;
  const names = lost.map(l => `"${l}"`).join(', ');
  const fix = 'The labels in companies.gcc_domains were probably renamed: update the bucket rules in atlas_stats() and atlas_city_profile().';
  if (age > 45 || moved > 0.10) {
    throw new Error(`${names} came back empty or halved, and the saved counts are ${age} days old with India's total ${(moved * 100).toFixed(1)}% away. Nothing published. ${fix}`);
  }
  console.log(`::warning title=Domain counts held::${names} came back empty or halved from the database. Using the counts of ${good.as_of}. ${fix}`);

  X.dims.domain = X.dims.domain.filter(r => !lost.includes(r[1]));
  for (const l of lost) for (const s of Object.keys(good.rows)) {
    const n = good.rows[s][l]; if (!n) continue;
    if (EXTRA[s]) {
      const d = EXTRA[s].dims;
      d.domain = (d.domain || []).filter(r => r[0] !== l).concat([[l, n]]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    } else X.dims.domain.push([s, l, n]);
  }
  return lost;
}
module.exports = { guardDomains };
