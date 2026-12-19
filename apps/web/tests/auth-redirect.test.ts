import { describe, expect, it } from 'vitest';

import { safeReturnTo } from '@/features/auth/return-to';

describe('auth return paths', () => {
  it.each([
    ['/workspace', '/workspace'],
    ['/create/product-set/?mode=custom#images', '/create/product-set/?mode=custom#images'],
    ['/sessions/123?task=abc&view=results#2', '/sessions/123?task=abc&view=results#2'],
    ['/login', '/workspace'],
    ['/login/again', '/workspace'],
    ['/%6cogin/again', '/workspace'],
    ['/%2Fother.example', '/workspace'],
    ['/auth%2Freset', '/workspace'],
    ['/skills/photo?tab=detail', '/skills/photo?tab=detail'],
    [null, '/workspace'],
    ['https://evil.example', '/workspace'],
    ['//evil.example/path', '/workspace'],
    ['/api/account', '/workspace'],
    ['/api', '/workspace'],
    ['/\\evil.example', '/workspace'],
    ['/auth/verify', '/workspace'],
    ['/a/../api/account', '/workspace'],
  ])('keeps only safe in-app paths: %s', (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected);
  });
});
