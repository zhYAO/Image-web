import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

// The ordinary transaction tests end with a rollback. Set up another real,
// committed order so a second connection sees the very same selected proof.
// Uses the two connections to the disposable local test database only.
export async function retouchConcurrency(one, two) {
  const fixture = fs.readFileSync(new URL('./database/commerce_retouch.test.sql', import.meta.url), 'utf8');
  const start = fixture.indexOf('savepoint proof_included;');
  const end = fixture.indexOf('savepoint no_cost_edit;');
  assert(start > 0 && end > start);
  await one.query(
    fixture.slice(0, end).replace('create extension if not exists pgtap with schema extensions;', '') +
      "select pg_temp.store('accepted',pg_temp.write_photos(pg_temp.approved(),1));commit;",
  );
  const {
    rows: [{ owner, task, slot }],
  } = await one.query(
    "select pg_temp.rid('owner') owner, pg_temp.rv('accepted')->>'id' task, pg_temp.rid('look') slot",
  );
  const purchase = async (slotId = slot) => {
    const input = {
      taskId: task,
      revision: 2,
      slotIds: [slotId],
      retouch: { stage: 'accepted' },
      requestId: randomUUID(),
    };
    const {
      rows: [{ billing }],
    } = await one.query(
      "select public.credit_dispatch($1,'quote',jsonb_build_object('action','commerce','input',$2::jsonb))-'items' as billing",
      [owner, input],
    );
    return { ...input, billing, requestHash: randomUUID(), correlationId: randomUUID() };
  };
  const submit = async (c, body) =>
    (await c.query("select public.credit_dispatch($1,'commerce',$2) as task", [owner, body])).rows[0].task;
  // A legacy/direct request has no retouch key at all. The stored accepted
  // revision must refuse it before any reservation, including for the proof.
  const unmarked = await purchase();
  delete unmarked.retouch;
  await assert.rejects(submit(one, unmarked), { message: 'retouch_conflict' });
  const cover = await purchase((await one.query("select pg_temp.rid('hero') id")).rows[0].id);
  delete cover.retouch;
  await assert.rejects(submit(two, cover), { message: 'retouch_conflict' });
  const a = await purchase();
  const b = await purchase();
  const both = await Promise.allSettled([submit(one, a), submit(two, b)]);
  const won = both.findIndex((v) => v.status === 'fulfilled');
  assert(won >= 0, 'no transaction acquired the task');
  const denied = both[1 - won];
  assert.equal(denied.status, 'rejected');
  assert.equal(denied.reason.message, 'retouch_conflict');
  const request = [a, b][won];
  const duplicate = await submit(two, request);
  assert.equal(duplicate.runs.length, 2);
  assert.equal(duplicate.runs[1].requestId, request.requestId);
  assert.deepEqual(duplicate.runs[1].items, both[won].value.runs[1].items);
  const {
    rows: [{ runs, reservations }],
  } = await one.query(
    'select (select count(*)::int from public.commerce_runs where task_id=$1) runs,' +
      '(select count(*)::int from private.credit_operations where user_id=$2 and original_generation_id is not null) reservations',
    [task, owner],
  );
  assert.equal(runs, 2);
  assert.equal(reservations, 2);
  console.log('RETOUCH_TWO_CONNECTION_PASS: one paid remainder, one refusal and idempotent recovery');
}
