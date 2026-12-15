'use client';

/**
 * Background memory pipeline for the chat page:
 * - owns the Chronicle's auto-summary effect (L0 Fragment → L1 Section → L2 Arc), and
 * - exposes `runPostBeat` (arc capture, momentum, relations) so the generation flow has a
 *   single post-response entry point.
 *
 * Everything here runs on the unified background layer (backgroundAICall resolves its own
 * keys — NanoGPT quota or free OpenRouter rotation).
 */

import { getConversationPersona } from '@/hooks/useConversationPersona';
import { useEffect, useRef } from 'react';
import type { CharacterCard } from '@/types/character';
import type { Message } from '@/types/chat';
import type { MemorySummary } from '@/types/rag';
import { useSettingsStore } from '@/stores/settings-store';
import { useChatStore } from '@/stores/chat-store';
import { backgroundAICall } from '@/lib/ai/background-ai';
import { getAdaptiveChunkSize } from '@/lib/ai/message-quality';

/**
 * Fragments produced in a single run while the Chronicle is behind the eviction boundary.
 * Bounded so a very stale conversation doesn't fire dozens of background calls at once —
 * `backgroundAICall` already rate-limits to one call every 2s, and the next sent message
 * resumes the catch-up.
 */
const CATCHUP_L0_PER_RUN = 3;
import {
    shouldCreateL1Summary,
    shouldCreateL2Summary,
    getL0SummariesForL1,
    getL1SummariesForL2,
    isSummaryOnBranch,
    planNextFragment,
    parseSummarizationResponse,
    buildL0Prompt,
    buildL1Prompt,
    buildL2Prompt,
    createSummary,
    summaryAnchor,
    DEFAULT_CHUNK_SIZE,
    SUMMARY_MAX_TOKENS,
    SUMMARY_TIMEOUT_MS,
    SUMMARIZATION_PROMPT_L0,
    SUMMARIZATION_PROMPT_L1,
    SUMMARIZATION_PROMPT_L2,
} from '@/lib/ai/hierarchical-summarizer';
import { getSummariesByConversation } from '@/lib/db';
import { runPostBeatAnalyses, type PostBeatParams } from '@/lib/ai/post-beat';

export type { PostBeatParams };

interface UseBackgroundPipelineParams {
    character: CharacterCard | null | undefined;
    activeConversationId: string | null;
    /** Active-branch messages (drives the summary thresholds). */
    messages: Message[];
    /** Gate: no background work without a usable foreground key (historical behaviour). */
    currentApiKey: string | null;
}

