/**
 * Verify that the classic Troupe director goes through the shared conversation payload
 * rather than falling back to a private digest prompt when context is supplied.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { directorDecide } from '@/lib/ai/scene-orchestrator';
import { backgroundAICall } from '@/lib/ai/background-ai';
import type { AgentPayload, SamplerParams } from '@/lib/ai/conversation-context';

vi.mock('@/lib/ai/background-ai', () => ({
    backgroundAICall: vi.fn(async () => ({
        content: '{"speakers":[],"sceneSummary":"ok","openThreads":[],"nextMoves":["x"]}',
        usedModel: 'mock',
        usedProvider: 'openrouter',
    })),
    resolveBackgroundRoute: vi.fn(async () => null),
}));

const route = {
    provider: 'openrouter' as const,
    model: 'mock',
    billingScope: 'free' as const,
    routing: 'openrouter-free' as const,
    resolvedAt: 0,
};

const sampler: SamplerParams = {
    temperature: 0.5,
    maxTokens: 256,
    enableReasoning: false,
    useFlexTier: false,
};

const relationships = [
    {
        from: 'Bob',
        to: 'Mara',
        axes: { trust: 10, affection: 20, respect: 30, attraction: 40 },
        ledger: [],
    },
];

const sharedPayload = (contract: string): AgentPayload => ({
    messages: [
        { role: 'system', content: 'SHARED_SYSTEM' },
        { role: 'user', content: 'transcript' },
        { role: 'system', content: contract },
    ],
    stablePrefixLength: 2,
    windowStartMessageId: 'm1',
    includedMessageCount: 1,
    tokenBreakdown: {
        system: 1,
        rag: 0,
        history: 1,
        postHistory: 1,
        total: 3,
        dynamicReserve: 0,
        historyBudget: 10,
        historyTarget: 9,
        historyHeadroom: 8,
    },
    historyWindow: { action: 'unchanged', reason: 'test', recoverableMessageCount: 0 },
});

beforeEach(() => {
    vi.mocked(backgroundAICall).mockClear();
});

describe('the classic Troupe director on the shared context', () => {
    it('sends the shared messages with the decision request as the final block', async () => {
        const built: string[] = [];
        await directorDecide({
            roster: ['Bob', 'Zed', 'Mara'],
            userName: 'Alex',
            recentMessages: [],
            relationships,
            arcPosition: 'ARC_POS',
            maxSpeakers: 2,
            context: {
                route,
                sampler,
                buildPayload: async (contract) => {
                    built.push(contract);
                    return sharedPayload(contract);
                },
            },
        });
        expect(built).toHaveLength(1);
        expect(built[0]).toContain('On stage: Bob, Zed, Mara');
        expect(built[0]).toContain('ARC_POS');
        expect(built[0]).toContain('attraction 40');
        const call = vi.mocked(backgroundAICall).mock.calls[0][0];
        expect(call.messages?.[0].content).toBe('SHARED_SYSTEM');
        expect(call.messages?.at(-1)?.content).toContain('scene DIRECTOR');
        expect(call.sampler).toEqual(sampler);
        expect(call.route).toEqual(route);
    });

    it('keeps the old digest prompt when no context is supplied', async () => {
        await directorDecide({ roster: ['Bob'], userName: 'Alex', recentMessages: [] });
        const call = vi.mocked(backgroundAICall).mock.calls[0][0];
        expect(call.messages).toBeUndefined();
        expect(call.userPrompt).toContain('On stage: Bob');
    });
});
