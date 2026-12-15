import { beforeEach, describe, expect, it } from 'vitest';
import { FREE_MODELS, pickNanogptBackgroundModel } from '@/lib/ai/background-ai';
import { DEFAULT_MODELS, useSettingsStore } from '@/stores/settings-store';

describe('default models and background model selection', () => {
    beforeEach(() => {
        useSettingsStore.setState({
            nanogptBackgroundModel: null,
            nanogptModels: [],
        });
    });

    it('free chain is the openrouter/free router', () => {
        expect(FREE_MODELS).toEqual(['openrouter/free']);
        const freeEntry = DEFAULT_MODELS.find((m) => m.modelId === 'openrouter/free');
        expect(freeEntry).toMatchObject({
            name: 'Gratuit (routeur OpenRouter)',
            modelId: 'openrouter/free',
            provider: 'openrouter',
            isFree: true,
        });
    });

    it('auto-pick skips thinking variants', () => {
        useSettingsStore.setState({
            nanogptBackgroundModel: null,
            nanogptModels: [
                {
                    id: 'nanogpt:deepseek/deepseek-r1:thinking',
                    name: 'DeepSeek R1 Thinking',
                    modelId: 'deepseek/deepseek-r1:thinking',
                    provider: 'nanogpt',
                    isFree: true,
                },
                {
                    id: 'nanogpt:z-ai/glm-5.3:thinking',
                    name: 'GLM 5.3 Thinking',
                    modelId: 'z-ai/glm-5.3:thinking',
                    provider: 'nanogpt',
                    isFree: true,
                },
                {
                    id: 'nanogpt:qwen/qwen3-32b',
                    name: 'Qwen 3 32B',
                    modelId: 'qwen/qwen3-32b',
                    provider: 'nanogpt',
                    isFree: true,
                },
            ],
        });

        // DeepSeek and GLM are both thinking variants -> skipped in favor of non-thinking Qwen.
        expect(pickNanogptBackgroundModel()).toBe('qwen/qwen3-32b');
    });

    it('explicit user-selected thinking model still takes priority', () => {
        useSettingsStore.setState({
            nanogptBackgroundModel: 'z-ai/glm-5.3:thinking',
            nanogptModels: [
                {
                    id: 'nanogpt:deepseek/deepseek-v4',
                    name: 'DeepSeek V4',
                    modelId: 'deepseek/deepseek-v4',
                    provider: 'nanogpt',
                    isFree: true,
                },
            ],
        });

        expect(pickNanogptBackgroundModel()).toBe('z-ai/glm-5.3:thinking');
    });
});
