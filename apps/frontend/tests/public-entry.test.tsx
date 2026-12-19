import { afterEach, expect, it, vi } from 'vitest';

const boot = vi.hoisted(() => ({
  hydrateRoot: vi.fn(),
  createRoot: vi.fn(() => ({ render: vi.fn() })),
}));
vi.mock('react-dom/client', () => boot);
afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it.each([
  ['/create?ref=home', true],
  ['/create?scene=detail', false],
  ['/create/?%73cene=product-main#photos', false],
  ['/?scene=clone', false],
  ['/?scene=batch', false],
  ['/home', true],
  ['/terms', true],
] as const)('only hydrates an HTML document matching %s', async (href, hydrate) => {
  vi.resetModules();
  window.history.replaceState(null, '', href);
  document.body.innerHTML = '<div id="root"><main>Prerender</main></div>';
  await import('../src/main');
  expect(boot.hydrateRoot).toHaveBeenCalledTimes(hydrate ? 1 : 0);
  expect(boot.createRoot).toHaveBeenCalledTimes(hydrate ? 0 : 1);
}, 15000);
