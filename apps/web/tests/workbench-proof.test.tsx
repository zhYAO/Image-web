import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { commerceDownloadSchema } from '@zimage/domain';
import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { comparisons } from '@/features/commerce/workbench/Viewer';
import { inspectionOffset } from '@/features/commerce/workbench/GarmentZoom';
import { outputsOf } from '@/features/commerce/workbench/delivery';
import { refPhoto } from '@/features/commerce/workbench/draft';
import { useProofs } from '@/features/commerce/workbench/useProofs';
import { completed, draft, id } from './workbench-fixtures';

afterEach(() => sessionStorage.clear());
describe('workbench final-size proofs', () => {
  it.each([
    [600, 600, 1, 600, 600],
    [600, 300, 1.5, 375, 300],
    [300, 600, 1.5, 300, 0],
    [260, 420, 0.1, 0, 420],
    [424, 116, 5, 424, 69.2],
    [260, 118.5, 1, 47.75, 118.5],
  ])('limits the comparison to painted pixels in a %i × %i viewport, ratio %s', (w, h, ratio, x, y) => {
    for (const sign of [-1, 1]) {
      const point = inspectionOffset(w, h, ratio, { x: sign * 2000, y: sign * 2000 });
      expect(point.x).toBeCloseTo(sign * x);
      expect(point.y).toBeCloseTo(sign * y);
    }
  });
  it('does not silently substitute a different primary or lose style or background sources', () => {
    for (const tool of ['detail', 'product-set'] as const) {
      const d = draft(tool);
      d.set.mode = 'custom';
      d.set.source = 'background';
      d.photos.push(refPhoto(id(), tool === 'detail' ? 'style' : 'background'));
      const task = completed(d);
      const output = outputsOf(task)[0]!;
      expect(comparisons(task, output).map((o) => o.id)).toEqual(output.slot!.referenceIds);
      task.referenceExpiresAt = { [d.photos[0]!.id!]: '2000-01-01' };
      expect(comparisons(task, output).map((o) => o.id)).toEqual([d.photos[1]!.id]);
    }
  });
  it('previews the selected file, isolates focus by generation and ignores changed membership', async () => {
    const t = completed(draft('detail')),
      owner = id();
    const gw = new HttpCommerceGateway(vi.fn());
    const send = vi.spyOn(gw, 'downloadFile').mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
    const { result, rerender } = renderHook(
      ({ task }) => useProofs(owner, gw, task, outputsOf(task), 'png'),
      { initialProps: { task: t } },
    );
    await waitFor(() => expect(result.current.items.every((o) => o.proof?.blob)).toBe(true));
    expect(send).toHaveBeenCalledTimes(t.slots.length);
    const slot = t.slots[1]!.id;
    act(() => result.current.setFrame(result.current.items[1]!, { fit: 'cover', x: 0, y: 1 }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(t.slots.length + 1));
    expect(send.mock.calls.at(-1)?.[1]).toMatchObject({
      mode: 'proof',
      frames: { [slot]: { fit: 'cover', x: 0, y: 1 } },
    });
    const other = structuredClone(t);
    const newId = id();
    other.selections[1]!.generationId = newId;
    other.runs[0]!.items[1]!.generationId = newId;
    rerender({ task: other });
    await waitFor(() => expect(result.current.items[1]?.proof?.blob).toBeTruthy());
    expect(result.current.items[1]?.frame?.fit).toBe('contain');
    expect(send.mock.calls.at(-1)?.[1]).toMatchObject({
      selections: [{ slotId: slot, generationId: newId }],
    });
  });
});

it('keeps in-flight proof work bounded when a focus changes, reuses a matching request and never flashes a stale crop', async () => {
  const t = completed(draft('detail')),
    owner = id(),
    gw = new HttpCommerceGateway(vi.fn());
  const controls: Array<{ slot: string; finish: () => void }> = [];
  let active = 0;
  const send = vi.spyOn(gw, 'downloadFile').mockImplementation((_, input) => {
    const request = commerceDownloadSchema.parse(input);
    active++;
    return new Promise((resolve) => {
      const slot = request.selections[0]!.slotId;
      controls.push({
        slot,
        finish: () => {
          --active;
          resolve(new Blob([JSON.stringify(request.frames?.[slot])], { type: 'image/png' }));
        },
      });
    });
  });
  const { result } = renderHook(() => useProofs(owner, gw, t, outputsOf(t), 'png'));
  await waitFor(() => expect(controls.length).toBe(2));
  const first = result.current.items[0]!,
    second = result.current.items[1]!;
  act(() => result.current.setFrame(first, { fit: 'cover', x: 1, y: 0 }));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 180));
  });
  expect(active).toBeLessThanOrEqual(2);
  await act(async () => {
    controls[0]!.finish();
  });
  expect(result.current.items[0]!.proof?.blob).toBeUndefined();
  await waitFor(() => expect(controls.length).toBeGreaterThan(2));
  expect(controls[2]!.slot).toBe(first.id);
  expect(controls.filter((c) => c.slot === second.id)).toHaveLength(1);
  for (let i = 1; i <= t.slots.length; i++) {
    await waitFor(() => expect(controls[i]).toBeDefined());
    await act(async () => controls[i]!.finish());
  }
  await waitFor(() => expect(result.current.items.every((o) => o.proof?.blob)).toBe(true));
  expect(send).toHaveBeenCalledTimes(t.slots.length + 1);
});

