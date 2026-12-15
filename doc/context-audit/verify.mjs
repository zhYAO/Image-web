import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => readFileSync(new URL(name, import.meta.url));
const json = name => JSON.parse(file(name));
const protocol = json('protocol.json');
const probesOnly = process.argv.includes('--probes-only');
if (probesOnly) {
  assert.deepEqual(process.argv.slice(2), ['--probes-only'], 'Run live probes separately from evidence verification');
  runCurrentProbes();
  process.exit(0);
}

// Historical assertions refer to the audited checkout. Only live probes use today's code.
const snapshot = '63ea0ce38cd7c7bcd131c346aa940dbb01c5d0f2';
const archived = path => git('cat-file', 'blob', snapshot + ':' + path);
const paths = new Set(git('ls-tree', '-rz', '--name-only', snapshot).toString().split('\0'));
for (const name of ['protocol', 'inventory', 'statements', 'schedule', 'scorecard', 'outcome']) {
  const path = name + '.json';
  assert.equal(digest(file(path)), digest(archived('doc/context-audit/' + path)), path);
}
const index = json('inventory.json');
const claims = json('statements.json');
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
assert.equal(index.sourceFiles, texts.length);
assert.equal(index.bytes, index.files.reduce((sum, f) => sum + f.size, 0));
assert.equal(index.eligible, eligible.size);
assert.equal(index.eligibleBytes, protocol.conditions.A.eligibleBytes);
assert.equal(index.files.filter(f => f.action === 'removed').length, outcome.decisions.removedFiles);
assert.equal(index.eligibleBytes - protocol.conditions.C.rootBytes, outcome.decisions.removedBytes);
assert.deepEqual(tracked.filter(p => /(^|\/)SKILL\.md$/i.test(p)), index.repoSkills);
assert.deepEqual(tracked.filter(p => /^\.cursor\/rules\//.test(p)), index.cursorRules);
assert.deepEqual(tracked.filter(p => /^\.codex\//.test(p)), index.codexRules);
for (const anchor of Object.values(index.anchors)) {
  for (const path of [...anchor.owner, ...anchor.checks]) assert.ok(paths.has(path), path);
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
const judgments = {};
let bytes = 0, spanBytes = 0, historical = 0;
for (const doc of index.files) {
  const source = git('cat-file', 'blob', index.revision + ':' + doc.path);
  assert.equal(source.length, doc.size);
  assert.equal(digest(source), doc.sha256);
  if (doc.protected) {
    assert.equal(digest(archived(doc.path)), doc.sha256);
    continue;
  }
  if (doc.path === outcome.decisions.retainedPath) {
    const remaining = archived(doc.path);
    assert.equal(digest(remaining), outcome.decisions.retainedSHA256);
    assert.equal(remaining.length, outcome.decisions.retainedBytes);
    assert.equal(remaining.length, protocol.conditions.C.rootBytes);
    assert.equal(remaining.toString().trim(), protocol.source.C);
  } else {
    assert.equal(paths.has(doc.path), false, doc.path);
  }
  bytes += doc.size;
  const spans = Object.entries(claims[doc.path]).flatMap(([key, items]) =>
    items.map(([start, end]) => ({ key, start, end }))).sort((a, b) => a.start - b.start);
  const local = {};
  const clauses = new Map();
  let cursor = 0, line = 1;
  for (const { key, start, end } of spans) {
    const [category, topic] = key.replace(/!$/, '').split('.');
    assert.ok(start >= cursor && end > start && end <= doc.size, doc.path);
    assert.ok(category in counts && topic in index.anchors);
    if (category === 'E') assert.ok(index.anchors[topic].checks.length);
    if (category === 'J') judgments[topic] = (judgments[topic] ?? 0) + 1;
    if (key.endsWith('!')) historical++;
    const skip = source.subarray(cursor, start).toString();
    const text = source.subarray(start, end).toString();
    assert.ok(!text.includes('\uFFFD') && text.trim(), doc.path);
    checkGap(skip, doc.path);
    spanBytes += end - start;
    line += skip.split('\n').length - 1;
    if (show) {
      const first = line + text.match(/^\s*/)[0].split('\n').length - 1;
      const clause = (clauses.get(first) ?? 0) + 1;
      clauses.set(first, clause);
      console.log(JSON.stringify({
        path: doc.path, line: first, clause, toLine: first + text.trim().split('\n').length - 1,
        start, end, key, text: text.trim(),
      }));
    }
    line += text.split('\n').length - 1;
    cursor = end;
    counts[category]++;
    local[category] = (local[category] ?? 0) + 1;
  }
  checkGap(source.subarray(cursor).toString(), doc.path);
  assert.deepEqual(local, doc.counts);
}
const proof = JSON.parse(archived('doc/separation/20261106-m7-readiness/readiness-proof.json'));
const report = index.files.find(f => f.path === 'doc/separation/20261106-m7-readiness/README.md');
assert.equal(report.sha256, proof.sourceHashes['README.md']);
assert.deepEqual(index.fixedEvidence.map(f => f.path),
  tracked.filter(p => p.startsWith('doc/separation/') && !eligible.has(p)).sort());
for (const item of index.fixedEvidence) {
  const evidence = archived(item.path);
  assert.equal(evidence.length, item.size);
  assert.equal(digest(evidence), item.sha256);
}
assert.equal(spanBytes, outcome.segmentation.spanBytes);
assert.equal(historical, outcome.segmentation.historicalOrIndex);
assert.deepEqual(judgments, outcome.segmentation.J);
assert.equal(bytes, protocol.conditions.A.eligibleBytes);
assert.equal(Object.keys(claims).length, protocol.conditions.A.eligibleCount);
assert.deepEqual(counts, index.totals);
assert.equal(counts.D + counts.E + counts.J, index.units);

const kit = outcome.receiverKit;
const components = Object.keys(kit.sources).sort();
const kitHashes = read => Object.fromEntries(components.map(key => [key, digest(read(kit.sources[key]))]));
const oldKit = kitHashes(path => git('cat-file', 'blob', index.revision + ':' + path));
const newKit = kitHashes(archived);
assert.equal(digest(JSON.stringify(oldKit)), kit.before);
assert.equal(digest(JSON.stringify(newKit)), kit.after);
assert.deepEqual(components.filter(key => oldKit[key] !== newKit[key]).map(k => kit.sources[k]), kit.changed);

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
  for (const [pair, differences] of Object.entries(outcome.roundDifferences)) {
    const [a, b] = pair.split('-');
    const score = (arm, rep) => rows.find(r => r.arm === arm && r.rep === rep).score;
    assert.deepEqual(differences[task], [1, 2, 3].map(rep => score(a, rep) - score(b, rep)));
  }
}
assert.deepEqual(outcome.initialCached, Object.fromEntries(
  Object.entries(Object.groupBy(card.rows, row => row.firstCached)).map(([key, rows]) => [key, rows.length])));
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
  const tokens = card.rows.filter(r => r.arm === arm).map(r => r.firstInput).sort((a, b) => a - b);
  assert.equal((tokens[2] + tokens[3]) / 2, outcome.firstInputMedian[arm]);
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
  assert.equal(digest(archived(source)), results.sourceSHA256);
  assert.equal(digest(archived(test)), results.testSHA256);
  assert.deepEqual(results.probes, Array.from({ length: 3 }, () => Array(8).fill(1)));
}
console.error(JSON.stringify({ snapshot, files: texts.length, bytes, counts, runs: plan.length, historicalWinner: winner }));

if (process.argv.includes('--probes')) runCurrentProbes();

function runCurrentProbes() {
  const frontend = createRequire(join(root, 'apps/frontend/package.json'));
  const esbuild = createRequire(frontend.resolve('vite'))('esbuild');
  const work = mkdtempSync(join(tmpdir(), 'context-check-'));
  try {
    for (const [name, task] of Object.entries(protocol.tasks)) {
      const probe = file('probes/' + name + '.mjs');
      assert.equal(digest(probe), protocol.frozenSHA256[name + '.mjs']);
      esbuild.buildSync({
        entryPoints: [join(root, task.files[0])], bundle: true, platform: 'node', target: 'node24',
        format: 'esm', minifyWhitespace: true, legalComments: 'none', charset: 'utf8',
        outfile: join(work, 'module.mjs'),
      });
      writeFileSync(join(work, 'exercise.mjs'), probe);
      const result = execFileSync(process.execPath, ['--max-old-space-size=384', 'exercise.mjs'],
        { cwd: work, encoding: 'utf8', timeout: 40_000 });
      assert.deepEqual(JSON.parse(result), Array(task.probes.length).fill(1), name);
      console.error('Current checkout:', name, result.trim());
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
  assert.equal(traces.attempts.length, outcome.fullAttempts);
  assert.equal(traces.attempts.length, 2 * plan.length);
  const solvers = Object.values(traces.solvers);
  const judges = Object.values(traces.judges);
  assert.equal(new Set([...solvers, ...judges].map(t => t.cwd)).size, traces.attempts.length);
  assert.ok(Date.parse(protocol.registeredUTC) < Math.min(...solvers.map(t => t.start)) * 1000);
  assert.ok(Math.max(...solvers.map(t => t.end)) < Math.min(...judges.map(t => t.start)));
  assert.ok(Math.max(...judges.map(t => t.end)) * 1000 < Date.parse(card.sealedUTC));
  for (const [name, expected] of Object.entries(protocol.frozenSHA256)) {
    assert.equal(digest(read('tools', name)), expected);
  }
  const original = path => git('cat-file', 'blob', index.revision + ':' + path).toString();
  const lines = (path, ...numbers) => {
    const contents = original(path).split('\n');
    return numbers.map(n => contents[n - 1]).join('\n') + '\n';
  };
  const minimal = protocol.source.C + '\n';
  const rootText = {
    A: original('AGENTS.md'),
    B: minimal + '\n' + lines('AGENTS.md', 3, 4) + lines('AGENTS.md', 17).split('。')[0] + '。\n'
      + lines('AGENTS.md', 45) + '\n' + lines('README.md', 30, 32),
    C: minimal,
  };
  const domainWeb = lines('apps/web/AGENTS.md', ...Array.from({ length: 15 }, (_, i) => i + 20));
  const gitBlob = text => createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0' + text).digest('hex');
  for (const [arm, condition] of Object.entries(protocol.conditions)) {
    const tree = read('conditions', arm + '.tree').toString().split('\0').filter(Boolean);
    assert.deepEqual(tree.filter(entry => !eligible.has(entry.split('\t')[1])), common);
    assert.equal(tree.length - common.length, condition.eligibleCount);
    const treatment = tree.filter(entry => eligible.has(entry.split('\t')[1]));
    let size = 0;
    for (const entry of treatment) {
      const [meta, path] = entry.split('\t');
      if (arm !== 'A') assert.ok(path === 'AGENTS.md' || (arm === 'B' && path === 'apps/web/AGENTS.md'));
      const text = path === 'AGENTS.md' ? rootText[arm] : arm === 'B' ? domainWeb : original(path);
      assert.equal(meta, '100644 blob ' + gitBlob(text), path);
      size += Buffer.byteLength(text);
    }
    assert.equal(size, condition.eligibleBytes);
  }
  const sessions = new Set();
  for (const row of card.rows) {
    const { id } = row;
    const solver = traces.solvers[id], judge = traces.judges[id];
    assert.equal(solver.model, protocol.solver);
    assert.equal(judge.model, protocol.judge);
    assert.equal(solver.taskPrompt, digest(protocol.tasks[row.task].prompt));
    assert.deepEqual(Object.keys(solver.resident), ['AGENTS.md']);
    assert.equal(solver.resident['AGENTS.md'].size, row.residentBytes);
    assert.equal(solver.resident['AGENTS.md'].sha256, digest(rootText[row.arm]));
    assert.equal(row.firstInput, solver.firstInput);
    assert.equal(row.firstCached, solver.firstCached);
    assert.deepEqual(solver.tools, row.tools);
    assert.equal(solver.toolErrors.length, 0);
    assert.equal(judge.calls, 0);
    assert.deepEqual(judge.resident, {});
    const prompt = [protocol.judgeRubric, '目标行为为' + protocol.judgeTargets[row.task],
      '<diff>', read('blind', id, 'change.diff'), '</diff>', '<build>', read('blind', id, 'module.mjs'), '</build>', ''].join('\n');
    assert.equal(digest(prompt), judge.taskPrompt, id);
    for (const [key, docs] of Object.entries({
      resident: solver.resident, listed: solver.listed, opened: solver.opened,
      hits: solver.hits, visibleDocLines: solver.visibleDocLines,
    })) {
      const paths = index.files.filter(f => f[key].includes(id)).map(f => f.path);
      assert.deepEqual(Object.keys(docs).filter(p => texts.includes(p)).sort(), paths.sort());
    }
    for (const [folder, group, key] of [
      ['raw', 'solvers', 'solverTraceSHA256'], ['reviews', 'judges', 'judgeTraceSHA256'],
    ]) {
      const trace = traces[group][id];
      assert.equal(trace.base, outcome.logs[group].baseSHA256);
      sessions.add(trace.session);
      assert.equal(trace.ledger['rollout0.jsonl'], row[key]);
      const attempt = traces.attempts.filter(p => p.startsWith(folder + '/' + id + '/'));
      assert.equal(attempt.length, 1);
      if (group === 'solvers') {
        const { commit, nonTreatmentFiles, nonTreatmentSHA256 } = protocol.conditions[row.arm];
        assert.deepEqual(JSON.parse(read(attempt[0], 'state.json')), {
          clean: true, commits: 1, remote: '', commit, nonTreatmentFiles, nonTreatmentSHA256,
        });
      }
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
