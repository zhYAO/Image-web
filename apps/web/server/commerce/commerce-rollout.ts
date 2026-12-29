/** Gate creation only. Reads, downloads, and recovery of an already accepted
 * request must still work while new directions are paused. */
export function directionEnabled(owner: string, scene: string) {
  const raw = process.env.ZIMAGE_COMMERCE_DIRECTION_PERCENT ?? '100';
  if (!/^(?:100|[1-9]?\d)$/.test(raw)) return false;
  const enabled = process.env.ZIMAGE_COMMERCE_DIRECTION_SCENES;
  if (
    enabled !== undefined &&
    !enabled
      .split(',')
      .map((v) => v.trim())
      .includes(scene)
  )
    return false;
  const bucket = Number.parseInt(owner.slice(0, 8), 16) / 0x1_0000_0000;
  return bucket * 100 < Number(raw);
}

// An exact account allowlist is opt-in. A typo, empty value or wildcard
// must not turn a paid experiment on for the public.
export function retouchAccess(owner: string) {
  const enabled = /^[a-f0-9-]{36}$/i.test(owner) &&
    !!process.env.ZIMAGE_COMMERCE_RETOUCH_USERS?.split(',').some(id => id.trim() === owner);
  return {
    enabled,
    submit: enabled && process.env.ZIMAGE_COMMERCE_RETOUCH_SUBMIT_ENABLED === 'true' &&
      process.env.ZIMAGE_COMMERCE_SUBMIT_ENABLED !== 'false',
  };
}
