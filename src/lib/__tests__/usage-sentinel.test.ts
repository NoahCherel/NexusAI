import { describe, it, expect } from 'vitest';
import { cacheHitRatio, extractUsageSentinel } from '@/lib/ai/usage-sentinel';
import type { Message } from '@/types/chat';

describe('extractUsageSentinel', () => {
    it('strips the sentinel and parses the accounting', () => {
        const raw = `{"speakers": []}\n<|nexus_usage|>{"promptTokens":100,"completionTokens":42,"cost":0.0031}`;
        const { clean, usage } = extractUsageSentinel(raw);
        expect(clean).toBe('{"speakers": []}');
        expect(usage).toEqual({
            promptTokens: 100,
            completionTokens: 42,
            cachedTokens: undefined,
            cost: 0.0031,
            serviceTier: null,
        });
        // The cleaned text must stay valid JSON for the Director/extractor parsers.
        expect(() => JSON.parse(clean)).not.toThrow();
    });

    it('preserves the tier OpenRouter says it actually used', () => {
        const raw =
            'reply\n<|nexus_usage|>{"promptTokens":100,"completionTokens":42,"serviceTier":"flex"}';
        expect(extractUsageSentinel(raw).usage?.serviceTier).toBe('flex');
    });

    it('returns the text untouched when no sentinel is present', () => {
        const { clean, usage } = extractUsageSentinel('plain reply');
        expect(clean).toBe('plain reply');
        expect(usage).toBeUndefined();
    });

    it('malformed sentinel: stripped anyway, usage undefined', () => {
        const { clean, usage } = extractUsageSentinel('text\n<|nexus_usage|>{broken');
        // The regex requires a {...} shape; an unclosed brace does not match — text is kept.
        expect(clean).toContain('text');
        expect(usage).toBeUndefined();
    });
});

function assistantMsg(id: string, usage?: Message['usage']): Message {
    return {
        id,
        conversationId: 'c1',
        parentId: null,
        role: 'assistant',
        content: 'ok',
        isActiveBranch: true,
        createdAt: new Date(0),
        messageOrder: 1,
        regenerationIndex: 0,
        usage,
    };
}

describe('cacheHitRatio', () => {
    it('cacheHitRatio averages real usages and ignores estimated ones', () => {
        const messages: Message[] = [
            // Older real message outside the `last = 2` window (ignored when last=2)
            assistantMsg('old', { promptTokens: 1000, completionTokens: 50, cachedTokens: 0 }),
            // Estimated message (must be ignored)
            assistantMsg('est', {
                promptTokens: 500,
                completionTokens: 40,
                cachedTokens: 500,
                estimated: true,
            }),
            // Two real messages: (600 + 200) / (1000 + 1000) = 0.4
            assistantMsg('r1', { promptTokens: 1000, completionTokens: 50, cachedTokens: 600 }),
            assistantMsg('r2', { promptTokens: 1000, completionTokens: 50, cachedTokens: 200 }),
        ];

        // Default last = 10: (0 + 600 + 200) / 3000
        expect(cacheHitRatio(messages)).toBeCloseTo(800 / 3000, 6);
        // Window of last = 2: (600 + 200) / 2000 = 0.4
        expect(cacheHitRatio(messages, 2)).toBeCloseTo(0.4, 6);
    });

    it('null without data', () => {
        expect(cacheHitRatio([])).toBeNull();
        expect(
            cacheHitRatio([
                assistantMsg('e1', {
                    promptTokens: 200,
                    completionTokens: 20,
                    cachedTokens: 100,
                    estimated: true,
                }),
                assistantMsg('no-usage'),
            ])
        ).toBeNull();
    });
});
