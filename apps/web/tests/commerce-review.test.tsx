import { afterEach, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { reviewChecks, Review, rememberProofs } from '@/features/commerce/workbench/Review';
import { outputsOf } from '@/features/commerce/workbench/delivery';
import { completed, draft, id } from './workbench-fixtures';
import type { CommerceInspection } from '@zimage/domain';

const sample = { digest: 'a'.repeat(64), structure: 'b'.repeat(128), texture: '1'.repeat(64), edges: [] };
const inspection: CommerceInspection = { version: 1, source: sample, final: sample };
function fixture() {
  const t = completed(draft());
  const rows = outputsOf(t).map((o) => ({ ...o, proof: { blob: new Blob(), inspection } }));
  return { t, rows };
}
afterEach(() => sessionStorage.clear());
it('keeps raw comparison warnings separate from manual keep, reject and owner state', () => {
  const { t, rows } = fixture(),
    owner = id();
  const notes = reviewChecks(owner, t, rows);
  expect(notes[rows[0]!.id]?.join('')).toMatch(/第 2 张.*重复/);
  const item = rows[0]!;
  const view = (user: string) => (
    <Review owner={user} task={t} item={item} format="png" notes={notes[item.id] ?? []} />
  );
  const { rerender } = render(view(owner));
  fireEvent.click(screen.getByText(/处请核对/));
  fireEvent.click(screen.getByText('待核实'));
  expect(screen.getByText('待核实，需补充实物依据')).toBeVisible();
  rerender(view(id()));
  expect(screen.queryByText('待核实，需补充实物依据')).toBeNull();
  rerender(view(owner));
  expect(screen.getByText('待核实，需补充实物依据')).toBeVisible();
  fireEvent.click(screen.getByText('撤销'));
  expect(screen.getByText(/处请核对/)).toBeVisible();
  fireEvent.click(screen.getByText('需要调整'));
  expect(screen.getByText(/有问题，暂不用于上架/)).toBeVisible();
  rerender(view(id()));
  expect(screen.queryByText(/有问题，暂不用于上架/)).toBeNull();
  rerender(view(owner));
  expect(screen.getByText(/有问题，暂不用于上架/)).toBeVisible();
  item.frame = { fit: 'cover', x: 0, y: 1 };
  rerender(view(owner));
  expect(screen.queryByText(/有问题，暂不用于上架/)).toBeNull();
});
it('checks the same role in a split batch and discards evidence from other users and tasks', () => {
  const a = fixture(),
    b = fixture(),
    owner = id(),
    family = id();
  a.t.editor!.direction!.family = b.t.editor!.direction!.family = family;
  rememberProofs(owner, a.t, a.rows);
  expect(reviewChecks(owner, b.t, b.rows)[b.rows[0]!.id]?.join('')).toMatch(/同批/);
  expect(reviewChecks(id(), b.t, b.rows)[b.rows[0]!.id]?.join('')).not.toMatch(/同批/);
  expect(reviewChecks(owner, a.t, a.rows)[a.rows[0]!.id]?.join('')).not.toMatch(/同批/);
});

it('flags a missed horizontal camera on an elongated flatlay without presuming a cut or silently changing it', () => {
  const d = draft(),
    photo = d.photos[0]!;
  photo.report = {
    recent: [],
    historyAvailable: true,
    profile: {
      version: 1,
      fingerprint: '1'.repeat(32),
      structure: '1'.repeat(16),
      tone: 'neutral',
      ground: 'mixed',
      light: 'mid',
      contrast: 'soft',
      clarity: 'usable',
      palette: ['222222'],
      angle: 'even',
      geometry: { axis: 'diagonal', busy: false },
    },
  };
  const task = completed(d);
  const item = outputsOf(task)[1]!;
  item.proof = { inspection: { ...inspection, source: { ...sample, axis: 'diagonal' } } };
  const check = () => reviewChecks('tester', task, [item])[item.id]?.join('');
  expect(check()).toContain('水平');
  item.proof.inspection!.source.axis = 'horizontal';
  expect(check()).not.toContain('水平');
  item.frame = { fit: 'cover', x: 0.5, y: 0.5 };
  expect(check()).toContain('手动裁切');
  item.proof.inspection!.source.axis = 'diagonal';
  task.brief.description = '保持原图角度，禁止旋转';
  expect(check()).not.toContain('水平');
  expect(task.runs).toHaveLength(1);
});

it('checks separate uploads at the same role without treating a different product as a matched SKU', () => {
  const a = fixture(),
    b = fixture(),
    owner = id();
  for (const [item, value] of [
    [a, 'a'],
    [b, 'b'],
  ] as const) {
    item.t.editor!.direction!.inputs[0]!.profile = {
      version: 1,
      fingerprint: value.repeat(32),
      structure: '1'.repeat(16),
      tone: 'cool',
      ground: 'light',
      light: 'mid',
      contrast: 'soft',
      clarity: 'usable',
      palette: ['444444'],
      angle: 'even',
    };
  }
  rememberProofs(owner, a.t, a.rows);
  const row = b.rows[0]!;
  const history = () => reviewChecks(owner, b.t, [row])[row.id]?.join('');
  expect(history()).toContain('近期其他商品');
  expect(history()).not.toContain('同图方案');
  expect(reviewChecks(id(), b.t, [row])[row.id]?.join('')).not.toContain('其他商品');
  row.slot!.role = '另一种用途';
  expect(history()).not.toContain('其他商品');
  row.slot!.role = a.rows[0]!.slot!.role;
  row.slot!.shoot!.source = 'white';
  expect(history()).not.toContain('其他商品');
});

it('flags recurring planned backgrounds separately from actual pixel similarity, allowing a new detail or locked light', () => {
  const a = fixture(),
    b = fixture(),
    owner = id(),
    family = id();
  a.t.editor!.direction!.family = b.t.editor!.direction!.family = family;
  const first = a.rows[0]!,
    second = b.rows[0]!;
  const distinct = { ...sample, digest: 'c'.repeat(64), structure: '5'.repeat(128) };
  second.proof!.inspection = { version: 1, source: distinct, final: distinct };
  second.slot!.shoot = structuredClone(first.slot!.shoot!);
  rememberProofs(owner, a.t, [first]);
  const hints = () => reviewChecks(owner, b.t, [second])[second.id]?.join('');
  expect(hints()).toContain('布景方案相同');
  expect(hints()).not.toMatch(/像素重复|明暗布局接近/);
  const shot = second.slot!.shoot!;
  const env = shot.environment;
  shot.environment = (env + 1) % 16;
  expect(hints()).not.toContain('布景方案相同');
  shot.environment = env;
  second.slot!.instruction = '局部特写';
  expect(hints()).not.toContain('布景方案相同');
  second.slot!.instruction = '';
  shot.mood = 'night';
  expect(hints()).not.toContain('布景方案相同');
  shot.mood = 'neutral';
  shot.source = 'background';
  expect(hints()).not.toContain('布景方案相同');
});

it('compares a garment hero and angle, treats intentional macro edges separately and keeps the decision manual', () => {
  const d = draft('apparel-catalog');
  const task = completed(d);
  const profile = { ...sample, structure: '00ff'.repeat(32), edges: ['top' as const] };
  const rows = outputsOf(task).map((o, i) => {
    const sketch = { ...profile, digest: (i + 1).toString().repeat(64) };
    return {
      ...o,
      proof: { blob: new Blob(), inspection: { ...inspection, source: sketch, final: sketch } },
    };
  });
  const notes = reviewChecks('owner', task, rows);
  expect(notes[rows[0]!.id]?.join('')).toMatch(/第 2 张/);
  expect(notes[rows[1]!.id]?.join('')).toMatch(/第 1 张/);
  expect(notes[rows[2]!.id]?.join('') ?? '').not.toMatch(/边有明显轮廓|第 1 张/);
  render(<Review owner="owner" task={task} item={rows[1]!} format="png" notes={notes[rows[1]!.id] ?? []} />);
  fireEvent.click(screen.getByText(/处请核对/));
  expect(screen.getByText(/近侧.*远侧/)).toBeVisible();
  expect(screen.queryByText(/商品占画面约四成/)).toBeNull();
  expect(task.runs).toHaveLength(1);
});

it.each([
  ['flat', '膝盖'],
  ['hanger', '衣架与腰头'],
  ['volume', '人体轮廓'],
] as const)('reports the selected support and the specific side-view risk for %s', (style, expected) => {
  const d = draft('apparel-catalog');
  d.apparel.heroStyle = style;
  d.apparel.productName = '白色直筒裤';
  d.photos[0]!.garmentView = 'side';
  const task = completed(d);
  const item = { ...outputsOf(task)[0]!, proof: { blob: new Blob(), inspection } };
  render(<Review owner="owner" task={task} item={item} format="png" notes={[]} />);
  fireEvent.click(screen.getByText('核对实物与成品'));
  expect(screen.getByText(new RegExp(expected))).toBeVisible();
  expect(screen.getByText(/前后方向.*裤脚/)).toBeVisible();
});

it('checks the visible trouser count against the actual field, without assuming a pair', () => {
  const d = draft('apparel-catalog', 1);
  d.apparel.productName = '九分牛仔裤';
  d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { x: 0.41, y: 0.69, w: 0.24, h: 0.19 } };
  d.apparel.selected = ['fabric'];
  const task = completed(d);
  const item = { ...outputsOf(task)[0]!, proof: { blob: new Blob(), inspection } };
  render(<Review owner="owner" task={task} item={item} format="png" notes={[]} />);
  fireEvent.click(screen.getByText('核对实物与成品'));
  expect(screen.getByText(/框内.*裤管数量/)).toBeVisible();
  expect(screen.queryByText(/两只裤脚/)).toBeNull();
});

