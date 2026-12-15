import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const createMock = vi.fn();

vi.mock('openai', () => {
    class MockOpenAI {
        chat = {
            completions: {
                create: createMock,
            },
        };
    }
    return { default: MockOpenAI };
});

import { POST } from '@/app/api/chat/route';
import { splitStreamedReply } from '@/lib/ai/cot-middleware';

async function* mockStream(chunks: unknown[]) {
    for (const chunk of chunks) {
        yield chunk;
    }
}

function makeRequest(body: Record<string, unknown>): NextRequest {
    return {
        json: async () => body,
        headers: new Headers({ origin: 'http://localhost:3000' }),
    } as unknown as NextRequest;
}

describe('POST /api/chat reasoning stream', () => {
    beforeEach(() => {
        createMock.mockReset();
    });

    it('reasoning stream yields exactly one <think> block', async () => {
        createMock.mockResolvedValueOnce(
            mockStream([
                { choices: [{ delta: { reasoning: 'First thought, ' } }] },
                { choices: [{ delta: { reasoning_content: 'second thought, ' } }] },
                {
                    choices: [
                        {
                            delta: {
                                reasoning_details: [
                                    { type: 'reasoning.text', text: 'third thought.' },
                                ],
                            },
                        },
                    ],
                },
                { choices: [{ delta: { content: 'Hello ' } }] },
                { choices: [{ delta: { content: 'world!' } }] },
                {
                    choices: [],
                    usage: { prompt_tokens: 12, completion_tokens: 5 },
                },
            ])
        );

        const res = await POST(
            makeRequest({
                provider: 'openrouter',
                model: 'deepseek/deepseek-r1',
                apiKey: 'sk-test',
                messages: [{ role: 'user', content: 'Hi' }],
            })
        );

        expect(res.status).toBe(200);
        const text = await res.text();

        expect(text.match(/<think>/g)).toHaveLength(1);
        expect(text.match(/<\/think>/g)).toHaveLength(1);
        expect(text).toContain(
            '<think>First thought, second thought, third thought.</think>Hello world!'
        );

        const parsed = splitStreamedReply(text, 'openrouter');
        expect(parsed.thought).toBe('First thought, second thought, third thought.');
        expect(parsed.visible).toBe('Hello world!');
        expect(parsed.usage?.promptTokens).toBe(12);
    });

    it('closes <think> at stream end before the usage sentinel when no content follows', async () => {
        createMock.mockResolvedValueOnce(
            mockStream([
                { choices: [{ delta: { reasoning: 'Only thinking ' } }] },
                { choices: [{ delta: { reasoning: 'until token cap' } }] },
                {
                    choices: [],
                    usage: { prompt_tokens: 20, completion_tokens: 10 },
                },
            ])
        );

        const res = await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-r1',
                apiKey: 'nano-test',
                messages: [{ role: 'user', content: 'Think' }],
            })
        );

        const text = await res.text();
        expect(text.match(/<think>/g)).toHaveLength(1);
        expect(text.match(/<\/think>/g)).toHaveLength(1);
        expect(text).toContain('<think>Only thinking until token cap</think>\n<|nexus_usage|>');
    });
});
