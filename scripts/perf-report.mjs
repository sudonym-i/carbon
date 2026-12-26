/**
 * Compare perf/results/*.json with perf/budgets.json (and perf/baseline.json,
 * if present, for the change since the baseline). Exits 1 on a budget breach.
 *
 *   node scripts/perf-report.mjs                 # table + budget check
 *   node scripts/perf-report.mjs --warn          # report breaches, exit 0
 *   node scripts/perf-report.mjs --counts        # check only `$counts`, which hold on any machine; a missing one fails too
 *   node scripts/perf-report.mjs --save-baseline # store current results as the baseline
 *   node scripts/perf-report.mjs --markdown      # GitHub step-summary table
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../perf/', import.meta.url));
const args = new Set(process.argv.slice(2));
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

const results = {};
for (const f of existsSync(root + 'results') ? readdirSync(root + 'results') : []) if (f.endsWith('.json')) results[f.replace(/\.json$/, '')] = read(root + 'results/' + f);
if (!Object.keys(results).length) {
  console.error('No results in perf/results/. Run `pnpm perf` first.');
  process.exit(1);
}

if (args.has('--save-baseline')) {
  writeFileSync(root + 'baseline.json', JSON.stringify(results, null, 2) + '\n');
  console.log('Saved perf/baseline.json');
  process.exit(0);
}

const { $counts: counts, ...budgets } = read(root + 'budgets.json');
const countsOnly = args.has('--counts');
/** Limits for a metric: counts always apply, times unless only counts are checked. */
const budgetOf = (suite, name) => counts[suite]?.[name] ?? (countsOnly ? undefined : budgets[suite]?.[name]);
const baseline = existsSync(root + 'baseline.json') ? read(root + 'baseline.json') : {};
const rows = [];
let breaches = 0;
let missing = 0;

for (const [suite, metrics] of Object.entries(results)) {
  for (const [name, m] of Object.entries(metrics)) {
    const budget = budgetOf(suite, name);
    if (countsOnly && !budget) continue;
    const checks = budget ? Object.entries(budget).map(([stat, max]) => ({ stat, max, ok: m[stat] <= max })) : [];
    const failed = checks.filter((c) => !c.ok);
    breaches += failed.length;
    const base = baseline[suite]?.[name]?.median;
    const delta = base ? `${m.median >= base ? '+' : ''}${(((m.median - base) / base) * 100).toFixed(0)}%` : '';
    rows.push({
      suite,
      metric: name,
      median: `${m.median} ${m.unit}`,
      p95: `${m.p95} ${m.unit}`,
      n: m.n,
      'vs baseline': delta,
      budget: checks.map((c) => `${c.stat} ≤ ${c.max}`).join(', '),
      status: !checks.length ? '' : failed.length ? `OVER (${failed.map((c) => c.stat).join(', ')})` : 'ok',
    });
  }
}
for (const limits of countsOnly ? [counts] : [counts, budgets]) {
  for (const [suite, metrics] of Object.entries(limits)) {
    for (const name of suite.startsWith('$') ? [] : Object.keys(metrics)) if (!results[suite]?.[name]) missing++;
  }
}

if (args.has('--markdown')) {
  const cols = Object.keys(rows[0]);
  console.log(`| ${cols.join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`);
  for (const r of rows) console.log(`| ${cols.map((c) => String(r[c]).replace(/\|/g, '\\|')).join(' | ')} |`);
} else console.table(rows);

if (missing) console.log(`${missing} budgeted metric(s) have no result (suite not run).`);
if (missing && countsOnly) process.exitCode = 1;
if (breaches) {
  console.log(`${breaches} budget breach(es).`);
  // In CI (report only), flag each breach as an annotation on the run.
  if (process.env.GITHUB_ACTIONS && !args.has('--markdown')) {
    for (const r of rows.filter((r) => r.status.startsWith('OVER'))) {
      console.log(`::warning title=Perf budget::${r.suite} / ${r.metric}: median ${r.median}, p95 ${r.p95} (budget ${r.budget})`);
    }
  }
  if (!args.has('--warn')) process.exit(1);
} else console.log('All measured metrics are within budget.');
