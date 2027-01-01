/* Builds assets/data/site-stats.json: every figure the hand-built pages quote, as display text.
   Sources: assets/data/gcc-atlas.json (written by buildatlas.js from public.atlas_stats()) and
   public.site_stats() (setup models, maturity by founding year). Nothing here is typed by hand.
   sync.js then stamps these values into every page, meta tag, JSON-LD block and llms.txt.
   Percentages follow buildpages.js: one decimal, against the full scope total. */
const fs = require('fs'), path = require('path');
const S = path.join(__dirname, '..').replace(/\\/g, '/') + '/';
const A = JSON.parse(fs.readFileSync(S + 'assets/data/gcc-atlas.json', 'utf8'));
const SUPA = 'https://fufnvnvufmrhrzhcoeil.supabase.co';
const KEY = (fs.readFileSync(S + 'console.html', 'utf8').match(/sb_publishable_[A-Za-z0-9_-]{10,}|eyJhbGciOi[A-Za-z0-9_.-]{20,}/) || [])[0];

const fmt = n => Number(n).toLocaleString('en-US');
const pc = (n, d) => Math.round(n / d * 1000) / 10;
const pct0 = (n, d) => Math.round(n / d * 100) + '%';
const floor100 = n => fmt(Math.floor(n / 100) * 100) + '+';
// Same rule as buildpages.js: a label nobody in India carries was renamed, so stop rather than print 0.
// 'Not disclosed' is the one label that can honestly reach 0.
const val = (dim, scope, key) => {
  if (key !== 'Not disclosed' && !(A.dims[dim].India || []).some(x => x[0] === key && x[1] > 0)) throw new Error(`"${key}" has no centres in India under ${dim}; the label was probably renamed in the database`);
  const r = (A.dims[dim][scope] || []).find(x => x[0] === key); return r ? r[1] : 0;
};
const known = (dim, scope) => A.scope_totals[scope] - val(dim, scope, 'Not disclosed');
const LONG = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function siteStats() {
  if (!KEY) throw new Error('No publishable key found in console.html');
  const r = await fetch(SUPA + '/rest/v1/rpc/site_stats', { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: '{}' });
  if (!r.ok) throw new Error('site_stats() returned ' + r.status);
  return r.json();
}

