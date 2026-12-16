import OpenAI from 'openai';
import { NextRequest } from 'next/server';
import {
    applyClaudeCacheBreakpoints,
    buildOpenRouterChatBody,
    isClaudeModelId,
    prepareModelMessages,
    withSystemMessage,
    type OpenRouterMessageParam,
    type OpenRouterRequestBody,
} from '@/lib/ai/openrouter-request';

export const runtime = 'edge';

// Type for OpenRouter / OpenAI-compatible extended message with reasoning
type OpenRouterMessage = OpenAI.Chat.Completions.ChatCompletionMessage & {
    reasoning?: string;
    reasoning_content?: string;
    reasoning_details?: unknown;
};

export function nanogptBaseURL(billingScope?: string): string {
    return billingScope === 'paygo'
        ? 'https://nano-gpt.com/api/v1'
        : 'https://nano-gpt.com/api/subscription/v1';
}

export async function POST(req: NextRequest) {
    try {
        // The client body uses the same field names as `OpenRouterChatParams`, so the
        // OpenRouter branch forwards it whole; the other providers pick what they need.
        const params = await req.json();
        const {
            messages,
            provider,
            model,
            temperature,
            maxTokens,
            topP,
            frequencyPenalty,
            presencePenalty,
            stoppingStrings,
            apiKey,
            systemPrompt,
            userPersona,
            // NanoGPT calls selected from the subscription model list must use the
            // subscription-only endpoint. `paygo` is reserved for a future explicit UI.
            billingScope,
            // Number of leading messages forming the cache-stable prefix (system + history).
            // Used to place explicit cache_control breakpoints for Claude models.
            cachePrefixLength,
            reasoningEffort,
        } = params;

        if (!apiKey) {
            return new Response(JSON.stringify({ error: 'API key is required' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const origin = req.headers.get('origin') || 'http://localhost:3000';

        // Build system message (only if provided explicit systemPrompt or userPersona)
        const fullMessages = withSystemMessage(
            messages as OpenRouterMessageParam[],
            systemPrompt,
            userPersona
        );

        // Determine effective model ID
        let effectiveModelId = model;
        if (provider === 'openai') {
            if (model.includes('/')) {
                effectiveModelId = model.split('/').pop() || model;
            }
        }

        // Configure client based on provider
        let client: OpenAI;
        let requestBody: OpenRouterRequestBody;

        if (provider === 'openrouter') {
            client = new OpenAI({
                baseURL: 'https://openrouter.ai/api/v1',
                apiKey,
                defaultHeaders: {
                    'HTTP-Referer': origin,
                    'X-Title': 'NexusAI',
                },
            });

            // One builder for the live stream and the Batch API (see /api/batch).
            requestBody = buildOpenRouterChatBody({
                ...params,
                messages: fullMessages,
                model: effectiveModelId,
                mode: 'stream',
            });
        } else if (provider === 'openai') {
            client = new OpenAI({ apiKey });
            requestBody = {
                model: effectiveModelId,
                messages: fullMessages,
                temperature: temperature ?? 0.8,
                // Current OpenAI models reject `max_tokens` on Chat Completions.
                max_completion_tokens: maxTokens ?? 4096,
                top_p: topP,
                frequency_penalty: frequencyPenalty,
                presence_penalty: presencePenalty,
                stop: stoppingStrings,
                stream_options: { include_usage: true },
            };
        } else if (provider === 'nanogpt') {
            // NanoGPT is OpenAI-compatible. Model IDs are namespaced (e.g. "openai/gpt-5.2") and
            // MUST be passed through intact — the truncation above only runs for
            // openai, so `effectiveModelId` is already the untouched id here.
            client = new OpenAI({
                baseURL: nanogptBaseURL(billingScope),
                apiKey,
            });
            // A Claude model on NanoGPT still benefits from explicit cache breakpoints.
            if (isClaudeModelId(String(effectiveModelId))) {
                applyClaudeCacheBreakpoints(fullMessages, cachePrefixLength);
            }
            // Request provider usage on NanoGPT; if an endpoint rejects stream_options with
            // HTTP 400, we retry once below without it so the reply still streams normally.
            requestBody = {
                model: effectiveModelId,
                messages: prepareModelMessages(fullMessages, effectiveModelId, cachePrefixLength),
                temperature: temperature ?? 0.8,
                max_tokens: maxTokens ?? 4096,
                top_p: topP,
                frequency_penalty: frequencyPenalty,
                presence_penalty: presencePenalty,
                stop: stoppingStrings,
                stream_options: { include_usage: true },
                ...(reasoningEffort && reasoningEffort !== 'auto'
                    ? { reasoning_effort: reasoningEffort }
                    : {}),
            };
        } else {
            throw new Error('Invalid provider');
        }

        // Create streaming response using OpenAI SDK
        // The stream: true option returns an AsyncIterable
        let stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>;
        try {
            stream = await client.chat.completions.create({
                ...requestBody,
                stream: true,
            } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);
        } catch (err) {
            const status = (err as { status?: number })?.status;
            if (provider === 'nanogpt' && status === 400 && requestBody.stream_options) {
                const { stream_options: _dropped, ...withoutStreamOptions } = requestBody;
                void _dropped;
                stream = await client.chat.completions.create({
                    ...withoutStreamOptions,
                    stream: true,
                } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);
            } else {
                throw err;
            }
        }

        // Create a ReadableStream for SSE
        const encoder = new TextEncoder();
        const readableStream = new ReadableStream({
            async start(controller) {
                // The usage chunk arrives AFTER the finish_reason chunk — never break early.
                interface StreamUsage {
                    prompt_tokens?: number;
                    completion_tokens?: number;
                    prompt_tokens_details?: { cached_tokens?: number };
                    cost?: number;
                }
                let usageData: StreamUsage | null = null;
                let serviceTier: string | null = null;
                let inThink = false;
                const emitReasoning = (text: string) => {
                    if (!inThink) {
                        controller.enqueue(encoder.encode('<think>'));
                        inThink = true;
                    }
                    controller.enqueue(encoder.encode(text));
                };
                const closeThink = () => {
                    if (inThink) {
                        controller.enqueue(encoder.encode('</think>'));
                        inThink = false;
                    }
                };
                try {
                    for await (const chunk of stream) {
                        const chunkUsage = (chunk as { usage?: StreamUsage }).usage;
                        if (chunkUsage) usageData = chunkUsage;
                        const tier = (chunk as { service_tier?: string | null }).service_tier;
                        if (typeof tier === 'string') serviceTier = tier;

                        const delta = chunk.choices?.[0]?.delta;

                        // Handle reasoning tokens from OpenRouter and OpenAI-compatible providers
                        // (e.g. NanoGPT / DeepSeek / GLM `reasoning_content`).
                        // `reasoning` and `reasoning_details` can both be present in the same
                        // delta (Gemini does this) — emit only one to avoid duplicating thinking.
                        const extendedDelta = delta as OpenRouterMessage;
                        const reasoningChunk =
                            extendedDelta?.reasoning || extendedDelta?.reasoning_content;
                        if (reasoningChunk) {
                            emitReasoning(reasoningChunk);
                        } else if (extendedDelta?.reasoning_details) {
                            // Handle reasoning_details array format
                            const details = extendedDelta.reasoning_details;
                            if (Array.isArray(details)) {
                                for (const detail of details) {
                                    if (detail.type === 'reasoning.text' && detail.text) {
                                        emitReasoning(detail.text);
                                    }
                                }
                            }
                        }

                        if (delta?.content) {
                            closeThink();
                            controller.enqueue(encoder.encode(delta.content));
                        }
                    }
                    closeThink();
                    // Trailing usage sentinel, parsed (and stripped) by the client.
                    if (usageData) {
                        controller.enqueue(
                            encoder.encode(
                                `\n<|nexus_usage|>${JSON.stringify({
                                    promptTokens: usageData.prompt_tokens,
                                    completionTokens: usageData.completion_tokens,
                                    cachedTokens: usageData.prompt_tokens_details?.cached_tokens,
                                    cost: usageData.cost,
                                    serviceTier,
                                })}`
                            )
                        );
                    }
                    controller.close();
                } catch (error) {
                    console.error('Stream error:', error);
                    controller.error(error);
                }
            },
        });

        return new Response(readableStream, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive',
            },
        });
    } catch (error) {
        console.error('Chat API error:', error);
        const upstream = error as {
            status?: number;
            message?: string;
            headers?: Headers | { get?: (name: string) => string | null };
            // OpenRouter: "Provider returned error" + the provider's real reason in metadata.raw.
            error?: { metadata?: { raw?: unknown } };
        };
        const providerRaw = upstream.error?.metadata?.raw;
        const upstreamStatus =
            typeof upstream.status === 'number' && upstream.status >= 400
                ? upstream.status
                : undefined;
        const retryAfterRaw = upstream.headers?.get?.('retry-after');
        const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : undefined;
        return new Response(
            JSON.stringify({
                error:
                    (error instanceof Error ? error.message : 'Internal server error') +
                    (providerRaw
                        ? ` — ${typeof providerRaw === 'string' ? providerRaw : JSON.stringify(providerRaw)}`.slice(
                              0,
                              600
                          )
                        : ''),
                upstreamStatus,
                retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined,
            }),
            {
                status: upstreamStatus ?? 500,
                headers: { 'Content-Type': 'application/json' },
            }
        );
    }
}
