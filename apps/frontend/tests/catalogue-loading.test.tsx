import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Application } from '../src/application';
import { NavigationProvider } from '../src/platform/navigation';
import { renderPublicPage } from '../src/prerender';

const slow = vi.hoisted(() => {
  let release!: () => void;
  const chunk = new Promise<void>((resolve) => { release = resolve; });
  return { status: 'checking', started: vi.fn(), chunk, release };
});
vi.mock('../src/platform/runtime-provider', () => ({ useRuntime: () => ({ status: slow.status }) }));
vi.mock('../src/runtime-application', async () => {
  slow.started();
  await slow.chunk;
  return { RuntimeApplication: () => <p>Runtime loaded</p> };
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps all four public links usable while the workspace chunk loads', async () => {
  window.history.replaceState(null, '', '/create');
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const view = () => <NavigationProvider><Application /></NavigationProvider>;
  const { rerender } = render(view());
  const links = () => screen.queryAllByRole('link', { name: /^开始/ }).map(link => link.getAttribute('href'));
  const targets = ['/create/product-set', '/create/clone', '/create/detail', '/create/apparel-catalog'];
  await waitFor(() => expect(links()).toEqual(targets), { timeout: 10000 });
  slow.status = 'ready';
  rerender(view());
  try {
    await waitFor(() => expect(slow.started).toHaveBeenCalledOnce());
    expect(links()).toEqual(targets);
    expect(screen.queryByText('正在打开创作空间…')).toBeNull();
  } finally {
    await act(async () => { slow.release(); await slow.chunk; });
  }
  expect(await screen.findByText('Runtime loaded')).toBeDefined();
}, 15000);

it('keeps the public catalogue title and indexing policy from prerender', async () => {
  window.history.replaceState(null, '', '/create');
  const { Routes } = await import('../src/routes');
  const prerendered = renderPublicPage('/create');
  render(<NavigationProvider><Routes /></NavigationProvider>);
  expect(document.title).toBe(prerendered.title);
  expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(prerendered.robots);
});
