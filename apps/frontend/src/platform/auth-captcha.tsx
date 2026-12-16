import { useCallback, useEffect, useRef, useState } from 'react';
import { useRuntime } from './runtime-provider';
import { loadTurnstileScript } from './script-loader';
import { captchaErrors, captchaFailure } from '../../../web/features/auth/feedback';
import styles from '../../../web/features/auth/auth-captcha.module.css';

type Status = 'loading' | 'pending' | 'success' | keyof typeof captchaErrors | 'script-failed';
const text: Record<Status, string> = {
  loading: '正在加载安全验证…', pending: '请完成安全验证后提交。', success: '安全验证已通过',
  ...captchaErrors,
  'script-failed': '安全验证加载失败，请检查网络后重试。',
};
function Challenge({ siteKey, onToken, onRetry }: { siteKey: string; onToken: (token?: string) => void; onRetry: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>('loading');
  useEffect(() => {
    let alive = true;
    let widget: string | undefined;
    const fail = (status: Status) => { if (alive) { onToken(undefined); setStatus(status); } };
    void loadTurnstileScript().then(() => {
      if (!alive) return;
      if (!window.turnstile || !container.current) { fail('failed'); return; }
      try {
        setStatus('pending');
        widget = window.turnstile.render(container.current, {
          sitekey: siteKey, theme: 'light', size: 'flexible',
          callback(token) { if (alive) { onToken(token || undefined); setStatus(token ? 'success' : 'failed'); } },
          'error-callback': code => fail(captchaFailure(code)), 'expired-callback': () => fail('expired'),
        });
      } catch { fail('failed'); }
    }).catch(() => fail('script-failed'));
    return () => { alive = false; if (widget !== undefined) window.turnstile?.remove(widget); };
  }, [siteKey, onToken]);
  const failed = status in captchaErrors || status === 'script-failed';
  return <div aria-label="安全验证" className={styles.challenge} data-status={status}>
    <div className={styles.widget} ref={container} aria-busy={status === 'loading'} />
    <div className={styles.feedback}><p className={styles.status} role={failed ? 'alert' : 'status'}>{text[status]}</p>
      {failed && status !== 'domain' && status !== 'site-key' && <button className={styles.retry} type="button" onClick={onRetry}>重新验证</button>}
    </div>
  </div>;
}
export function useAuthCaptcha(onChallengeReady?: () => void) {
  const runtime = useRuntime();
  const siteKey = runtime.status === 'ready' ? runtime.value.config.captchaSiteKey : null;
  const [captchaToken, setCaptchaToken] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const acceptToken = useCallback((token?: string) => {
    setCaptchaToken(token);
    if (token) onChallengeReady?.();
  }, [onChallengeReady]);
  const resetCaptcha = useCallback(() => { setCaptchaToken(undefined); setAttempt(value => value + 1); }, []);
  return { captchaToken, captchaPending: runtime.status !== 'ready' || Boolean(siteKey && !captchaToken), resetCaptcha,
    captcha: siteKey ? <Challenge key={`${siteKey}:${attempt}`} siteKey={siteKey} onToken={acceptToken} onRetry={resetCaptcha} /> : null };
}
