// Load-tests the public search's rate limit (web/07): 100 searches in about a minute from this
// machine, then counts the answers. Expect 5 × 200, then 403 (human check) for the rest of the
// first 20, and 429 after that.
//   node scripts/search-load-test.mjs [api-url] [count]
// Each search is logged and counts against this IP's hour; run it against local or staging only.
const api = (process.argv[2] ?? 'http://localhost:3000').replace(/\/+$/, '');
const count = Number(process.argv[3] ?? 100);
const gapMs = 60_000 / count;
const statuses = {};
for (let i = 0; i < count; i++) {
  const q = `LOAD${String(i).padStart(4, '0')}`;
  const res = await fetch(`${api}/v1/public/search?q=${q}`).catch(() => ({ status: 0 }));
  statuses[res.status] = (statuses[res.status] ?? 0) + 1;
  await new Promise((r) => setTimeout(r, gapMs));
}
console.log(`${count} searches to ${api}:`, statuses);
if ((statuses[200] ?? 0) > 20) {
  console.error('Not blocked: a script got more than 20 answers.');
  process.exit(1);
}
