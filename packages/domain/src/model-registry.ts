import { OFFICIAL_SKILLS } from './official-skills';
import type { ProviderCapability } from './types';

export const MODEL_REGISTRY_VERSION = '2026-12-10.1';
export const UNSUPPORTED_IMAGE_CONFIG_MESSAGE = '不支持当前生图配置，请刷新页面后重新确认生成设置。';

export const CHAT_PROVIDER_MODELS = [
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', provider: 'gpt-6.1-sol' },
] as const;

export function isActiveChatModel(value: string): boolean {
  return CHAT_PROVIDER_MODELS.some((m) => m.id === value);
}

export const IMAGE_PROVIDER_CAPABILITIES: ProviderCapability[] = [
  {
    provider: 'openai',
    models: [
      {
        id: 'gpt-image-2.6-flare',
        label: 'GPT Image 2.6 Flare',
        aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
        resolutions: ['1K'],
        maxImages: 4,
        maxReferences: 10,
      },
      {
        id: 'gpt-image-2.6-sunburst',
        label: 'GPT Image 2.6 Sunburst',
        aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
        resolutions: ['1K'],
        maxImages: 4,
        maxReferences: 10,
      },
    ],
  },
];

// Compatibility name retained for existing mock fixtures; content is the Phase 2 registry.
export { OFFICIAL_SKILLS as PHASE1_SKILLS } from './official-skills';

export function resolveImageModel(input: { model?: string; provider?: string }) {
  const provider = input.provider ?? IMAGE_PROVIDER_CAPABILITIES[0]?.provider;
  const capability = IMAGE_PROVIDER_CAPABILITIES.find((candidate) => candidate.provider === provider);
  const model = input.model ?? capability?.models[0]?.id;
  const modelCapability = capability?.models.find((candidate) => candidate.id === model);
  if (!provider || !model || !modelCapability) {
    throw new Error(UNSUPPORTED_IMAGE_CONFIG_MESSAGE);
  }
  return { capability: modelCapability, model, provider };
}

export function resolveSkill(skillId?: string) {
  if (!skillId) return undefined;
  const skill = OFFICIAL_SKILLS.find((candidate) => candidate.id === skillId);
  if (!skill) throw new Error('不支持的技能版本。');
  return skill;
}