it('asks about opposing A+ light only across matching desktop and mobile source canvases', () => {
  const form = draft('detail');
  form.detail.advanced = true;
  const task = completed(form);
  const rows = outputsOf(task);
  const wide = rows.find((o) => o.slot?.outputSpec === 'desktop')!;
  const narrow = rows.find((o) => o.slot?.outputSpec === 'mobile' && o.slot.module === wide.slot!.module)!;
  const other = rows.find((o) => o.slot?.outputSpec === 'mobile' && o.slot.module !== wide.slot!.module)!;
  const left = 'e0e0808080802020';
  const right = '202080808080e0e0';
  const fill = '8888888888888888';
  const light = (row: string, count = 8) => ({
    inspection: {
      ...inspection,
      source: { ...sample, digest: row[0]!.repeat(64), structure: row.repeat(count) + fill.repeat(8 - count) },
    },
  });
  const notes = (row = wide) => reviewChecks('owner', task, rows)[row.id]?.join('') ?? '';
  wide.proof = light(left, 6);
  other.proof = light(right);
  expect(notes()).not.toContain('光向');
  narrow.proof = light(right, 6);
  expect(notes()).toContain('第 ' + (narrow.index + 1) + ' 张同模块');
  expect(notes(narrow)).toContain('光向');
  expect(notes(other)).not.toContain('光向');
  narrow.proof = light(right, 5);
  expect(notes()).not.toContain('光向');
  narrow.proof = light('7171808080809090');
  expect(notes()).not.toContain('光向');
  narrow.proof = { inspection: { ...light(left).inspection, final: light(right).inspection.source } };
  expect(notes()).not.toContain('光向');
  narrow.proof = light(right);
  narrow.slot!.outputSpec = 'standard';
  expect(notes()).not.toContain('光向');
  expect(task.runs).toHaveLength(1);
});
