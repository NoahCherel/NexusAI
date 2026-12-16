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

describe('POST /api/chat NanoGPT usage reporting', () => {
    beforeEach(() => {
        createMock.mockReset();
    });

    it('requests stream_options on NanoGPT and accepts a trailing usage-only chunk with choices: []', async () => {
        createMock.mockResolvedValueOnce(
            mockStream([
                { choices: [{ delta: { content: 'Bonjour.' } }] },
                {
                    choices: [],
                    usage: {
                        prompt_tokens: 400,
                        completion_tokens: 15,
                        prompt_tokens_details: { cached_tokens: 300 },
                    },
                },
            ])
        );

        const res = await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                messages: [{ role: 'user', content: 'Salut' }],
            })
        );

        expect(res.status).toBe(200);
        expect(createMock).toHaveBeenCalledTimes(1);
        expect(createMock.mock.calls[0][0]).toMatchObject({
            stream: true,
            stream_options: { include_usage: true },
        });

        const text = await res.text();
        const parsed = splitStreamedReply(text, 'nanogpt');
        expect(parsed.visible).toBe('Bonjour.');
        expect(parsed.usage).toMatchObject({
            promptTokens: 400,
            completionTokens: 15,
            cachedTokens: 300,
        });
    });

    it('retries NanoGPT once without stream_options when create rejects with HTTP 400', async () => {
        const err400 = Object.assign(new Error('stream_options not supported'), { status: 400 });
        createMock
            .mockRejectedValueOnce(err400)
            .mockResolvedValueOnce(
                mockStream([
                    { choices: [{ delta: { content: 'Fallback ' } }] },
                    { choices: [{ delta: { content: 'reply.' } }] },
                ])
            );

        const res = await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                messages: [{ role: 'user', content: 'Test' }],
            })
        );

        expect(res.status).toBe(200);
        expect(createMock).toHaveBeenCalledTimes(2);
        expect(createMock.mock.calls[0][0]).toHaveProperty('stream_options', {
            include_usage: true,
        });
        expect(createMock.mock.calls[1][0]).not.toHaveProperty('stream_options');
        expect(await res.text()).toBe('Fallback reply.');
    });

    it('sends reasoning_effort on NanoGPT when given and omits it when absent or auto', async () => {
        createMock.mockResolvedValueOnce(
            mockStream([{ choices: [{ delta: { content: 'Ok.' } }] }])
        );
        await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                reasoningEffort: 'high',
                messages: [{ role: 'user', content: 'Hi' }],
            })
        );
        expect(createMock.mock.calls[0][0]).toHaveProperty('reasoning_effort', 'high');

        createMock.mockResolvedValueOnce(
            mockStream([{ choices: [{ delta: { content: 'Ok.' } }] }])
        );
        await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                messages: [{ role: 'user', content: 'Hi' }],
            })
        );
        expect(createMock.mock.calls[1][0]).not.toHaveProperty('reasoning_effort');

        createMock.mockResolvedValueOnce(
            mockStream([{ choices: [{ delta: { content: 'Ok.' } }] }])
        );
        await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                reasoningEffort: 'auto',
                messages: [{ role: 'user', content: 'Hi' }],
            })
        );
        expect(createMock.mock.calls[2][0]).not.toHaveProperty('reasoning_effort');
    });

    it('keeps reasoning_effort on the NanoGPT retry without stream_options', async () => {
        const err400 = Object.assign(new Error('stream_options not supported'), { status: 400 });
        createMock
            .mockRejectedValueOnce(err400)
            .mockResolvedValueOnce(
                mockStream([{ choices: [{ delta: { content: 'Recovered.' } }] }])
            );

        const res = await POST(
            makeRequest({
                provider: 'nanogpt',
                model: 'deepseek/deepseek-v4',
                apiKey: 'nano-test',
                reasoningEffort: 'low',
                messages: [{ role: 'user', content: 'Test' }],
            })
        );

        expect(res.status).toBe(200);
        expect(createMock).toHaveBeenCalledTimes(2);
        expect(createMock.mock.calls[0][0]).toHaveProperty('reasoning_effort', 'low');
        expect(createMock.mock.calls[1][0]).toHaveProperty('reasoning_effort', 'low');
        expect(createMock.mock.calls[1][0]).not.toHaveProperty('stream_options');
        expect(await res.text()).toBe('Recovered.');
    });
});

describe('POST /api/chat OpenAI body', () => {
    beforeEach(() => {
        createMock.mockReset();
    });

    it('openai body uses max_completion_tokens', async () => {
        createMock.mockResolvedValueOnce(
            mockStream([{ choices: [{ delta: { content: 'Ok.' } }] }])
        );

        const res = await POST(
            makeRequest({
                provider: 'openai',
                model: 'gpt-5.2',
                apiKey: 'sk-test',
                maxTokens: 900,
                messages: [{ role: 'user', content: 'Salut' }],
            })
        );

        expect(res.status).toBe(200);
        const body = createMock.mock.calls[0][0];
        expect(body.max_completion_tokens).toBe(900);
        expect(body).not.toHaveProperty('max_tokens');
    });
});
