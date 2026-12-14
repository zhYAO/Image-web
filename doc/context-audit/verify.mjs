import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => readFileSync(new URL(name, import.meta.url));
const json = name => JSON.parse(file(name));
const index = json('inventory.json');
const claims = json('statements.json');
const protocol = json('protocol.json');
const card = json('scorecard.json');
const outcome = json('outcome.json');
const show = process.argv.includes('--statements');

assert.equal(index.revision, protocol.main);
assert.equal(card.protocolSHA256, digest(file('protocol.json')));
assert.equal(git('rev-parse', protocol.commonCode + '^{tree}').toString().trim(), protocol.conditions.A.tree);
const eligible = new Set(index.files.filter(doc => !doc.protected).map(doc => doc.path));
const common = git('ls-tree', '-rz', protocol.commonCode).toString().split('\0')
  .filter(entry => entry && !eligible.has(entry.split('\t')[1]));
for (const arm of Object.values(protocol.conditions)) {
  assert.equal(arm.nonTreatmentFiles, common.length);
  assert.equal(arm.nonTreatmentSHA256, digest(common.join('\0') + '\0'));
}
const tracked = git('ls-tree', '-rz', '--name-only', index.revision).toString().split('\0');
const texts = tracked.filter(path => /\.(md|mdc|markdown|mdx|txt)$/i.test(path) || /(^|\/)\.cursorrules$/.test(path));
assert.deepEqual(index.files.map(f => f.path).sort(), texts.sort());
assert.deepEqual(tracked.filter(p => /(^|\/)SKILL\.md$/i.test(p)), index.repoSkills);
assert.deepEqual(tracked.filter(p => /^\.cursor\/rules\//.test(p)), index.cursorRules);
assert.deepEqual(tracked.filter(p => /^\.codex\//.test(p)), index.codexRules);
for (const anchor of Object.values(index.anchors)) {
  for (const path of [...anchor.owner, ...anchor.checks]) assert.ok(existsSync(join(root, path)), path);
}

// Every gap is blank or Markdown scaffolding. A skipped paragraph must fail.
function checkGap(text, path) {
  const lines = text.split('\n');
  for (const [n, line] of lines.entries()) {
    const s = line.trim();
    if (!s || /^#{1,6} /.test(s) || /^[-*_:|= \t]+$/.test(s)) continue;
    if (/^(?:\x60{3,}|~{3,})[\w+.-]*$/.test(s) || /^<!-- (BEGIN|END):nextjs-agent-rules -->$/.test(s)) continue;
    assert.ok(s.startsWith('|') && /^[ |:\-\t]+$/.test(lines[n + 1]), path + ' has an unclassified statement');
  }
}

const counts = { D: 0, E: 0, J: 0 };
let bytes = 0, spanBytes = 0;
for (const doc of index.files) {
  const source = git('cat-file', 'blob', index.revision + ':' + doc.path);
  assert.equal(source.length, doc.size);
  assert.equal(digest(source), doc.sha256);
  if (doc.protected) {
    assert.equal(digest(readFileSync(join(root, doc.path))), doc.sha256);
    continue;
  }
  if (doc.path === outcome.decisions.retainedPath) {
    const remaining = readFileSync(join(root, doc.path));
    assert.equal(digest(remaining), outcome.decisions.retainedSHA256);
    assert.equal(remaining.length, protocol.conditions.C.rootBytes);
    assert.equal(remaining.toString().trim(), protocol.source.C);
  } else {
    assert.equal(existsSync(join(root, doc.path)), false, doc.path);
  }
  bytes += doc.size;
  const spans = Object.entries(claims[doc.path]).flatMap(([key, items]) =>
    items.map(([start, end]) => ({ key, start, end }))).sort((a, b) => a.start - b.start);
  const local = {};
  let cursor = 0, line = 1;
  for (const { key, start, end } of spans) {
    const [category, topic] = key.replace(/!$/, '').split('.');
    assert.ok(start >= cursor && end > start && end <= doc.size, doc.path);
    assert.ok(category in counts && topic in index.anchors);
    if (category === 'E') assert.ok(index.anchors[topic].checks.length);
    const skip = source.subarray(cursor, start).toString();
    const text = source.subarray(start, end).toString();
    assert.ok(!text.includes('\uFFFD') && text.trim(), doc.path);
    checkGap(skip, doc.path);
    spanBytes += end - start;
    line += skip.split('\n').length - 1;
    if (show) console.log(JSON.stringify({ path: doc.path, line, start, end, key, text: text.trim() }));
    line += text.split('\n').length - 1;
    cursor = end;
    counts[category]++;
    local[category] = (local[category] ?? 0) + 1;
  }
  checkGap(source.subarray(cursor).toString(), doc.path);
  assert.deepEqual(local, doc.counts);
}
const m7 = '../separation/20261106-m7-readiness/';
const proof = json(m7 + 'readiness-proof.json');
const report = index.files.find(f => f.path === 'doc/separation/20261106-m7-readiness/README.md');
assert.equal(report.sha256, proof.sourceHashes['README.md']);
assert.deepEqual(index.fixedEvidence.map(f => f.path),
  tracked.filter(p => p.startsWith('doc/separation/') && !eligible.has(p)).sort());
for (const item of index.fixedEvidence) {
  const evidence = readFileSync(join(root, item.path));
  assert.equal(evidence.length, item.size);
  assert.equal(digest(evidence), item.sha256);
}
assert.equal(spanBytes, outcome.segmentation.spanBytes);
assert.equal(bytes, protocol.conditions.A.eligibleBytes);
assert.equal(Object.keys(claims).length, protocol.conditions.A.eligibleCount);
assert.deepEqual(counts, index.totals);
assert.equal(counts.D + counts.E + counts.J, index.units);

const median = three => [...three].sort((a, b) => a - b)[1];
const plan = json('schedule.json');
assert.equal(digest(file('schedule.json')), protocol.scheduleSHA256);
assert.equal(plan.length, 18);
assert.equal(new Set(plan.map(run => run.id)).size, 18);
assert.equal(card.rows.length, 18);
const anonymous = card.rows.map(({ id, task, diffSHA256, artifactSHA256, eligible, probes, build, tests,
  judgeImplementation, judgeRegression, score, reason, verdictSHA256, probeSHA256 }) =>
  ({ id, task, diffSHA256, artifactSHA256, eligible, probes, build, tests, judgeImplementation, judgeRegression,
    score, reason, verdictSHA256, probeSHA256 })).sort((a, b) => a.id.localeCompare(b.id));
assert.equal(digest(JSON.stringify({ sealedUTC: card.sealedUTC, rows: anonymous }, null, 2) + '\n'), card.sealedSHA256);
assert.equal(new Set(card.rows.flatMap(r => [r.solverTraceSHA256, r.judgeTraceSHA256])).size, 36);
for (const row of card.rows) {
  const { id, task, arm, rep, probes, build, tests, judgeImplementation, judgeRegression } = row;
  assert.deepEqual(plan.find(run => run.id === id), { id, task, arm, rep });
  assert.equal(row.residentBytes, protocol.conditions[arm].rootBytes);
  for (const [field, exposures] of [['readText', 'opened'], ['searchText', 'hits'], ['visibleText', 'visibleDocLines']]) {
    const exposed = index.files.filter(f => f[exposures].includes(id)).map(f => f.path).sort();
    assert.deepEqual([...row[field]].sort(), exposed);
  }
  assert.match(probes, /^[01]{8}$/);
  const extras = [build, tests, judgeImplementation, judgeRegression];
  assert.ok(extras.every(n => n === 0 || n === 1));
  const total = 2 * probes.replaceAll('0', '').length + extras.reduce((a, b) => a + b);
  assert.equal(row.score, row.eligible ? total : 0);
}
for (const task of Object.keys(protocol.tasks)) {
  assert.equal(digest(file('probes/' + task + '.mjs')), protocol.frozenSHA256[task + '.mjs']);
  const rows = card.rows.filter(r => r.task === task);
  assert.deepEqual(card.failures[task], protocol.tasks[task].probes.map((_, i) =>
    rows.filter(r => r.probes[i] === '0').length));
}
let winner = 'C', best = -Infinity;
for (const arm of ['C', 'B', 'A']) {
  const means = [1, 2, 3].map(rep => {
    const rows = card.rows.filter(r => r.arm === arm && r.rep === rep);
    assert.deepEqual(rows.map(r => r.task).sort(), Object.keys(protocol.tasks).sort());
    return (rows[0].score + rows[1].score) / 2;
  });
  const score = median(means);
  assert.deepEqual(card.summary[arm].roundMeans, means);
  assert.equal(card.summary[arm].median, score);
  assert.equal(card.summary[arm].threshold, arm === 'C' ? null : best + 2);
  assert.equal(card.summary[arm].promoted, arm !== 'C' && score >= best + 2);
  if (score >= best + 2) winner = arm;
  best = Math.max(best, score);
}
assert.equal(winner, card.winner);
assert.equal(winner, outcome.winner);
const repeated = [];
for (const [task, failures] of Object.entries(card.failures)) {
  failures.forEach((n, i) => { if (n >= 2) repeated.push([task, i + 1]); });
}
const recurrence = outcome.recurring;
assert.deepEqual(repeated, [[recurrence.task, recurrence.group]]);
assert.deepEqual(card.rows.filter(r => r.task === recurrence.task && r.probes[recurrence.group - 1] === '0')
  .map(r => r.id).sort(), recurrence.caught);
assert.deepEqual(card.rows.filter(r => !r.build).map(r => r.id), outcome.strictTypeFailures.map(r => r.id));
for (const [task, results] of Object.entries(outcome.recheck)) {
  const [source, test] = protocol.tasks[task].files;
  assert.equal(digest(readFileSync(join(root, source))), results.sourceSHA256);
  assert.equal(digest(readFileSync(join(root, test))), results.testSHA256);
  assert.deepEqual(results.probes, Array.from({ length: 3 }, () => Array(8).fill(1)));
}
console.error(JSON.stringify({ files: texts.length, bytes, counts, runs: plan.length, winner }));

if (process.argv.includes('--probes')) {
  const frontend = createRequire(join(root, 'apps/frontend/package.json'));
  const esbuild = createRequire(frontend.resolve('vite'))('esbuild');
  const work = mkdtempSync(join(tmpdir(), 'context-check-'));
  try {
    for (const [name, task] of Object.entries(protocol.tasks)) {
      esbuild.buildSync({
        entryPoints: [join(root, task.files[0])], bundle: true, platform: 'node', target: 'node24',
        format: 'esm', minifyWhitespace: true, legalComments: 'none', charset: 'utf8',
        outfile: join(work, 'module.mjs'),
      });
      writeFileSync(join(work, 'exercise.mjs'), file('probes/' + name + '.mjs'));
      const result = execFileSync(process.execPath, ['--max-old-space-size=384', 'exercise.mjs'],
        { cwd: work, encoding: 'utf8', timeout: 40_000 });
      assert.deepEqual(JSON.parse(result), Array(task.probes.length).fill(1), name);
      console.error(name, result.trim());
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const evidence = process.argv.indexOf('--evidence');
if (evidence > 0) {
  const dir = process.argv[evidence + 1];
  const read = (...parts) => readFileSync(join(dir, ...parts));
  const ledger = read('results', 'trace-audit.json');
  assert.equal(digest(ledger), card.traceAuditSHA256);
  assert.equal(digest(read('results', 'blind-scores.json')), card.sealedSHA256);
  const traces = JSON.parse(ledger);
  for (const [name, expected] of Object.entries(protocol.frozenSHA256)) {
    assert.equal(digest(read('tools', name)), expected);
  }
  for (const [arm, condition] of Object.entries(protocol.conditions)) {
    const tree = read('conditions', arm + '.tree').toString().split('\0').filter(Boolean);
    assert.deepEqual(tree.filter(entry => !eligible.has(entry.split('\t')[1])), common);
    assert.equal(tree.length - common.length, condition.eligibleCount);
  }
  const sessions = new Set();
  for (const row of card.rows) {
    const { id } = row;
    for (const [folder, group, key] of [
      ['raw', 'solvers', 'solverTraceSHA256'], ['reviews', 'judges', 'judgeTraceSHA256'],
    ]) {
      const trace = traces[group][id];
      sessions.add(trace.session);
      assert.equal(trace.ledger['rollout0.jsonl'], row[key]);
      const attempt = traces.attempts.filter(p => p.startsWith(folder + '/' + id + '/'));
      assert.equal(attempt.length, 1);
      for (const [name, sha] of Object.entries(trace.ledger)) {
        assert.equal(digest(read(attempt[0], name)), sha, name);
      }
    }
    for (const [name, sha] of [
      ['change.diff', row.diffSHA256], ['module.mjs', row.artifactSHA256],
      ['automated.json', row.probeSHA256], ['verdict.json', row.verdictSHA256],
    ]) {
      if (sha) assert.equal(digest(read('blind', id, name)), sha, name);
    }
  }
  assert.equal(sessions.size, 36);
  console.error('Verified all 36 session ledgers and 18 sets of blind evidence.');
}
