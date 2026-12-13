// An upload cannot receive response headers until the request body has crossed
// the network. Allow the full 10 MiB on a slow uplink without extending RPCs,
// auth, downloads, or Storage cleanup. The write intent expires after 10 min.
function headerTimeout(input: RequestInfo | URL, init?: RequestInit) {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  if (method === 'POST' || method === 'PUT') {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.includes('/storage/v1/object/uploads/')) return 120_000;
  }
  return 15_000;
}

export const fetchWithHeaderTimeout: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const timer = setTimeout(() => controller.abort(), headerTimeout(input, init));
  try {
    return await fetch(input, { ...init, signal: original ? AbortSignal.any([original, controller.signal]) : controller.signal });
  } finally { clearTimeout(timer); }
};