export function useBackgroundPipeline({
    character,
    activeConversationId,
    messages,
    currentApiKey,
}: UseBackgroundPipelineParams): { runPostBeat: (params: PostBeatParams) => void } {
    // Track the last settled message (`messages.at(-2)`) already evaluated so streaming chunks
    // don't re-trigger DB reads and switching to a shorter branch still runs summarization.
    const lastSettledTipId = useRef<string | undefined>(undefined);

    // Per-conversation: reset when switching chats so another conversation's tip never blocks.
    useEffect(() => {
        lastSettledTipId.current = undefined;
    }, [activeConversationId]);
    const isSummarizingRef = useRef(false); // Concurrency guard for summarization

    // Hierarchical Auto-Summary & Fact Extraction Logic
    useEffect(() => {
        const { enableHierarchicalSummaries, backgroundModel } = useSettingsStore.getState();
        const runHierarchicalSummary = async () => {
            if (!enableHierarchicalSummaries) return;
            if (!character || !activeConversationId || messages.length === 0 || !currentApiKey)
                return;

            // Concurrency guard: prevent overlapping summary runs
            if (isSummarizingRef.current) return;

            // Skip while the settled tip (the message just before the potentially streaming
            // last message) has not changed.
            const settledTipId = messages.at(-2)?.id;
            if (!settledTipId || settledTipId === lastSettledTipId.current) return;

            isSummarizingRef.current = true;
            try {
                const activePersona = getConversationPersona(activeConversationId).persona;
                const branchIds = new Set(messages.map((m) => m.id));
                const filterBranch = (list: MemorySummary[]) =>
                    list.filter((s) => isSummaryOnBranch(s, branchIds));
                const existingSummaries = filterBranch(
                    await getSummariesByConversation(activeConversationId)
                );
                // The persona stamped on the messages wins (persona-at-send-time); the
                // active persona is only the legacy fallback for unstamped messages.
                const lastUserSpeaker = [...messages]
                    .reverse()
                    .find((m) => m.role === 'user' && m.speaker?.name)?.speaker?.name;
                const userName = lastUserSpeaker || activePersona?.name || 'You';

                // Adaptive chunk size based on settled message quality/density
                const recentMsgs = messages.slice(0, -1).slice(-15);
                const adaptiveChunkSize = getAdaptiveChunkSize(
                    recentMsgs.map((m) => ({ role: m.role, content: m.content })),
                    DEFAULT_CHUNK_SIZE
                );

                // How far the Chronicle is BEHIND the eviction boundary. Messages past it have
                // left the verbatim window without ever being summarized — with facts and
                // vector chunks gone, nothing else remembers them. Normally this is 0 (the
                // pipeline runs far ahead of eviction), but it is reachable: memory switched
                // off for a while, no API key when those messages arrived, repeated background
                // failures, or a long imported conversation. Catching up one Fragment per sent
                // message would take 200 messages to recover 200; do several per run instead.
                const conv = useChatStore
                    .getState()
                    .conversations.find((c) => c.id === activeConversationId);
                const evictedCount = conv?.historyCutMessageId
                    ? Math.max(
                          0,
                          messages.findIndex((m) => m.id === conv.historyCutMessageId)
                      )
                    : 0;
                const coveredCount = existingSummaries
                    .filter((s) => s.level === 0)
                    .reduce((max, s) => Math.max(max, s.messageRange[1]), 0);
                const isBehind = evictedCount > coveredCount;
                const l0Budget = isBehind ? CATCHUP_L0_PER_RUN : 1;
                if (isBehind) {
                    console.warn(
                        `[Chronicle] Behind by ${evictedCount - coveredCount} evicted messages — catching up (up to ${l0Budget} fragments this run)`
                    );
                }

                // L0 fragments (adaptive frequency). Re-read after each one: the next chunk
                // starts where the summary just written ends.
                for (let produced = 0; produced < l0Budget; produced++) {
                    const current =
                        produced === 0
                            ? existingSummaries
                            : filterBranch(await getSummariesByConversation(activeConversationId));
                    const planned = planNextFragment(messages, current, adaptiveChunkSize);
                    if (!planned) break;

                    const { chunk, startIdx } = planned;
                    const endIdx = startIdx + chunk.length;

                    console.log(
                        `[RAG] Creating L0 summary for messages ${startIdx}-${endIdx} (adaptive chunk=${adaptiveChunkSize})`
                    );

                    const result = await backgroundAICall({
                        systemPrompt: SUMMARIZATION_PROMPT_L0,
                        userPrompt: buildL0Prompt(chunk, character.name, userName),
                        temperature: 0.3,
                        maxTokens: SUMMARY_MAX_TOKENS,
                        timeoutMs: SUMMARY_TIMEOUT_MS,
                        thinkTagStrategy: 'strict-remove-blocks',
                        backgroundModel,
                    });
                    if (!result) break; // model unavailable — stop rather than hammer it

                    const parsed = parseSummarizationResponse(result.content);
                    if (!parsed) continue;

                    const summary = await createSummary(
                        activeConversationId,
                        0,
                        parsed.summary,
                        parsed.keyFacts,
                        [startIdx, endIdx],
                        [],
                        summaryAnchor(messages, [startIdx, endIdx])
                    );
                    console.log('[RAG] L0 summary created:', summary.id);
                }

                // Check L1 (section summary from L0s on the active branch)
                const updatedSummaries = filterBranch(
                    await getSummariesByConversation(activeConversationId)
                );
                if (shouldCreateL1Summary(updatedSummaries)) {
                    const l0s = getL0SummariesForL1(updatedSummaries);
                    if (l0s) {
                        console.log('[RAG] Creating L1 summary from', l0s.length, 'L0 summaries');
                        const prompt = buildL1Prompt(l0s);

                        const result = await backgroundAICall({
                            systemPrompt: SUMMARIZATION_PROMPT_L1,
                            userPrompt: prompt,
                            temperature: 0.3,
                            maxTokens: SUMMARY_MAX_TOKENS,
                            timeoutMs: SUMMARY_TIMEOUT_MS,
                            thinkTagStrategy: 'strict-remove-blocks',
                            backgroundModel,
                        });

                        if (result) {
                            const parsed = parseSummarizationResponse(result.content);
                            if (parsed) {
                                const range: [number, number] = [
                                    Math.min(...l0s.map((s) => s.messageRange[0])),
                                    Math.max(...l0s.map((s) => s.messageRange[1])),
                                ];
                                const lastChild = [...l0s]
                                    .sort((a, b) => a.messageRange[1] - b.messageRange[1])
                                    .at(-1);
                                await createSummary(
                                    activeConversationId,
                                    1,
                                    parsed.summary,
                                    parsed.keyFacts,
                                    range,
                                    l0s.map((s) => s.id),
                                    lastChild?.anchorMessageId
                                );
                                console.log('[RAG] L1 summary created');
                            }
                        }
                    }
                } else {
                    console.log('[RAG] L1 not needed yet');
                }

                // Check L2 (arc summary from L1s on the active branch)
                const finalSummaries = filterBranch(
                    await getSummariesByConversation(activeConversationId)
                );
                if (shouldCreateL2Summary(finalSummaries)) {
                    const l1s = getL1SummariesForL2(finalSummaries);
                    if (l1s) {
                        console.log(
                            '[RAG] Creating L2 arc summary from',
                            l1s.length,
                            'L1 summaries'
                        );
                        const prompt = buildL2Prompt(l1s);

                        const result = await backgroundAICall({
                            systemPrompt: SUMMARIZATION_PROMPT_L2,
                            userPrompt: prompt,
                            temperature: 0.3,
                            maxTokens: SUMMARY_MAX_TOKENS,
                            timeoutMs: SUMMARY_TIMEOUT_MS,
                            thinkTagStrategy: 'strict-remove-blocks',
                            backgroundModel,
                        });

                        if (result) {
                            const parsed = parseSummarizationResponse(result.content);
                            if (parsed) {
                                const range: [number, number] = [
                                    Math.min(...l1s.map((s) => s.messageRange[0])),
                                    Math.max(...l1s.map((s) => s.messageRange[1])),
                                ];
                                const lastChild = [...l1s]
                                    .sort((a, b) => a.messageRange[1] - b.messageRange[1])
                                    .at(-1);
                                await createSummary(
                                    activeConversationId,
                                    2,
                                    parsed.summary,
                                    parsed.keyFacts,
                                    range,
                                    l1s.map((s) => s.id),
                                    lastChild?.anchorMessageId
                                );
                                console.log('[RAG] L2 arc summary created');
                            }
                        }
                    }
                }
            } catch (error) {
                console.error('[RAG] Hierarchical summary error:', error);
            } finally {
                // ALWAYS record the evaluated settled tip — the effect re-fires on every
                // stream chunk (messages identity changes), and without this the "no
                // summary due" path re-ran its IndexedDB reads dozens of times per reply.
                lastSettledTipId.current = settledTipId;
                isSummarizingRef.current = false;
            }
        };

        runHierarchicalSummary();
    }, [messages, character, activeConversationId, currentApiKey]);

    return { runPostBeat: runPostBeatAnalyses };
}
