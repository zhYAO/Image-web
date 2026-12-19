import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiRouteError } from '../server/api-error';
import AccountPage from '../app/account/page';
const mocks = vi.hoisted(() => ({ readAccount: vi.fn(), replace:vi.fn() }));
vi.mock('@/features/auth/AuthStatusProvider', () => ({useAuthStatus:()=>({status:'guest'})}));
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('../server/auth/account-service', () => ({ readAccount: mocks.readAccount }));
vi.mock('next/navigation', () => ({ useRouter: () => ({replace:mocks.replace}) }));
describe('account page service failures', () => {
  it('keeps a service outage distinct from an expired login', async () => {
    mocks.readAccount.mockRejectedValue(new ApiRouteError({ code: 'network', status: 503, retryable: true, message: 'private backend detail' }));
    render(await AccountPage());
    expect(screen.getByRole('heading')).toHaveTextContent('账号服务暂时不可用');
    expect(screen.queryByText('private backend detail')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '重新加载' })).toHaveAttribute('href', '/account');
  });
  it('retains the original account deep link when authentication expires', async () => {
    mocks.readAccount.mockRejectedValue(new ApiRouteError({ code: 'unauthorized', status: 401, retryable: true, message: 'expired' }));
    window.history.replaceState({}, '', '/account?tab=credits#latest');
    render(await AccountPage());
    expect(screen.queryByText('expired')).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith('/login?returnTo=%2Faccount%3Ftab%3Dcredits%23latest');
    window.history.replaceState({}, '', '/');
  });
});
