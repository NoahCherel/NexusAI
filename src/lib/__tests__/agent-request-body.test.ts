/**
 * Verify the request body sent by `backgroundAICall` for small extraction agents.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundAICall } from '@/lib/ai/background-ai';
import { useSettingsStore } from '@/stores/settings-store';

// The key vault is not what this file is about; the request body is.
vi.mock('@/lib/crypto', () => ({
    decryptApiKey: vi.fn(async () => 'test-key'),
    encryptApiKey: vi.fn(async (k: string) => k),
    validateApiKey: vi.fn(() => ({ isValid: true })),
}));

const route = {
    provider: 'openrouter' as const,
    model: 'test/model',
    billingScope: 'free' as const,
    routing: 'openrouter-free' as const,
    resolvedAt: 0,
};

function streamed(text: string): Response {
    return {
        ok: true,
        status: 200,
        body: {
            getReader: () => {
                let done = false;
                return {
                    read: async () => {
                        if (done) return { done: true, value: undefined };
                        done = true;
                        return { done: false, value: new TextEncoder().encode(text) };
                    },
                };
            },
        },
    } as unknown as Response;
}

let bodies: Record<string, unknown>[] = [];

beforeEach(() => {
    bodies = [];
    useSettingsStore.setState({
        apiKeys: [{ provider: 'openrouter', encryptedKey: 'plain:key', label: 'test' }],
    } as never);
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit) => {
            bodies.push(JSON.parse(String(init.body)));
            return streamed(
                '{"sceneGoal":"ok"}\n<|nexus_usage|>{"promptTokens":1234,"completionTokens":56}'
            );
        })
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('backgroundAICall request body', () => {
    it('keeps the legacy single-prompt shape for the small extraction agents', async () => {
        await backgroundAICall({
            systemPrompt: 'You extract facts.',
            userPrompt: 'BEAT TEXT',
            route,
            temperature: 0.2,
            maxTokens: 300,
        });
        const body = bodies[0];
        expect(body.systemPrompt).toBe('You extract facts.');
        expect(body.messages).toEqual([{ role: 'user', content: 'BEAT TEXT' }]);
        expect(body.temperature).toBe(0.2);
        expect(body.topP).toBeUndefined();
    });
});
