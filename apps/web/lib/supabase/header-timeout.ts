// Bound connection and response headers. Storage downloads retain their own body budget.
export const fetchWithHeaderTimeout: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetch(input, { ...init, signal: original ? AbortSignal.any([original, controller.signal]) : controller.signal });
  } finally { clearTimeout(timer); }
};
