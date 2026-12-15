/**
 * Verify that the classic Troupe director goes through the shared conversation payload
 * rather than falling back to a private digest prompt when context is supplied.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { directorDecide } from '@/lib/ai/scene-orchestrator';
import { backgroundAICall } from '@/lib/ai/background-ai';
import {
    buildRetrievalStack,
    type AgentPayload,
    type SamplerParams,
} from '@/lib/ai/conversation-context';
import { buildConversationPayload } from '@/lib/ai/payload-builder';
import { buildCanonOptions } from '@/lib/ai/canon-context';
import { buildChronicle } from '@/lib/ai/hierarchical-summarizer';
import { resolveActiveLorebookEntries } from '@/lib/ai/rag-service';
import type { CharacterCard, Lorebook } from '@/types/character';
import type { Conversation, Message } from '@/types/chat';

vi.mock('@/lib/ai/background-ai', () => ({
    backgroundAICall: vi.fn(async () => ({
        content: '{"speakers":[],"sceneSummary":"ok","openThreads":[],"nextMoves":["x"]}',
        usedModel: 'mock',
        usedProvider: 'openrouter',
    })),
    resolveBackgroundRoute: vi.fn(async () => null),
}));

vi.mock('@/lib/ai/canon-context', () => ({
    buildCanonOptions: vi.fn(async () => ({})),
}));

vi.mock('@/lib/ai/embedding-service', () => ({
    embedText: vi.fn(async () => {
        throw new Error('embeddings disabled in unit test');
    }),
    cosineSimilarity: vi.fn(() => 0),
    getSimilarityThresholds: vi.fn(() => ({ lorebook: 0.5 })),
}));

vi.mock('@/lib/ai/rag-service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/ai/rag-service')>();
    return {
        ...actual,
        resolveActiveLorebookEntries: vi.fn(actual.resolveActiveLorebookEntries),
    };
});

vi.mock('@/lib/ai/hierarchical-summarizer', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/ai/hierarchical-summarizer')>();
    return {
        ...actual,
        buildChronicle: vi.fn(async () => ({
            text: '[CHRONICLE]\nCovered up to this turn cut.',
            stats: {
                arcs: 0,
                sections: 0,
                fragments: 1,
                omittedArcs: 0,
                omittedSections: 0,
                uncoveredEvictedMessages: 0,
                recalledFacts: 0,
            },
        })),
    };
});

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
    vi.mocked(buildCanonOptions).mockReset();
    vi.mocked(buildCanonOptions).mockResolvedValue({});
    vi.mocked(resolveActiveLorebookEntries).mockClear();
    vi.mocked(buildChronicle).mockClear();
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

const testCard: CharacterCard = {
    id: 'card-retrieval',
    name: 'Kael',
    description: 'A quiet archivist.',
    personality: 'Observant',
    scenario: 'The archives.',
    first_mes: 'Welcome.',
    mes_example: '',
};

function makeMessage(id: string, content: string, order: number): Message {
    return {
        id,
        conversationId: 'conv-retrieval',
        parentId: order > 1 ? `m${order - 1}` : null,
        role: order % 2 === 1 ? 'user' : 'assistant',
        content,
        isActiveBranch: true,
        createdAt: new Date(order * 1000),
        messageOrder: order,
        regenerationIndex: 0,
    };
}

describe('buildRetrievalStack and Chronicle eviction sync', () => {
    it('retrieval stack scans canon text for lorebook keys', async () => {
        vi.mocked(buildCanonOptions).mockResolvedValue({
            canonDossiers: [
                {
                    work: 'Bleach',
                    character: 'Rukia',
                    timelineCap: 'Arc 1',
                    identity: 'Shinigami of Squad 13 stationed near Soul Society.',
                    relationships: [],
                    backstory: 'Adopted into the Kuchiki clan.',
                    fetchedAt: 0,
                },
            ],
        });

        const lorebook: Lorebook = {
            name: 'World',
            entries: [
                {
                    keys: ['Soul Society'],
                    content: 'Realm of spirits and the Gotei 13.',
                    enabled: true,
                },
            ],
        };
        const history = [makeMessage('m1', 'Hello there, nice weather today.', 1)];

        const stack = await buildRetrievalStack({
            character: testCard,
            conversation: {
                id: 'conv-retrieval',
                characterId: testCard.id,
                title: 'Test',
                createdAt: new Date(0),
                updatedAt: new Date(0),
            },
            history,
            activeBranchMessageIds: ['m1'],
            preset: null,
            lorebook,
            enableHierarchicalSummaries: false,
            persistSticky: false,
        });

        expect(stack.activeEntries.map((e) => e.content)).toContain(
            'Realm of spirits and the Gotei 13.'
        );
    });

    it('backstory-less dossier never renders "undefined"', async () => {
        vi.mocked(buildCanonOptions).mockResolvedValue({
            canonDossiers: [
                {
                    work: 'TestWork',
                    character: 'Sora',
                    timelineCap: 'Ch 1',
                    identity: 'Wanderer of the glass dunes.',
                    relationships: [],
                    // Simulate a stored dossier missing backstory at runtime
                    backstory: undefined as unknown as string,
                    fetchedAt: 0,
                },
            ],
        });

        const lorebook: Lorebook = {
            name: 'World',
            entries: [
                {
                    keys: ['undefined'],
                    content: 'MUST_NOT_FIRE',
                    enabled: true,
                },
            ],
        };
        const history = [makeMessage('m1', 'We walk across the dunes.', 1)];

        const stack = await buildRetrievalStack({
            character: testCard,
            conversation: {
                id: 'conv-retrieval',
                characterId: testCard.id,
                title: 'Test',
                createdAt: new Date(0),
                updatedAt: new Date(0),
            },
            history,
            activeBranchMessageIds: ['m1'],
            preset: null,
            lorebook,
            enableHierarchicalSummaries: false,
            persistSticky: false,
        });

        const resolverCall = vi.mocked(resolveActiveLorebookEntries).mock.calls[0][0];
        expect(resolverCall.extraScanText).toBeDefined();
        expect(resolverCall.extraScanText).not.toContain('undefined');
        expect(stack.activeEntries).toHaveLength(0);
    });

    it("chronicle covers messages evicted by this turn's cut", async () => {
        // 20 hefty messages; the previous turn had anchored the cut at m3 (N = 2 evicted).
        // With a tight context window and a fixed dynamic reserve, THIS turn cuts deeper
        // (M > 2). Chronicle must receive M, not the stale N = 2.
        const history = Array.from({ length: 20 }, (_, i) =>
            makeMessage(
                `m${i + 1}`,
                `Turn ${i + 1}: ` + 'The lantern flickers along the wet cobblestones. '.repeat(8),
                i + 1
            )
        );
        const conv: Conversation = {
            id: 'conv-retrieval',
            characterId: testCard.id,
            title: 'Long Chat',
            historyCutMessageId: 'm3', // stale N = 2
            dynamicReserveTokens: 200,
            createdAt: new Date(0),
            updatedAt: new Date(0),
        };

        const stack = await buildRetrievalStack({
            character: testCard,
            conversation: conv,
            history,
            activeBranchMessageIds: history.map((m) => m.id),
            preset: null,
            lorebook: null,
            enableHierarchicalSummaries: true,
            persistSticky: false,
        });

        const result = await buildConversationPayload({
            mode: 'generate',
            character: testCard,
            activeEntries: stack.activeEntries,
            history,
            recentMessages: history,
            activePreset: null,
            activeEngine: null,
            canonOptions: stack.canonOptions,
            maxContextTokens: 1200,
            maxOutputTokens: 200,
            historyCutMessageId: conv.historyCutMessageId,
            dynamicReserveTokens: conv.dynamicReserveTokens,
            retrieveChronicle: stack.chronicle,
        });

        expect(result.historyWindow.action).toBe('cut');
        const cutM = result.droppedMessageCount;
        expect(cutM).toBeGreaterThan(2);
        expect(vi.mocked(buildChronicle)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(buildChronicle).mock.calls[0][2]).toBe(cutM);

        // Memoisation stays intact: a second call within the beat returns the first result.
        const second = await stack.chronicle!(500, 999);
        expect(second.text).toContain('Covered up to this turn cut.');
        expect(vi.mocked(buildChronicle)).toHaveBeenCalledTimes(1);
    });
});
