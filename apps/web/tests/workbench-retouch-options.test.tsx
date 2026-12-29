import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TRIAL_CREDIT_CATALOG } from '@zimage/domain';
import { RetouchOptions } from '@/features/commerce/workbench/RetouchOptions';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { draft } from './workbench-fixtures';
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
  it('does not require promotion for single-slot delivery', () => {
    const garment = draft('apparel-catalog');
    garment.apparel.selected = ['hero'];
    garment.retouchMode = 'first';
    show(garment);
    expect(screen.queryByText(/占用一次上传额度/)).toBeNull();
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
    expect(screen.getByText(/另拍 1 张成品/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });
});
