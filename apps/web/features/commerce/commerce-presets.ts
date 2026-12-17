import type { CommerceSlot, ProviderCapability } from '@zimage/domain';
import { normalizeGenerationSelection } from '@/features/workspace/GenerationConfig';

export type CommerceGenerationSettings = Pick<CommerceSlot, 'provider' | 'model' | 'aspectRatio' | 'resolution'>;

export function commerceGenerationPreset(capabilities: ProviderCapability[]): CommerceGenerationSettings {
  const value = normalizeGenerationSelection(capabilities, { aspectRatio: '1:1', resolution: '1K', count: 1 });
  return { provider: value.provider ?? 'openai', model: value.model ?? 'gpt-image-2.6-flare', aspectRatio: value.aspectRatio, resolution: value.resolution };
}

export function hasCommerceModel(capabilities: ProviderCapability[], settings: CommerceGenerationSettings) {
  return capabilities.some(item => item.provider === settings.provider && item.models.some(model => model.id === settings.model));
}

export function portraitIfSupported(capabilities: ProviderCapability[], settings: CommerceGenerationSettings) {
  const provider = capabilities.find(item => item.provider === settings.provider);
  const model = provider?.models.find(item => item.id === settings.model);
  return model?.aspectRatios.includes('3:4') ? { ...settings, aspectRatio: '3:4' as const } : settings;
}

/** Preserve supported dimensions when a saved, unsubmitted draft outlives its provider. */
export function currentCommerceSettings(capabilities: ProviderCapability[], settings: CommerceGenerationSettings): CommerceGenerationSettings {
  const supported = hasCommerceModel(capabilities, settings);
  const normalized = normalizeGenerationSelection(capabilities, {
    count: 1, aspectRatio: settings.aspectRatio, resolution: settings.resolution,
    ...(supported ? { provider: settings.provider, model: settings.model } : {}),
  });
  const { provider, model, aspectRatio, resolution } = normalized;
  return provider && model ? { provider, model, aspectRatio, resolution } : settings;
}
