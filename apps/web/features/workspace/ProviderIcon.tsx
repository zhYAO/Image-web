/** Application-drawn provider mark for OpenAI/GPT models and neutral fallback. */
export function ProviderIcon({ provider }: { provider: string }) {
  return <svg className="model-provider-icon" data-provider={provider}
    viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="4" y="4" width="16" height="16" rx="5" />
    <path d="m8 14 4-6 4 6M10 12h4" />
  </svg>;
}
