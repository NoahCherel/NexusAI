/**
 * Tests for the hierarchical summarizer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    shouldCreateL0Summary,
    shouldCreateL1Summary,
    shouldCreateL2Summary,
    getNextChunkToSummarize,
    getL0SummariesForL1,
    getL1SummariesForL2,
    parseSummarizationResponse,
    buildL0Prompt,
    buildL1Prompt,
    buildL2Prompt,
    isSummaryOnBranch,
    planNextFragment,
    requestSummary,
    SUMMARY_MAX_TOKENS,
    SUMMARY_TIMEOUT_MS,
    SUMMARIZATION_PROMPT_L0,
    SUMMARIZATION_PROMPT_L1,
    SUMMARIZATION_PROMPT_L2,
} from '../ai/hierarchical-summarizer';
import { backgroundAICall, normalizeThinkText } from '../ai/background-ai';
import type { MemorySummary } from '@/types/rag';
import type { Message } from '@/types/chat';

vi.mock('../ai/background-ai', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../ai/background-ai')>();
    return {
        ...actual,
        backgroundAICall: vi.fn(),
    };
});

// Helper to create mock summary
function mockSummary(overrides: Partial<MemorySummary> = {}): MemorySummary {
    return {
        id: `summary-${Math.random().toString(36).slice(2)}`,
        conversationId: 'conv-1',
        level: 0,
        content: 'Test summary',
        keyFacts: [],
        messageRange: [0, 10],
        childIds: [],
        createdAt: Date.now(),
        ...overrides,
    };
}

// Helper to create mock messages
function mockMessages(count: number): Message[] {
    return Array.from({ length: count }, (_, i) => ({
        id: `msg-${i}`,
        conversationId: 'conv-1',
        parentId: i > 0 ? `msg-${i - 1}` : null,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `Message content ${i}`,
        createdAt: new Date(Date.now() + i * 1000),
        isActiveBranch: true,
        messageOrder: i + 1,
        regenerationIndex: 0,
    })) as Message[];
}

describe('shouldCreateL0Summary', () => {
    it('returns true when enough uncovered messages exist', () => {
        expect(shouldCreateL0Summary(10, [])).toBe(true);
        expect(shouldCreateL0Summary(20, [mockSummary()])).toBe(true);
    });

    it('returns false when messages are already covered', () => {
        expect(shouldCreateL0Summary(5, [])).toBe(false);
        expect(shouldCreateL0Summary(10, [mockSummary()])).toBe(false);
    });

    it('returns false for zero messages', () => {
        expect(shouldCreateL0Summary(0, [])).toBe(false);
    });
});

describe('shouldCreateL1Summary', () => {
    it('returns true when 5+ L0 summaries exist uncovered', () => {
        const l0s = Array.from({ length: 5 }, (_, i) => mockSummary({ id: `l0-${i}`, level: 0 }));
        expect(shouldCreateL1Summary(l0s)).toBe(true);
    });

    it('returns false when fewer than 5 L0 summaries', () => {
        const l0s = Array.from({ length: 4 }, (_, i) => mockSummary({ id: `l0-${i}`, level: 0 }));
        expect(shouldCreateL1Summary(l0s)).toBe(false);
    });
});

describe('shouldCreateL2Summary', () => {
    it('returns true when 3+ L1 summaries exist uncovered', () => {
        const summaries = Array.from({ length: 3 }, (_, i) =>
            mockSummary({ id: `l1-${i}`, level: 1 })
        );
        expect(shouldCreateL2Summary(summaries)).toBe(true);
    });

    it('returns false when fewer than 3 L1 summaries', () => {
        const summaries = Array.from({ length: 2 }, (_, i) =>
            mockSummary({ id: `l1-${i}`, level: 1 })
        );
        expect(shouldCreateL2Summary(summaries)).toBe(false);
    });
});

describe('getNextChunkToSummarize', () => {
    it('returns first 10 messages when no summaries exist', () => {
        const messages = mockMessages(15);
        const chunk = getNextChunkToSummarize(messages, []);
        expect(chunk).not.toBeNull();
        expect(chunk!.length).toBe(10);
    });

    it('returns next chunk after existing summaries', () => {
        const messages = mockMessages(25);
        const summaries = [mockSummary()]; // 1 L0 = 10 messages covered
        const chunk = getNextChunkToSummarize(messages, summaries);
        expect(chunk).not.toBeNull();
        expect(chunk!.length).toBe(10);
        expect(chunk![0].id).toBe('msg-10'); // Starts from message 10
    });

    it('returns null when not enough unsummarized messages', () => {
        const messages = mockMessages(5);
        const chunk = getNextChunkToSummarize(messages, []);
        expect(chunk).toBeNull();
    });
});

describe('getL0SummariesForL1', () => {
    it('returns uncovered L0s when threshold reached', () => {
        const summaries = Array.from({ length: 5 }, (_, i) =>
            mockSummary({ id: `l0-${i}`, level: 0, messageRange: [i * 10, i * 10 + 9] })
        );
        const result = getL0SummariesForL1(summaries);
        expect(result).not.toBeNull();
        expect(result!.length).toBe(5);
    });

    it('returns null when not enough uncovered L0s', () => {
        const l0s = Array.from({ length: 5 }, (_, i) => mockSummary({ id: `l0-${i}`, level: 0 }));
        const l1 = mockSummary({
            id: 'l1-0',
            level: 1,
            childIds: l0s.map((s) => s.id),
        });
        const result = getL0SummariesForL1([...l0s, l1]);
        expect(result).toBeNull();
    });
});

describe('getL1SummariesForL2', () => {
    it('returns uncovered L1s when threshold reached', () => {
        const summaries = Array.from({ length: 3 }, (_, i) =>
            mockSummary({ id: `l1-${i}`, level: 1, messageRange: [i * 50, i * 50 + 49] })
        );
        const result = getL1SummariesForL2(summaries);
        expect(result).not.toBeNull();
        expect(result!.length).toBe(3);
    });
});

describe('parseSummarizationResponse', () => {
    it('parses valid JSON response', () => {
        const response =
            '{"summary": "The hero fought the dragon.", "keyFacts": ["Dragon defeated", "Hero injured"]}';
        const result = parseSummarizationResponse(response);
        expect(result).not.toBeNull();
        expect(result!.summary).toBe('The hero fought the dragon.');
        expect(result!.keyFacts).toHaveLength(2);
    });

    it('extracts JSON from markdown fences', () => {
        const response = '```json\n{"summary": "Test summary", "keyFacts": []}\n```';
        const result = parseSummarizationResponse(response);
        expect(result).not.toBeNull();
        expect(result!.summary).toBe('Test summary');
    });

    it('strips <think> blocks and uses raw text as fallback', () => {
        const response = '<think>internal reasoning</think>This is the actual summary.';
        const result = parseSummarizationResponse(response);
        expect(result).not.toBeNull();
        expect(result!.summary).toBe('This is the actual summary.');
    });

    it('returns null for empty string', () => {
        const result = parseSummarizationResponse('');
        expect(result).toBeNull();
    });

    it('handles JSON with extra text around it', () => {
        const response =
            'Here is the summary:\n{"summary": "Important events", "keyFacts": ["fact1"]}\nDone!';
        const result = parseSummarizationResponse(response);
        expect(result).not.toBeNull();
        expect(result!.summary).toBe('Important events');
    });

    it('returns null when truncated mid-reasoning (unclosed <think>)', () => {
        const response = '<think>Let me analyze these 10 messages carefully. First, the hero...';
        expect(parseSummarizationResponse(response)).toBeNull();
    });

    it('ignores braces inside <think> when extracting final JSON', () => {
        const response =
            '<think>I should output { "summary": ... } in French.</think>\n{"summary": "Le héros a vaincu le dragon.", "keyFacts": ["Dragon vaincu"]}';
        const result = parseSummarizationResponse(response);
        expect(result).not.toBeNull();
        expect(result!.summary).toBe('Le héros a vaincu le dragon.');
        expect(result!.keyFacts).toEqual(['Dragon vaincu']);
    });

    it('returns null when JSON has an empty summary', () => {
        expect(parseSummarizationResponse('{"summary": "   ", "keyFacts": ["fact"]}')).toBeNull();
    });

    it('uses a high token budget for reasoning models', () => {
        expect(SUMMARY_MAX_TOKENS).toBe(12_000);
    });
});

describe('normalizeThinkText', () => {
    it('returns empty string in strict-remove-blocks when only reasoning was emitted', () => {
        expect(
            normalizeThinkText('<think>step 1</think><think>step 2</think>', 'strict-remove-blocks')
        ).toBe('');
        expect(normalizeThinkText('<think>cut off mid-thought...', 'strict-remove-blocks')).toBe(
            ''
        );
    });

    it('keeps the final answer outside <think> in strict-remove-blocks', () => {
        expect(
            normalizeThinkText(
                '<think>reasoning</think>\n{"summary": "Done", "keyFacts": []}',
                'strict-remove-blocks'
            )
        ).toBe('{"summary": "Done", "keyFacts": []}');
    });
});

describe('isSummaryOnBranch', () => {
    const branch = new Set(['m0', 'm1', 'm2', 'b3', 'b4']);

    it('returns true when anchorMessageId is in the active branch', () => {
        const s = mockSummary({ messageRange: [0, 5], anchorMessageId: 'b4' });
        expect(isSummaryOnBranch(s, branch)).toBe(true);
    });

    it('returns false when anchorMessageId belongs to a sibling branch', () => {
        const s = mockSummary({ messageRange: [0, 5], anchorMessageId: 'a4' });
        expect(isSummaryOnBranch(s, branch)).toBe(false);
    });

    it('returns true for a legacy summary with neither anchor nor branchPath', () => {
        const s = mockSummary({ messageRange: [0, 5] });
        expect(isSummaryOnBranch(s, branch)).toBe(true);
    });

    it('uses bounded range end on legacy branchPath instead of matching shared roots', () => {
        const siblingLegacy = mockSummary({
            messageRange: [0, 5],
            branchPath: ['m0', 'm1', 'm2', 'a3', 'a4'],
        });
        expect(isSummaryOnBranch(siblingLegacy, branch)).toBe(false);

        const sharedPrefixLegacy = mockSummary({
            messageRange: [0, 3],
            branchPath: ['m0', 'm1', 'm2', 'a3', 'a4'],
        });
        expect(isSummaryOnBranch(sharedPrefixLegacy, branch)).toBe(true);
    });
});

describe('planNextFragment', () => {
    it('planNextFragment never includes the last message', () => {
        const ten = mockMessages(10);
        expect(planNextFragment(ten, [], 10)).toBeNull();

        const eleven = mockMessages(11);
        const planned = planNextFragment(eleven, [], 10);
        expect(planned).not.toBeNull();
        expect(planned!.startIdx).toBe(0);
        expect(planned!.chunk).toHaveLength(10);
        expect(planned!.chunk.map((m) => m.id)).toEqual(eleven.slice(0, 10).map((m) => m.id));
        expect(planned!.chunk.some((m) => m.id === eleven[10].id)).toBe(false);
        expect(planned!.previousFragment).toBeUndefined();
    });

    it('links previousFragment to the on-branch L0 ending at startIdx', () => {
        const msgs = mockMessages(21);
        const first = mockSummary({
            id: 'l0-first',
            level: 0,
            messageRange: [0, 10],
            anchorMessageId: msgs[9].id,
        });
        const planned = planNextFragment(msgs, [first], 10);
        expect(planned).not.toBeNull();
        expect(planned!.startIdx).toBe(10);
        expect(planned!.chunk.map((m) => m.id)).toEqual(msgs.slice(10, 20).map((m) => m.id));
        expect(planned!.previousFragment?.id).toBe('l0-first');
    });

    it('planNextFragment resumes after a fork', () => {
        // Branch A and Branch B share messages 0..5, then fork at index 6.
        const shared = mockMessages(6);
        const branchB: Message[] = [
            ...shared,
            ...Array.from({ length: 5 }, (_, i) => ({
                id: `b-${6 + i}`,
                conversationId: 'conv-1',
                parentId: i === 0 ? shared[5].id : `b-${5 + i}`,
                role: (6 + i) % 2 === 0 ? ('user' as const) : ('assistant' as const),
                content: `Branch B ${6 + i}`,
                createdAt: new Date(Date.now() + (6 + i) * 1000),
                isActiveBranch: true,
                messageOrder: 7 + i,
                regenerationIndex: 0,
            })),
        ];

        // L0 [0, 10] was anchored on sibling branch A (a-9).
        const branchAL0 = mockSummary({
            id: 'l0-branch-a',
            level: 0,
            messageRange: [0, 10],
            anchorMessageId: 'a-9',
        });

        const planned = planNextFragment(branchB, [branchAL0], 10);
        expect(planned).not.toBeNull();
        expect(planned!.startIdx).toBe(0);
        expect(planned!.chunk).toHaveLength(10);
        expect(planned!.chunk.map((m) => m.id)).toEqual(branchB.slice(0, 10).map((m) => m.id));
        expect(planned!.previousFragment).toBeUndefined();
    });
});

describe('requestSummary', () => {
    const mockedBgCall = vi.mocked(backgroundAICall);

    beforeEach(() => {
        mockedBgCall.mockReset();
    });

    it('requestSummary returns unavailable on null / unparseable on garbage / ok with arrays', async () => {
        const controller = new AbortController();

        mockedBgCall.mockResolvedValueOnce(null);
        const unavail = await requestSummary(0, 'prompt L0', {
            backgroundModel: 'test/model',
            signal: controller.signal,
        });
        expect(unavail).toEqual({ status: 'unavailable' });
        expect(mockedBgCall).toHaveBeenCalledWith({
            systemPrompt: SUMMARIZATION_PROMPT_L0,
            userPrompt: 'prompt L0',
            temperature: 0.3,
            maxTokens: SUMMARY_MAX_TOKENS,
            timeoutMs: SUMMARY_TIMEOUT_MS,
            thinkTagStrategy: 'strict-remove-blocks',
            backgroundModel: 'test/model',
            signal: controller.signal,
        });

        mockedBgCall.mockResolvedValueOnce({
            content: '{"garbage": 123}',
            usedModel: 'test/model',
            usedProvider: 'nanogpt',
        });
        const bad = await requestSummary(1, 'prompt L1');
        expect(bad).toEqual({ status: 'unparseable' });
        expect(mockedBgCall).toHaveBeenLastCalledWith(
            expect.objectContaining({ systemPrompt: SUMMARIZATION_PROMPT_L1 })
        );

        mockedBgCall.mockResolvedValueOnce({
            content: '{"summary": "The truce collapsed at dawn.", "keyFacts": ["Truce broken"]}',
            usedModel: 'test/model',
            usedProvider: 'nanogpt',
        });
        const ok = await requestSummary(2, 'prompt L2');
        expect(ok).toEqual({
            status: 'ok',
            summary: 'The truce collapsed at dawn.',
            keyFacts: ['Truce broken'],
            openThreads: [],
        });
        expect(mockedBgCall).toHaveBeenLastCalledWith(
            expect.objectContaining({ systemPrompt: SUMMARIZATION_PROMPT_L2 })
        );
    });
});

describe('B2 prompts and openThreads', () => {
    it('buildL0Prompt includes the previous fragment block', () => {
        const msgs = mockMessages(2);
        const withoutPrev = buildL0Prompt(msgs, 'Yuki', 'Noah');
        expect(withoutPrev).not.toContain('--- Previous fragment (context only) ---');

        const withPrev = buildL0Prompt(
            msgs,
            'Yuki',
            'Noah',
            'Yuki and Noah reached the northern gate.'
        );
        expect(withPrev).toContain('--- Previous fragment (context only) ---');
        expect(withPrev).toContain('Yuki and Noah reached the northern gate.');
        expect(withPrev.indexOf('--- Previous fragment (context only) ---')).toBeLessThan(
            withPrev.indexOf('--- Messages ---')
        );
    });

    it('L0 prompt no longer asks to avoid unseen summaries', () => {
        expect(SUMMARIZATION_PROMPT_L0).not.toContain('already covered in previous summaries');
        expect(SUMMARIZATION_PROMPT_L0).not.toContain('Max 3-4 sentences');
        expect(SUMMARIZATION_PROMPT_L0).toContain('5 to 8 sentences');
        expect(SUMMARIZATION_PROMPT_L0).toContain('PREVIOUS FRAGMENT');
    });

    it('parse keeps openThreads, drops non-strings, caps 5', () => {
        const raw = JSON.stringify({
            summary: 'They swore an oath at the bridge.',
            keyFacts: ['Oath sworn'],
            openThreads: [
                'Promise to return the blade',
                42,
                null,
                '   ',
                'Debt to the merchant',
                'Injured shoulder',
                { nested: true },
                'Secret map hidden in the boot',
                'Who sent the assassin?',
                'Sixth thread must be dropped',
            ],
        });
        const parsed = parseSummarizationResponse(raw);
        expect(parsed).not.toBeNull();
        expect(parsed!.openThreads).toEqual([
            'Promise to return the blade',
            'Debt to the merchant',
            'Injured shoulder',
            'Secret map hidden in the boot',
            'Who sent the assassin?',
        ]);
    });

    it('L1 prompt labels ranges 1-based', () => {
        const l0s = [
            mockSummary({ level: 0, messageRange: [0, 10], content: 'First.' }),
            mockSummary({ level: 0, messageRange: [10, 20], content: 'Second.' }),
        ];
        const l1Prompt = buildL1Prompt(l0s);
        expect(l1Prompt).toContain('messages 1-10');
        expect(l1Prompt).toContain('messages 11-20');
        expect(l1Prompt).not.toContain('messages 0-10');

        const l1s = [
            mockSummary({ level: 1, messageRange: [0, 50], content: 'Sec 1.' }),
            mockSummary({ level: 1, messageRange: [50, 100], content: 'Sec 2.' }),
        ];
        const l2Prompt = buildL2Prompt(l1s);
        expect(l2Prompt).toContain('messages 1-50');
        expect(l2Prompt).toContain('messages 51-100');
        expect(l2Prompt).not.toContain('messages 0-50');
    });
});