it('recovers a transient crop failure by reloading the same proof only, keeping all successful siblings', async () => {
  const owner = id(),
    task = completed(draft()),
    transport = vi.fn();
  const gateway = new HttpCommerceGateway(transport);
  const png = new Blob(['proof'], { type: 'image/png' });
  const download = vi.spyOn(gateway, 'downloadFile').mockResolvedValue(png);
  const { result } = renderHook(() => useProofs(owner, gateway, task, outputsOf(task), 'png'));
  await waitFor(() => expect(result.current.items.every((o) => o.proof?.blob === png)).toBe(true));
  const ready = download.mock.calls.length;
  const selected = result.current.items[1]!;
  const crop = { fit: 'cover', x: 0.5, y: 0.75 } as const;
  download.mockRejectedValueOnce(new Error('503'));
  act(() => result.current.setFrame(selected, crop));
  await waitFor(() => expect(result.current.items[1]?.proof?.error).toBeTruthy());
  expect(result.current.items[1]?.proof?.blob).toBeUndefined();
  expect(result.current.items[0]?.proof?.blob).toBe(png);
  expect(download).toHaveBeenCalledTimes(ready + 1);
  act(() => result.current.retryProof(result.current.items[1]!));
  await waitFor(() => expect(result.current.items[1]?.proof?.blob).toBe(png));
  expect(download).toHaveBeenCalledTimes(ready + 2);
  for (const [id, body] of download.mock.calls.slice(ready)) {
    expect(id).toBe(task.id);
    expect(body).toMatchObject({
      mode: 'proof',
      format: 'png',
      revision: task.revision,
      selections: [{ slotId: selected.id, generationId: selected.image!.generationId }],
      frames: { [selected.id]: crop },
    });
  }
  expect(transport).not.toHaveBeenCalled();
});

it('only reloads the chosen failed proof when two fail, including after an unrelated frame change', async () => {
  const owner = id(),
    task = completed(draft()),
    gateway = new HttpCommerceGateway(vi.fn());
  const png = new Blob(['asset'], { type: 'image/png' });
  const download = vi
    .spyOn(gateway, 'downloadFile')
    .mockRejectedValueOnce(new Error('503'))
    .mockRejectedValueOnce(new Error('storage'))
    .mockResolvedValue(png);
  const { result } = renderHook(() => useProofs(owner, gateway, task, outputsOf(task), 'png'));
  await waitFor(() => expect(result.current.items.every((o) => o.proof?.blob || o.proof?.error)).toBe(true));
  const [first, second, third] = result.current.items;
  expect(first?.proof?.error).toBeTruthy();
  expect(second?.proof?.error).toBeTruthy();
  expect(third?.proof?.blob).toBe(png);
  const initialReads = download.mock.calls.length;
  act(() => result.current.retryProof(second!));
  await waitFor(() => expect(result.current.items[1]?.proof?.blob).toBe(png));
  expect(download).toHaveBeenCalledTimes(initialReads + 1);
  expect(result.current.items[0]?.proof?.error).toBeTruthy();
  expect(download.mock.lastCall?.[1]).toMatchObject({
    mode: 'proof',
    selections: [{ slotId: second!.id, generationId: second!.image!.generationId }],
  });
  act(() => result.current.setFrame(third!, { fit: 'cover', x: 0.2, y: 0.8 }));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(initialReads + 2));
  expect(result.current.items[0]?.proof?.error).toBeTruthy();
  expect(download.mock.lastCall?.[1]).toMatchObject({
    mode: 'proof',
    selections: [{ slotId: third!.id, generationId: third!.image!.generationId }],
  });
});

