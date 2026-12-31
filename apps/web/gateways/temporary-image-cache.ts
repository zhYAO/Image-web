// Immutable blobs only. This holds no permissions, signatures or object URLs.
// Fixed deadlines keep frequent reads from extending a photo's lifetime.
export class TemporaryImageCache {
  private readonly entries = new Map<string, {
    file: Blob;
    until: number;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private bytes = 0;

  constructor(private readonly maxItems: number, private readonly maxBytes: number, private readonly ttl: number) {}

  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (entry.until > Date.now()) return entry.file;
    this.delete(key);
  }

  put(key: string, file: Blob, expiresAt: number) {
    this.delete(key);
    const now = Date.now();
    const until = Math.min(expiresAt, now + this.ttl);
    if (!(until > now) || !file.size || file.size > this.maxBytes) return;
    while (this.entries.size && (this.entries.size >= this.maxItems || this.bytes + file.size > this.maxBytes))
      this.delete(this.entries.keys().next().value!);
    const timer = setTimeout(() => this.delete(key), until - now);
    timer.unref?.();
    this.entries.set(key, { file, until, timer });
    this.bytes += file.size;
  }

  delete(key: string) {
    const old = this.entries.get(key);
    if (!old) return;
    clearTimeout(old.timer);
    this.entries.delete(key);
    this.bytes -= old.file.size;
  }

  clear() {
    for (const key of this.entries.keys()) this.delete(key);
  }
}
