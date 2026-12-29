import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { GarmentDetailPreview } from '@/features/commerce/workbench/GarmentDetailPreview';
import * as detail from '@/features/commerce/workbench/garment-detail';
import { createTestGateway } from './workspace-test-fixtures';

const box = { x: 0.4, y: 0.38, w: 0.26, h: 0.31 };
const gateway = createTestGateway().commerce;
const file = new File(['native'], 'detail.png', { type: 'image/png' });
const panel = (id = 'source') => (
  <GarmentDetailPreview key={id} gateway={gateway} id={id} box={box}>
    <span>实拍全图</span>
  </GarmentDetailPreview>
);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('local comparison with the selected fabric', () => {
  it('only reads on demand, links the real PNG and releases it when switching back', async () => {
    const crop = vi.spyOn(detail, 'garmentDetail').mockResolvedValue(file);
    const revokeObjectURL = vi.fn(),
      createObjectURL = vi.fn(() => 'blob:real');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    render(panel());
    expect(crop).not.toHaveBeenCalled();
    click('放大实拍选区');
    expect(await screen.findByRole('img', { name: '实拍选区' })).toHaveAttribute('src', 'blob:real');
    expect(screen.getByRole('link', { name: '下载实拍局部' })).toHaveAttribute('download', '实拍局部.png');
    expect(crop).toHaveBeenCalledWith(gateway, 'source', box);
    expect(createObjectURL).toHaveBeenCalledWith(file);
    click('返回实拍全图');
    expect(screen.getByText('实拍全图')).toBeVisible();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:real');
  });
  it('ignores late reads and never replaces an expired original with a generated detail', async () => {
    let resolve!: (file: File) => void;
    const pending = new Promise<File>((done) => {
      resolve = done;
    });
    vi.spyOn(detail, 'garmentDetail').mockReturnValueOnce(pending).mockRejectedValueOnce(Error('原图已过期'));
    const createObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL });
    const { rerender } = render(panel());
    click('放大实拍选区');
    rerender(panel('different'));
    await act(async () => resolve(file));
    expect(createObjectURL).not.toHaveBeenCalled();
    click('放大实拍选区');
    expect(await screen.findByRole('alert')).toHaveTextContent(/原图已过期/);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('实拍全图')).toBeVisible();
  });
});