it('opts only new, unbranded fabric proofs into bounded detail framing and keeps a manual override', async () => {
  const d = draft('apparel-catalog');
  const t = completed(d),
    owner = id();
  const mock = new HttpCommerceGateway(vi.fn());
  vi.spyOn(mock, 'downloadFile').mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
  const { result, rerender } = renderHook(
    ({ task }) => useProofs(owner, mock, task, outputsOf(task), 'png'),
    { initialProps: { task: t } },
  );
  const fit = () => result.current.items.map((o) => o.frame?.fit);
  expect(fit()).toEqual(['contain', 'contain', 'detail', 'contain']);
  const prior = structuredClone(t);
  prior.apparel!.presentation!.version = 7;
  rerender({ task: prior });
  expect(fit()).not.toContain('detail');
  const branded = structuredClone(t);
  branded.apparel!.logoReferenceId = id();
  rerender({ task: branded });
  expect(fit()).not.toContain('detail');
  rerender({ task: t });
  act(() => result.current.setFrame(result.current.items[2]!, { fit: 'contain' }));
  expect(fit()).not.toContain('detail');
});
it('keeps the ends of a marked macro by default with a reversible per-asset detail fit', async () => {
  const d = draft('apparel-catalog', 1);
  d.apparel.selected = ['fabric'];
  d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { x: 0.33, y: 0.34, w: 0.33, h: 0.36 } };
  const t = completed(d),
    owner = id();
  const mock = new HttpCommerceGateway(vi.fn());
  vi.spyOn(mock, 'downloadFile').mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
  const usePanelProofs = (task: typeof t) => useProofs(owner, mock, task, outputsOf(task), 'png');
  const open = () => renderHook(usePanelProofs, { initialProps: t });
  const panel = open();
  expect(panel.result.current.items[0]?.frame?.fit).toBe('contain');
  act(() => panel.result.current.setFrame(panel.result.current.items[0]!, { fit: 'detail' }));
  expect(panel.result.current.items[0]?.frame?.fit).toBe('detail');
  panel.unmount();
  const again = open();
  expect(again.result.current.items[0]?.frame?.fit).toBe('detail');
  const logo = structuredClone(t);
  logo.apparel!.logoReferenceId = id();
  again.rerender(logo);
  expect(again.result.current.items[0]?.frame?.fit).toBe('contain');
  again.rerender(t);
  act(() => again.result.current.setFrame(again.result.current.items[0]!, { fit: 'contain' }));
  expect(again.result.current.items[0]?.frame?.fit).toBe('contain');
  const was = structuredClone(t);
  was.apparel!.presentation!.version = 12;
  was.id = id();
  again.rerender(was);
  expect(again.result.current.items[0]?.frame?.fit).toBe('detail');
});

it('restores a source-ratio choice in the same library tab without preloading every photo or crossing owners', async () => {
  const d = draft('apparel-catalog');
  d.apparel.selected = ['hero'];
  const t = completed(d),
    owner = id();
  const gateway = new HttpCommerceGateway(vi.fn());
  const get = vi.spyOn(gateway, 'downloadFile').mockResolvedValue(new Blob(['photo'], { type: 'image/png' }));
  const open = (user: string, task = t, active = false) =>
    renderHook(() => useProofs(user, gateway, task, outputsOf(task), 'png', active));
  const first = open(owner);
  act(() => first.result.current.setFrame(first.result.current.items[0]!, { fit: 'original' }));
  first.unmount();
  expect(open(owner).result.current.items[0]!.frame?.fit).toBe('original');
  expect(open(id()).result.current.items[0]!.frame?.fit).toBe('contain');
  expect(open(owner, { ...t, revision: t.revision + 1 }).result.current.items[0]!.frame?.fit).toBe('contain');
  const invalid = structuredClone(t);
  invalid.slots[0]!.targetWidth = 900;
  expect(open(owner, invalid).result.current.items[0]!.frame?.fit).toBe('contain');
  expect(get).not.toHaveBeenCalled();
  const active = open(owner, t, true);
  await waitFor(() => expect(active.result.current.items[0]?.proof?.blob).toBeTruthy());
  expect(get).toHaveBeenCalledOnce();
  expect(commerceDownloadSchema.parse(get.mock.calls[0]![1]).frames?.[t.slots[0]!.id]).toEqual({
    fit: 'original',
  });
});
