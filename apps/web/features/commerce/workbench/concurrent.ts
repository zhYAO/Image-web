// Advisory only. Serialise the initial choice, not editing, payment or generation.
// A shared lock advertises scene or camera numbers for a live editor. It carries no
// photograph, fingerprint, product text, session, request or generation ID.
const lifetime = 180_000;
const maximumPeers = 6;

function activeChoices(snapshot: LockManagerSnapshot, prefix: string, draft: string) {
  const now = Date.now();
  const recent = new Map<string, { expires: number; scenes: number[] }>();
  for (const { name } of snapshot.held ?? []) {
    if (!name?.startsWith(prefix)) continue;
    const parts = /^([a-f0-9-]{36}):(\d{13}):([a-f0-9]{1,5})$/i.exec(name.slice(prefix.length));
    if (!parts || parts[1] === draft) continue;
    const key = parts[1]!,
      expires = Number(parts[2]);
    if (expires <= now || expires > now + lifetime || (recent.get(key)?.expires ?? 0) >= expires) continue;
    const scenes = Array.from(parts[3]!, (digit) => parseInt(digit, 16));
    if (new Set(scenes).size === scenes.length) recent.set(key, { expires, scenes });
  }
  return [...recent.values()]
    .sort((a, b) => b.expires - a.expires)
    .slice(0, maximumPeers)
    .map((item) => item.scenes);
}

function advertise(locks: LockManager, name: string, pending: AbortSignal, editor: AbortSignal) {
  return new Promise<void>((ready, reject) => {
    void locks
      .request(name, { mode: 'shared', signal: pending }, () => {
        if (pending.aborted || editor.aborted) return ready();
        ready();
        return new Promise<void>((release) => {
          const timer = setTimeout(close, lifetime);
          function close() {
            clearTimeout(timer);
            pending.removeEventListener('abort', close);
            editor.removeEventListener('abort', close);
            window.removeEventListener('pagehide', close);
            release();
          }
          // The outer lock can time out after this offer was accepted.
          pending.addEventListener('abort', close, { once: true });
          editor.addEventListener('abort', close, { once: true });
          window.addEventListener('pagehide', close, { once: true });
        });
      })
      .catch(reject);
  });
}

export async function coordinateDraft(
  owner: string,
  draft: string,
  editor: AbortSignal,
  propose: (others: number[][]) => number[] | undefined,
  channel: 'scenes' | 'style' | 'background' | 'custom' | 'detail' = 'scenes',
): Promise<number[][] | undefined> {
  if (!owner || editor.aborted) return;
  const pending = new AbortController();
  const timer = setTimeout(() => pending.abort(), 300);
  const cancel = () => pending.abort();
  editor.addEventListener('abort', cancel, { once: true });
  try {
    const locks = navigator.locks;
    if (!locks?.query || !locks.request) return;
    // A locked backdrop may vary its camera only. Do not advertise that
    // camera number as a chosen location to a free set in another tab.
    const namespace = channel === 'scenes' ? 'planning' : 'camera:' + channel;
    const scope = 'zimage:commerce:' + namespace + ':1:' + encodeURIComponent(owner);
    const prefix = scope + ':';
    const signal = pending.signal;
    const unavailable = new Promise<undefined>((resolve) =>
      signal.addEventListener('abort', () => resolve(undefined), {
        once: true,
      }),
    );
    const request = locks.request(scope, { signal }, async () => {
      const snapshot = await locks.query();
      if (signal.aborted) return;
      const others = activeChoices(snapshot, prefix, draft);
      const scenes = propose(others);
      if (!scenes?.length) return;
      const token = scenes.map((n) => n.toString(16)).join('');
      await advertise(locks, prefix + draft + ':' + (Date.now() + lifetime) + ':' + token, signal, editor);
      return others.length && !signal.aborted ? others : undefined;
    });
    // A missing/disabled API or a suspended tab cannot fail a valid sample.
    return await Promise.race([request, unavailable]);
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    editor.removeEventListener('abort', cancel);
  }
}
