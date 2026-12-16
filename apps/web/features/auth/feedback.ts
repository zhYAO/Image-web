const reasons: Record<string, string> = {
  legal_unavailable: '注册暂未开放，请等待服务条款确认后再试。',
  too_short: '密码至少需要 8 个字符。',
  too_long: '密码过长，请缩短后重试。',
  common: '密码过于常见，请使用更安全的密码。',
  breached: '该密码曾出现在泄露记录中，请更换密码。',
};

export type AuthFeedbackInput = { reason?: string; message?: string; details?: { field?: string } };
export type AuthFeedbackMessage = { text: string; error?: boolean; replaceOnChallenge?: boolean };

export function authFeedback(result: AuthFeedbackInput, fallback: string) {
  return (result.reason && reasons[result.reason]) || result.message || fallback;
}

export function isRejectedCaptcha(status: number, result: AuthFeedbackInput) {
  return status === 400 && result.details?.field === 'captchaToken';
}

export function captchaFailure(code?: string) {
  if (code === '110200') return 'domain';
  if (code === '110100' || code === '110110' || code === '400020' || code === '400070') return 'site-key';
  return 'failed';
}

export const captchaErrors = {
  domain: '当前域名未获安全验证授权，请联系管理员检查 Turnstile 允许的域名。',
  'site-key': '安全验证站点配置无效，请联系管理员。',
  expired: '安全验证已过期，请重新验证。',
  failed: '安全验证未完成，请重试。',
};
