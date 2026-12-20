import { useCaptchaChallenge } from '../../../web/features/auth/use-captcha-challenge';
import { useRuntime } from './runtime-provider';

export function useAuthCaptcha(onChallengeReady?: () => void) {
  const runtime = useRuntime();
  const siteKey = runtime.status === 'ready' ? runtime.value.config.captchaSiteKey : null;
  const challenge = useCaptchaChallenge(siteKey, onChallengeReady);
  return { ...challenge, captchaPending: runtime.status !== 'ready' || challenge.captchaPending };
}
