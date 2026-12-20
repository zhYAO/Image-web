'use client';

import { useCaptchaChallenge } from './use-captcha-challenge';

export function useAuthCaptcha(onChallengeReady?: () => void) {
  return useCaptchaChallenge(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim(), onChallengeReady);
}
