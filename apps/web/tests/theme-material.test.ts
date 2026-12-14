import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../app/globals.css'), 'utf8');
const light = css.match(/:root\s*\{([^}]+)\}/)?.[1] ?? '';
const dark = css.match(/:root\[data-z-theme="dark"\]\s*\{([^}]+)\}/)?.[1] ?? '';
const token = (block: string, name: string) => new RegExp(`--z-${name}:\\s*([^;]+);`).exec(block)?.[1];

type RGB = [number, number, number];

function rgb(block: string, name: string, background?: RGB): RGB {
  const value = token(block, name) ?? '';
  if (/^#([a-f\d]{3}|[a-f\d]{6})$/i.test(value)) {
    const hex = value.length === 4 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
    const bits = parseInt(hex, 16);
    return [bits >>> 16, (bits >>> 8) & 255, bits & 255];
  }
  if (background && /^rgba\([\d., ]+\)$/.test(value)) {
    const [r, g, b, alpha, ...rest] = value.slice(5, -1).split(',').map(Number);
    if (r !== undefined && g !== undefined && b !== undefined && alpha !== undefined && !rest.length
      && [r, g, b].every(n => n >= 0 && n <= 255) && alpha >= 0 && alpha <= 1) {
      const blend = (fg: number, bg: number) => fg * alpha + bg * (1 - alpha);
      return [blend(r, background[0]), blend(g, background[1]), blend(b, background[2])];
    }
  }
  throw new Error(`Cannot measure --z-${name} (${value})`);
}

function luminance([r, g, b]: RGB) {
  function linear(channel: number) {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

describe('reference system palette', () => {
  it('keeps reference reading surfaces and violet brand in light mode', () => {
    expect(token(light, 'bg')).toBe('#f5f4f8');
    expect(token(light, 'panel')).toBe('#fff');
    expect(token(light, 'text')).toBe('#292630');
    expect(token(light, 'primary')).toBe('#7050b5');
  });
  it('keeps reference dark surfaces with readable foregrounds', () => {
    expect(token(dark, 'panel')).toBe('#25212d');
    expect(token(dark, 'text')).toBe('#f2edf7');
    expect(token(dark, 'primary')).toBe('#b99ae9');
  });

  it.each([['light', light], ['dark', dark]])('preserves %s text and control contrast', (_, block) => {
    function check(fg: string, bg: string, minimum = 4.5) {
      const a = luminance(rgb(block, fg));
      const b = luminance(rgb(block, bg, rgb(block, 'bg')));
      expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${fg} on ${bg}`).toBeGreaterThanOrEqual(minimum);
    }
    for (const surface of ['bg', 'panel', 'control-bg', 'glass-nav', 'glass-overlay']) {
      check('text', surface);
      check('muted', surface);
      check('focus', surface, 3);
      check('border-control', surface, 3);
    }
    check('placeholder', 'control-bg');
    for (const state of ['primary', 'primary-hover', 'primary-active']) check('on-primary', state);
    for (const state of ['success', 'warning', 'error']) check(state, `${state}-soft`);
  });
});
