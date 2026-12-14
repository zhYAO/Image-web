import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../app/globals.css'), 'utf8');
const light = css.match(/:root\s*\{([^}]+)\}/)?.[1] ?? '';
const dark = css.match(/:root\[data-z-theme="dark"\]\s*\{([^}]+)\}/)?.[1] ?? '';
const token = (block: string, name: string) => new RegExp(`--z-${name}:\\s*([^;]+);`).exec(block)?.[1];

function rgb(block: string, name: string, background?: number[]) {
  const value = token(block, name) ?? '';
  if (/^#([a-f\d]{3}|[a-f\d]{6})$/i.test(value)) {
    const hex = value.length === 4 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  }
  if (background && /^rgba\([\d., ]+\)$/.test(value)) {
    const channels = value.slice(5, -1).split(',').map(Number);
    const alpha = channels[3];
    return background.map((bg, i) => channels[i] * alpha + bg * (1 - alpha));
  }
  throw new Error(`Cannot measure --z-${name} (${value})`);
}

function luminance(channels: number[]) {
  const [r, g, b] = channels.map(channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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
