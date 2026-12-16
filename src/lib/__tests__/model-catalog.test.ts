/**
 * Which metadata the reply's reasoning effort is clamped against: the OpenRouter catalog
 * (with the `:batch` variant falling back to its base id) and the cached NanoGPT list.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const nanogptModels = [
    { modelId: 'z-ai/glm-5.3', reasoning: { efforts: ['max', 'high', 'low'], mandatory: true } },
    { modelId: 'plain/model', reasoning: null },
    { modelId: 'old/cached' },
];
vi.mock('@/stores/settings-store', () => ({
    useSettingsStore: { getState: () => ({ nanogptModels }) },
}));

const fetchMock = vi.fn(async () =>
    Response.json({
        data: [
            {
                id: 'google/gemini-3.1-pro-preview',
                reasoning: { mandatory: true, supported_efforts: ['high', 'medium', 'low'] },
            },
            { id: 'openrouter/free' },
        ],
    })
);
vi.stubGlobal('fetch', fetchMock);

const { getModelReasoningInfo, resolveReasoningEffort } = await import('@/lib/ai/model-catalog');

afterEach(() => fetchMock.mockClear());

describe('getModelReasoningInfo', () => {
    it('reads the OpenRouter catalog, :batch included, and tells unknown from non-reasoning', async () => {
        const gemini = { efforts: ['high', 'medium', 'low'], mandatory: true };
        expect(await getModelReasoningInfo('openrouter', 'google/gemini-3.1-pro-preview')).toEqual(
            gemini
        );
        expect(
            await getModelReasoningInfo('openrouter', 'google/gemini-3.1-pro-preview:batch')
        ).toEqual(gemini);
        expect(await getModelReasoningInfo('openrouter', 'openrouter/free')).toBeNull();
        expect(await getModelReasoningInfo('openrouter', 'not/listed')).toBeUndefined();
    });

    it('reads the cached NanoGPT list; an entry cached before the field existed is unknown', async () => {
        expect(await getModelReasoningInfo('nanogpt', 'z-ai/glm-5.3')).toEqual({
            efforts: ['max', 'high', 'low'],
            mandatory: true,
        });
        expect(await getModelReasoningInfo('nanogpt', 'plain/model')).toBeNull();
        expect(await getModelReasoningInfo('nanogpt', 'old/cached')).toBeUndefined();
        expect(await getModelReasoningInfo('openai', 'gpt-5')).toBeNull();
    });
});

describe('resolveReasoningEffort', () => {
    it('never fetches for auto, and clamps to what the model accepts', async () => {
        expect(await resolveReasoningEffort('openrouter', 'x/y', 'auto')).toBeUndefined();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(await resolveReasoningEffort('nanogpt', 'z-ai/glm-5.3', 'none')).toBe('low');
        expect(await resolveReasoningEffort('nanogpt', 'z-ai/glm-5.3', 'medium')).toBe('high');
    });
});
