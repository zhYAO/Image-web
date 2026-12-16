import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthPage } from '../src/pages/auth';
import { NavigationProvider } from '../src/platform/navigation';

vi.mock('../src/platform/runtime-provider', () => ({
  useRuntime: () => ({ status: 'ready', value: { config: { captchaSiteKey: 'fixture-site-key' } } }),
}));
vi.mock('../src/platform/load-workspace', () => ({ prefetchWorkspace: vi.fn() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function loginForm() {
  const renderChallenge = vi.fn<NonNullable<Window['turnstile']>['render']>().mockReturnValue('widget');
  vi.stubGlobal('turnstile', { render: renderChallenge, remove: vi.fn() });
  render(<NavigationProvider><AuthPage /></NavigationProvider>);
  const email = screen.getByLabelText('邮箱');
  fireEvent.change(email, { target: { value: 'audit@example.test' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'fixture-password' } });
  const form = email.closest('form')!;
  async function solve(attempt: number, token: string) {
    await waitFor(() => expect(renderChallenge).toHaveBeenCalledTimes(attempt));
    act(() => renderChallenge.mock.calls[attempt - 1]![1].callback(token));
  }
  return { form, solve, renderChallenge };
}

it('sends one login per pending challenge and clears the previous rejection when a fresh challenge succeeds', async () => {
  let respond!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
    .mockImplementationOnce(async () => Response.json({ message: '邮箱或密码不正确，请重试。' }, { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const { form, solve } = await loginForm();
  await solve(1, 'first-challenge');
  act(() => { fireEvent.submit(form); fireEvent.submit(form); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]![0]).toBe('/api/auth/login');
  expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toMatchObject({ captchaToken: 'first-challenge' });
  await act(async () => respond(Response.json({ details: { field: 'captchaToken' }, message: '请重新验证后再试。' }, { status: 400 })));
  expect(screen.getByRole('alert').textContent).toContain('请重新验证后再试。');
  expect((within(form).getByRole('button', { name: '登录' }) as HTMLButtonElement).disabled).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await solve(2, 'replacement-challenge');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.submit(form);
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]?.body))).toMatchObject({ captchaToken: 'replacement-challenge' });
  await solve(3, 'third-challenge');
  expect(screen.getByRole('alert').textContent).toContain('邮箱或密码不正确');
});

it('keeps a verification service outage visible after the widget solves again', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json({ details: { field: 'captchaToken' }, message: '安全验证服务暂不可用，请稍后再试。' }, { status: 503 })));
  const { form, solve } = await loginForm();
  await solve(1, 'first-challenge');
  fireEvent.submit(form);
  await solve(2, 'replacement-challenge');
  expect(screen.getByRole('alert').textContent).toContain('安全验证服务暂不可用');
});

it('explains an unapproved domain and never submits a previously solved challenge', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { form, solve, renderChallenge } = await loginForm();
  await solve(1, 'previous');
  act(() => renderChallenge.mock.calls[0]![1]['error-callback']('110200'));
  expect(screen.getByRole('alert').textContent).toContain('当前域名未获');
  expect(screen.queryByRole('button', { name: '重新验证' })).toBeNull();
  fireEvent.submit(form);
  expect(fetcher).not.toHaveBeenCalled();
});
