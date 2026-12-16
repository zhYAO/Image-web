type Env = (name: string) => string | undefined;

export const activeChatModel = 'gpt-6.1-sol';
export const imageModels = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const;
const roles = ['ZIMAGE_OPENAI_OPTIMIZE_MODEL', 'ZIMAGE_OPENAI_VISION_MODEL', 'ZIMAGE_OPENAI_PLANNER_MODEL'];

// An explicit Edge pause always wins. The database is authoritative when the
// override is absent. The relay still requires a funded operation and a claim.
export async function relayEnvironment(env: Env, available: () => Promise<boolean>): Promise<Env> {
  const flag = env('ZIMAGE_OPENAI_ENABLED');
  let enabled = flag === 'true';
  if (flag === undefined) {
    try { enabled = await available() === true; } catch { enabled = false; }
  }
  return name => {
    if (name === 'ZIMAGE_OPENAI_ENABLED') return String(enabled);
    const value = env(name);
    return value === undefined && roles.includes(name) ? activeChatModel : value;
  };
}

export async function readiness(env: Env, fetcher: typeof fetch) {
  const key = env('OPENAI_API_KEY')?.trim();
  const keyConfigured = Boolean(key && !/^replace_/i.test(key));
  let catalogStatus: number | null = null;
  let models: string[] = [];
  if (keyConfigured) {
    try {
      const response = await fetcher('https://api.openai.com/v1/models', {
        headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(8000),
      });
      catalogStatus = response.status;
      if (response.ok) {
        const { data } = await response.json();
        models = [activeChatModel, ...imageModels].filter(id => data.some((m: { id: string }) => m.id === id));
      }
    } catch { /* Never log a request or credential. */ }
  }
  return Response.json({
    keyConfigured, catalogStatus, models, enabled: env('ZIMAGE_OPENAI_ENABLED') === 'true',
    textModelsConfigured: roles.every(name => env(name) === activeChatModel),
  }, { headers: { 'cache-control': 'no-store' } });
}
