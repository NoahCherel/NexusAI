import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    postChat,
    postProcessReply,
    readChatStream,
    stitchContinuation,
} from '@/lib/ai/chat-transport';

/** A Response whose body yields the given byte chunks. */
function streamOf(chunks: Uint8Array[]): Response {
    let i = 0;
    return {
        body: {
            getReader: () => ({
                read: async () =>
                    i < chunks.length
                        ? { done: false, value: chunks[i++] }
                        : { done: true, value: undefined },
            }),
        },
    } as unknown as Response;
}

describe('readChatStream', () => {
    it('joins chunks and decodes a character split across two chunks', async () => {
        const bytes = new TextEncoder().encode('Une épée.');
        const cut = 5; // inside the two bytes of « é »
        const raw = await readChatStream(streamOf([bytes.slice(0, cut), bytes.slice(cut)]));
        expect(raw).toBe('Une épée.');
    });

    it('always reports the whole text once at the end, even when throttled', async () => {
        const enc = new TextEncoder();
        const seen: string[] = [];
        const raw = await readChatStream(
            streamOf([enc.encode('a'), enc.encode('b'), enc.encode('c')]),
            (text) => seen.push(text),
            Infinity
        );
        expect(raw).toBe('abc');
        expect(seen).toEqual(['abc']);
    });
});

describe('postChat', () => {
    afterEach(() => vi.unstubAllGlobals());

    it("throws the route's own error message", async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                ok: false,
                status: 401,
                statusText: 'Unauthorized',
                json: async () => ({ error: 'Clé API invalide' }),
            }))
        );
        await expect(postChat({}, new AbortController().signal)).rejects.toThrow(
            'Clé API invalide'
        );
    });
});

describe('stitchContinuation', () => {
    it('drops a re-emitted ending', () => {
        const initial = 'Elle leva son épée vers le ciel';
        expect(stitchContinuation(initial, 'son épée vers le ciel, puis frappa.')).toBe(
            'Elle leva son épée vers le ciel, puis frappa.'
        );
    });

    it('adds a space between two words, never before punctuation', () => {
        expect(stitchContinuation('Il attendit', 'longtemps.')).toBe('Il attendit longtemps.');
        expect(stitchContinuation('Il attendit', '…')).toBe('Il attendit…');
    });
});

describe('postProcessReply', () => {
    it('strips the speaker prefix and the scratchpad', () => {
        const out = postProcessReply('Sasuke: Tch.\n<scratchpad>note</scratchpad>', {
            provider: 'openrouter',
            conversationId: null,
            speakerName: 'Sasuke',
        });
        expect(out.content).toBe('Tch.');
    });
});
