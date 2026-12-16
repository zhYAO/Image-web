import { describe, expect, it } from 'vitest';

import {
  CHAT_PROVIDER_MODELS,
  IMAGE_PROVIDER_CAPABILITIES,
  MODEL_REGISTRY_VERSION,
  PHASE1_SKILLS,
  generationBatchSchema,
  isActiveChatModel,
  resolveImageModel,
} from '../src';

describe('versioned OpenAI-only model and skill registry', () => {
  it('exposes only GPT-6.1 Sol for chat and GPT Image 2.6 Flare/Sunburst for images', () => {
    expect(MODEL_REGISTRY_VERSION).toBe('2026-12-10.1');
    expect(CHAT_PROVIDER_MODELS.map((model) => model.id)).toEqual(['gpt-6.1-sol']);
    expect(isActiveChatModel('gpt-6.1-sol')).toBe(true);
    expect(isActiveChatModel('doubao')).toBe(false);
    expect(isActiveChatModel('gpt-6-astra')).toBe(false);
    expect(IMAGE_PROVIDER_CAPABILITIES.map((capability) => ({
      provider: capability.provider,
      models: capability.models.map((model) => model.id),
    }))).toEqual([
      { provider: 'openai', models: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] },
    ]);
  });

  it('defaults image resolution to gpt-image-2.6-flare with 5 aspect ratios, 1K and up to 10 references', () => {
    const resolved = resolveImageModel({});
    expect(resolved).toMatchObject({
      provider: 'openai',
      model: 'gpt-image-2.6-flare',
      capability: {
        aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
        resolutions: ['1K'],
        maxImages: 4,
        maxReferences: 10,
      },
    });
    expect(resolveImageModel({ provider: 'openai', model: 'gpt-image-2.6-sunburst' })).toMatchObject({
      provider: 'openai',
      model: 'gpt-image-2.6-sunburst',
      capability: {
        aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
        resolutions: ['1K'],
        maxImages: 4,
        maxReferences: 10,
      },
    });
  });

  it('fails closed for unsupported or removed provider/model pairs', () => {
    expect(() => resolveImageModel({ model: 'doubao-seedream-5.0-pro', provider: 'seedream' })).toThrow(/不支持/);
    expect(() => resolveImageModel({ model: 'seedream-5.0-flash', provider: 'seedream' })).toThrow(/不支持/);
    expect(() => resolveImageModel({ model: 'gemini-3-pro-image', provider: 'gemini' })).toThrow(/不支持/);
  });

  it('continues parsing historical generation batch records with legacy provider/model strings', () => {
    const batch = {
      id: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      model: 'doubao-seedream-5.0-pro',
      provider: 'seedream',
      source: 'direct',
      prompt: 'original prompt',
      status: 'succeeded',
      config: { count: 1, aspectRatio: '1:1', resolution: '2K' },
      createdAt: new Date().toISOString(),
      assets: [{ id: crypto.randomUUID(), status: 'succeeded' }],
    };
    expect(generationBatchSchema.parse(batch).model).toBe('doubao-seedream-5.0-pro');
  });

  it('publishes exactly three official versioned skills without execution instructions', () => {
    expect(PHASE1_SKILLS).toHaveLength(3);
    expect(PHASE1_SKILLS.every((skill) => !('promptTemplate' in skill) && !('fields' in skill))).toBe(true);
    expect(PHASE1_SKILLS.every((skill) => /^2\.0\.0$/.test(skill.version))).toBe(true);
  });
});
