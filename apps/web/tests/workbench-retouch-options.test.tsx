import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { fromTask } from '@/features/commerce/workbench/draft';
import { planShot, TRIAL_CREDIT_CATALOG } from '@zimage/domain';
import { RetouchOptions } from '@/features/commerce/workbench/RetouchOptions';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { completed, draft } from './workbench-fixtures';
import { createTestGateway } from './workspace-test-fixtures';

function show(form: ReturnType<typeof draft>, active = true, ready = true) {
  const gateway = createTestGateway().commerce;
  const change = vi.fn();
  const submit = vi.spyOn(gateway, 'submit');
  render(
    <RetouchOptions
      form={form}
      change={change}
      gateway={gateway}
      catalog={TRIAL_CREDIT_CATALOG}
      available={active}
      split={false}
      plan={ready ? buildPlan(form) : undefined}
    />,
  );
  return { change, submit };
}

describe('proof options before any purchase', () => {
  it('allows a saved v6 direct set to switch to an independent sample without changing the old plan', () => {
    const d = draft();
    d.description = '';
    d.retouchMode = undefined;
    d.set.mode = 'compact';
    d.photos[0]!.report = {
      profile: {
        version: 1,
        fingerprint: 'a'.repeat(32),
        structure: '722020202024027f',
        geometry: { axis: 'vertical', busy: false },
        light: 'mid',
        tone: 'cool',
        ground: 'mixed',
        contrast: 'high',
        clarity: 'usable',
        angle: 'even',
        palette: ['32327c'],
      },
      recent: [],
      historyAvailable: true,
    };
    const t = completed(d);
    t.editor!.direction!.styling = 6;
    t.slots.forEach((s, i) => (s.shoot = planShot(t, s, i)));
    const form = fromTask(t, 'adjust');
    expect(buildPlan(form).editor?.direction?.styling).toBe(6);
    const { change, submit } = show(form);
    const option = screen.getByRole('radio', { name: /单独美化作参考/ });
    expect(option).toBeEnabled();
    fireEvent.click(option);
    const next = buildPlan(change.mock.calls[0]![0](form));
    expect(next.retouch?.mode).toBe('reference');
    expect(next.retouch?.goal.editor?.direction?.styling).toBe(5);
    expect(buildPlan(form).editor?.direction?.styling).toBe(6);
    expect(submit).not.toHaveBeenCalled();
  });
  it('explains the adopted camera and the upload quota before a dark wide shot is ordered', () => {
    const form = draft();
    form.description = '';
    form.retouchMode = 'first';
    form.set.mode = 'compact';
    form.photos[0]!.report = {
      profile: {
        version: 1,
        fingerprint: 'a'.repeat(32),
        structure: '722020202024027f',
        geometry: { axis: 'vertical', busy: false },
        light: 'low',
        tone: 'cool',
        ground: 'dark',
        contrast: 'soft',
        clarity: 'usable',
        angle: 'even',
        palette: ['32327c'],
        edgeColors: ['blue', 'magenta'],
        rimAboveColumn: true,
      },
      recent: [],
      historyAvailable: true,
    };
    const { change, submit } = show(form);
    const switchMode = screen.getByRole('radio', { name: /单独美化作参考/ });
    expect(switchMode).toBeEnabled();
    fireEvent.click(switchMode);
    expect(buildPlan(change.mock.calls[0]![0](form)).retouch?.mode).toBe('reference');
    expect(screen.getByText(/暗场远景会沿用首图/)).toHaveTextContent('若有偏差，请勿采用');
    expect(screen.getByText(/占用一次上传额度/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
  it('asks for a camera upgrade before making a new proof from a direct archive', () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    d.apparel.productName = '衬衣';
    d.previousPlan = buildPlan(d);
    d.previousPlan.apparel!.presentation!.version = 17;
    const { submit } = show(d);
    expect(screen.getByText(/先升级拍摄方式/)).toBeVisible();
    expect(screen.getByRole('radio', { name: /美化首图/ })).toBeDisabled();
    d.retouchMode = 'first';
    expect(() => buildPlan(d)).toThrow(/升级拍摄方式/);
    d.apparel.latestCamera = true;
    expect(buildPlan(d).retouch?.goal.apparel?.presentation?.version).toBe(32);
    expect(submit).not.toHaveBeenCalled();
  });
  it.each(['detail', 'clone', 'product-set'] as const)(
    'never offers a delivered first frame for %s with a separate scene',
    (tool) => {
      const form = draft(tool);
      form.set.mode = 'custom';
      form.set.source = 'custom';
      form.set.prompt = '在暖色石墙下拍摄';
      const { submit } = show(form, true, false);
      expect(screen.queryByRole('radio', { name: /美化首图/ })).not.toBeInTheDocument();
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it('blocks ambiguous evidence while preserving direct generation and correction', () => {
    const form = draft('apparel-catalog');
    form.apparel.selected = ['hero', 'outfit'];
    form.photos[0]!.garmentView = 'worn';
    form.description = '去掉围巾，保留格纹外套';
    const { submit } = show(form);
    expect(screen.getByRole('radio', { name: /美化首图/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /单独美化/ })).toBeDisabled();
    expect(screen.getByText(/关键部位可能被遮挡/)).toBeVisible();
    expect(screen.getByRole('radio', { name: /直接用原片/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: '免费校正原片' })).toBeEnabled();
    expect(submit).not.toHaveBeenCalled();
  });
  it.each(['first', 'reference'] as const)(
    'warns about an angled coat even with a labelled front in %s mode',
    (mode) => {
      const form = draft('apparel-catalog');
      form.apparel.selected = ['hero', 'angles', 'fabric'];
      form.apparel.productName = '立领皮夹克';
      form.description = '';
      form.photos[0]!.garmentView = 'front';
      form.retouchMode = mode;
      const { submit } = show(form);
      expect(screen.getByText(/里布.*袖口/)).toBeVisible();
      expect(screen.queryByText(/上身参考和自动判断/)).not.toBeInTheDocument();
      expect(screen.queryByText(/吊坠/)).not.toBeInTheDocument();
      expect(submit).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['水洗牛仔长裤', /后袋.*前门襟/],
    ['菱纹短外套', /主襟.*袖口/],
    ['长款连衣裙', /开衩.*拖尾/],
    ['印花连帽卫衣', /吊坠.*印花/],
    ['普通纯色短袖上衣', /领边.*下摆/],
    ['吊带连衣裙', /肩带.*调节扣/],
    ['金边纱丽', /绕披.*包边/],
  ] as const)('uses visible clues for %s before authorizing a proof', (name, hint) => {
    const form = draft('apparel-catalog');
    form.apparel.selected = ['hero'];
    form.apparel.productName = name;
    if (name === '金边纱丽') form.apparel.garment = 'dress';
    form.description = '';
    form.photos[0]!.garmentView = 'worn';
    form.retouchMode = 'first';
    const { submit } = show(form);
    expect(screen.getByText(hint)).toBeVisible();
    if (name === '普通纯色短袖上衣' || name === '金边纱丽') expect(screen.queryByText(/吊坠/)).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it('makes an unavailable mode reversible and purchasing independent from choosing a mode', () => {
    const form = draft('apparel-catalog');
    form.apparel.selected = ['outfit'];
    form.retouchMode = 'first';
    const { submit, change } = show(form, false, false);
    expect(screen.queryByRole('radio', { name: /美化首图/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /直接用原片/ }));
    expect(change.mock.calls[0]![0](form).retouchMode).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();
  });
  it('discloses the upload needed for a guide only when another slot will use it', () => {
    const garment = draft('apparel-catalog');
    garment.apparel.selected = ['hero', 'angles'];
    garment.photos[0]!.garmentView = 'front';
    garment.apparel.productName = '衬衫';
    garment.retouchMode = 'first';
    show(garment);
    expect(screen.getByText(/占用一次上传额度/)).toHaveTextContent(/10 MB/);
  });
  it('discloses a change of support before purchase without requesting a redundant upload', () => {
    const garment = draft('apparel-catalog');
    garment.apparel.selected = ['hero', 'angles'];
    garment.photos[0]!.garmentView = 'worn';
    garment.apparel.productName = '长连衣裙';
    garment.apparel.garment = 'dress';
    garment.retouchMode = 'first';
    const { submit } = show(garment);
    expect(screen.getByText(/平铺与挂拍/)).toHaveTextContent('只用实拍原图');
    expect(screen.queryByText(/占用一次上传额度/)).toBeNull();
    expect(screen.getByText(/预拍成功即计费/)).toHaveTextContent('最多再拍 1 张');
    expect(submit).not.toHaveBeenCalled();
  });
  it('keeps a restored choice reversible without quoting zero images for an empty reference set', () => {
    const form = draft('clone', 0);
    form.clone.mode = 'style';
    form.retouchMode = 'reference';
    show(form, true, false);
    expect(screen.queryByText(/另拍 0 张|再拍 -1 张/)).toBeNull();
    expect(screen.getByRole('radio', { name: /直接用原片/ })).toBeEnabled();
  });
  it('does not require promotion for single-slot delivery', () => {
    const garment = draft('apparel-catalog');
    garment.apparel.selected = ['hero'];
    garment.retouchMode = 'first';
    show(garment);
    expect(screen.queryByText(/占用一次上传额度/)).toBeNull();
    expect(screen.getByText(/预拍成功即计费/)).toHaveTextContent('采用后无需再拍');
    expect(screen.queryByText(/再拍 0 张|确认余图报价/)).toBeNull();
  });
  it('describes an AI detail as a generated image and offers a path to the actual cutout', () => {
    const garment = draft('apparel-catalog');
    garment.apparel.selected = ['fabric'];
    show(garment);
    expect(screen.getByText(/微距仍由 AI 生成/)).toHaveTextContent(/下载实拍局部/);
  });
  it('describes the separate charge on one piece and allows a background-only alternative', () => {
    const form = draft('apparel-catalog');
    form.apparel.selected = ['hero'];
    form.retouchMode = 'reference';
    const { submit } = show(form);
    expect(screen.getByRole('radio', { name: /单独美化/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /只换背景/ })).toBeEnabled();
    expect(screen.getByText(/另拍 1 张成品/)).toHaveTextContent('确认成品报价');
    expect(submit).not.toHaveBeenCalled();
  });
});