(async () => {
  const X = await siteStats();
  const t = A.meta.total_india;
  if (X.india_rows !== t) throw new Error(`site_stats() India count ${X.india_rows} does not match atlas ${t}. Run buildatlas.js first.`);

  const v = {
    as_of: LONG(A.meta.as_of), as_of_iso: A.meta.as_of, year: A.meta.as_of.slice(0, 4),
    world: fmt(A.meta.total_global), world_floor: floor100(A.meta.total_global),
    india: fmt(t), india_floor: floor100(t),
    countries: fmt(A.meta.countries),
    india_cities: fmt(A.cities.length + A.cities_single),
    multi_city: fmt(A.meta.multi_city), multi_city_pct: pc(A.meta.multi_city, t) + '%',
    gen34_pct: pct0(val('generation', 'India', 'Gen 3') + val('generation', 'India', 'Gen 4'), known('generation', 'India')),
    gen4: fmt(val('generation', 'India', 'Gen 4')),
    gen_known: fmt(known('generation', 'India')),
    under500_pct: pct0(val('size', 'India', '1-100') + val('size', 'India', '101-500'), known('size', 'India')),
    size_5000: fmt(val('size', 'India', '5000+')),
    since2023: fmt(val('vintage', 'India', '2023-2026')),
    pharma_india: fmt(val('industry', 'India', 'Pharma & Life Sciences')),
    setup_recorded: fmt(X.setup_recorded), setup_captive: fmt(X.setup_captive), setup_bot: fmt(X.setup_bot),
    setup_jv: fmt(X.setup_jv), setup_blank: fmt(X.setup_blank), setup_captive_acq: fmt(X.setup_captive_via_acq),
    setup_captive_pct: pct0(X.setup_captive, X.setup_recorded),
    pre2015_gen34_pct: pct0(X.pre2015_gen34, X.pre2015_known_gen)
  };
  const SLUG = { Bengaluru: 'bengaluru', Pune: 'pune', Hyderabad: 'hyderabad', 'Delhi NCR': 'ncr', Mumbai: 'mumbai', Chennai: 'chennai' };
  for (const [scope, s] of Object.entries(SLUG)) {
    const n = A.scope_totals[scope];
    v[s] = fmt(n);
    v[s + '_share'] = pc(n, t) + '%';
    v[s + '_since2023'] = fmt(val('vintage', scope, '2023-2026'));
    v[s + '_since2023_pct'] = pc(val('vintage', scope, '2023-2026'), n) + '%';
    v[s + '_dataai_pct'] = pc(val('domain', scope, 'Data, Analytics & AI'), n) + '%';
    v[s + '_pharma'] = fmt(val('industry', scope, 'Pharma & Life Sciences'));
  }
  for (const c of ['Noida', 'Gurugram', 'Greater Noida', 'Coimbatore', 'Ahmedabad', 'Kolkata', 'Kochi']) {
    const r = A.cities.find(x => x[0] === c); if (r) v['city_' + c.toLowerCase().replace(/\s+/g, '_')] = fmt(r[1]);
  }
  // the six-city ranking line used in copy, largest first
  v.top_cities = Object.entries(SLUG).sort((a, b) => A.scope_totals[b[0]] - A.scope_totals[a[0]]).map(([sc]) => `${sc} ${fmt(A.scope_totals[sc])}`).join(', ');

  // The four largest markets outside India, named in prose on the database page. These were typed
  // by hand, so the sentence asserted a ranking that nothing kept true. Generated here instead, so
  // one country overtaking another rewrites the sentence on the next nightly run.
  const THE = new Set(['Philippines', 'Netherlands', 'United Kingdom', 'United States', 'Czech Republic',
    'United Arab Emirates', 'Dominican Republic', 'Bahamas']);
  const article = n => (THE.has(n) ? 'the ' + n : n);
  const top4 = (A.by_country || []).filter(r => r[0] !== 'India').slice(0, 4).map(r => article(r[0]));
  if (top4.length === 4) v.top_countries = top4.slice(0, 3).join(', ') + ' and ' + top4[3];
  // Largest market outside India, with its count, for anywhere that needs the single leader.
  const lead = (A.by_country || []).filter(r => r[0] !== 'India')[0];
  if (lead) { v.top_country = article(lead[0]); v.top_country_n = fmt(lead[1]); }

  // The six largest markets outside India, as name and count pairs, for the global row on /data.
  // Generated rather than typed so a country overtaking another rewrites the tiles on the next
  // nightly run. City level counts are deliberately not published for these: outside India the
  // city field is free text (`BGC (Sun Life Centre`, `NOT BGC`) and would not survive a count.
  (A.by_country || []).filter(r => r[0] !== 'India').slice(0, 6).forEach((r, i) => {
    v['hub' + (i + 1) + '_name'] = r[0];
    v['hub' + (i + 1)] = fmt(r[1]);
  });
  // Parent-market counts for the by-market cards on /consult. Those four numbers were typed by
  // hand and had quietly drifted a long way: the US card read 1,464 against 1,540 live and the
  // Japan card 105 against 77, a quarter out, on a page selling the accuracy of this database.
  // site_stats() counts them now, normalising 'USA' onto 'United States' first, so the nightly
  // run rewrites them like every other figure.
  v.hq_us = fmt(X.hq_us);
  v.hq_uk = fmt(X.hq_uk);
  v.hq_europe = fmt(X.hq_europe);
  v.hq_germany = fmt(X.hq_germany);
  v.hq_japan = fmt(X.hq_japan);

  /* Counts of centres carry a trailing +, because every one of them is a floor rather than a
     final number. The database grows between refreshes, and a centre only enters it once we
     have verified it, so the true count is always at or above what we publish. Writing "1,540"
     claims a precision we do not have; "1,540+" is what we can actually stand behind.

     Percentages, dates, years, names and the survey's own fixed figures are untouched: they are
     not counts that keep moving. Anything that reads as a plain integer here is.

     Where a count is part of stated arithmetic ("these add up to X"), the copy is worded around
     it rather than having a + dropped into a sum.

     Below ten the + is dropped, matching buildpages.js: "5+ joint ventures" reads as a broken
     template rather than a floor, and at that size the exact number is the more useful fact. */
  const NO_PLUS = new Set(['year', 'as_of', 'as_of_iso']);
  for (const k of Object.keys(v)) {
    if (NO_PLUS.has(k)) continue;
    if (typeof v[k] !== 'string' || !/^\d{1,3}(,\d{3})*$/.test(v[k])) continue;
    if (Number(v[k].replace(/,/g, '')) < 10) continue;
    v[k] = v[k] + '+';
  }

  // No run timestamp here on purpose: the file must only change when a figure changes, so the
  // nightly job commits real updates and nothing else.
  const out = { _about: 'Generated by _tools/stats.js. Do not edit by hand; run node _tools/refresh.js.', data_as_of: A.meta.as_of, values: v };
  fs.writeFileSync(S + 'assets/data/site-stats.json', JSON.stringify(out, null, 1) + '\n');
  console.log(`site-stats.json: ${Object.keys(v).length} figures (India ${v.india}, world ${v.world}, as of ${v.as_of})`);
})().catch(e => { console.error('stats.js failed:', e.message); process.exit(1); });
