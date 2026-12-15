'use client';
import { useConversationPersona } from '@/hooks/useConversationPersona';

/**
 * Chat generation hook — owns the full foreground generation flow of the chat page:
 * payload assembly (lorebook + canon + RAG via the shared builders), streaming, abort,
 * scratchpad capture, and the post-beat pipeline hand-off. Exposes the user actions:
 * send / stop / regenerate / continueMessage / impersonate / retry.
 *
 * Pure extraction of the historical page.tsx logic — behaviour must stay identical.
 */

import { useEffect, useRef, useState } from 'react';
import type { CharacterCard } from '@/types/character';
import type { Message as CAMessage } from '@/types/chat';
import type { Message } from '@/types';
import { useSettingsStore, useChatStore, useLorebookStore } from '@/stores';
import { notifyError, useNotificationStore } from '@/components/ui/api-notification';
import { decryptApiKey } from '@/lib/crypto';
import { normalizeCoT, splitStreamedReply } from '@/lib/ai/cot-middleware';
import { buildConversationPayload } from '@/lib/ai/payload-builder';
import { resolveActiveLorebookEntries } from '@/lib/ai/rag-service';
import {
    applyWorldUpserts,
    consolidateJournal,
    mergeConsolidatedJournal,
    extractStoryDevelopments,
    JOURNAL_CONSOLIDATE_THRESHOLD,
} from '@/lib/lorebook-extractor';
import { directorDecide, applySceneChange } from '@/lib/ai/scene-orchestrator';
import { freshPlan, planToEnsemble, resolveUnifiedDecision } from '@/lib/ai/gm-plan';
import { NANOGPT_USAGE_REFRESH_EVENT } from '@/lib/ai/nanogpt-usage';
import { countTokens } from '@/lib/tokenizer';
import { extractUsageSentinel } from '@/lib/ai/usage-sentinel';
import {
    BatchUnsupportedError,
    submitBatchReply,
    waitForBatchReply,
    type BatchWaitStep,
} from '@/lib/ai/batch-client';
import { isBatchModel, stripBatchSuffix } from '@/lib/ai/openrouter-batch';
import type { PostBeatParams } from '@/lib/ai/post-beat';
import { resolveBackgroundRoute } from '@/lib/ai/background-ai';
import {
    buildAgentPayload,
    buildRetrievalStack,
    buildSamplerParams,
    withSpeakerPrefixes,
    type RetrievalStack,
} from '@/lib/ai/conversation-context';

/** Decrypted key of the ACTIVE provider (null while loading or when none is stored). */
export function useActiveApiKey(): string | null {
    const { apiKeys, activeProvider } = useSettingsStore();
    const [currentApiKey, setCurrentApiKey] = useState<string | null>(null);

    // Get decrypted API key on mount/change
    useEffect(() => {
        const loadApiKey = async () => {
            const keyConfig = apiKeys.find((k) => k.provider === activeProvider);
            if (keyConfig) {
                try {
                    const decrypted = await decryptApiKey(keyConfig.encryptedKey);
                    setCurrentApiKey(decrypted);
                } catch {
                    setCurrentApiKey(null);
                }
            } else {
                setCurrentApiKey(null);
            }
        };
        loadApiKey();
    }, [apiKeys, activeProvider]);

    return currentApiKey;
}

interface UseChatGenerationParams {
    character: CharacterCard | null;
    activeConversationId: string | null;
    /** Active-branch messages. */
    messages: CAMessage[];
    /** Decrypted key of the active provider (from useActiveApiKey). */
    currentApiKey: string | null;
    /** Post-response background pipeline (from useBackgroundPipeline). */
    runPostBeat: (params: PostBeatParams) => void;
}

/**
 * Message ids whose OpenRouter batch is being polled right now (live call or resumed after
 * a reload). Module-level so a conversation switch can never start a second poll for the
 * same batch.
 */
const awaitedBatches = new Set<string>();

export function useChatGeneration({
    character,
    activeConversationId,
    messages,
    currentApiKey,
    runPostBeat,
}: UseChatGenerationParams) {
    const [isLoading, setIsLoading] = useState(false);
    const abortControllerRef = useRef<AbortController | null>(null);
    /** Impersonation waiting on an OpenRouter batch (the draft has no bubble to show it). */
    const [batchWait, setBatchWait] = useState<{
        step: BatchWaitStep;
        submittedAt: number;
    } | null>(null);
    // Scene Mode: cancels the remaining character turns of a running beat (Stop button or
    // a new user message).
    const stopRequestedRef = useRef(false);
    const [isSceneRunning, setIsSceneRunning] = useState(false);
    // Scene Mode ('turns' and 'unified'): the full retrieval stack (canon, lorebook,
    // Chronicle) barely changes between the Director and the writers of ONE beat — compute
    // it once and reuse it for the rest of the beat (keyed by beat id).
    const sceneRetrievalCacheRef = useRef<({ key: string } & RetrievalStack) | null>(null);

    const { id: activePersonaId } = useConversationPersona();
    const {
        activeProvider,
        activeModel,
        temperature,
        personas,
        enableReasoning,
        useFlexTier,
        getActivePreset,
        getActiveEngine,
    } = useSettingsStore();
    const { conversations, addMessage, updateMessage, deleteMessage, getActiveBranchBanList } =
        useChatStore();
    const { activeLorebook } = useLorebookStore();

    type BatchInfo = NonNullable<CAMessage['batch']>;

    /**
     * Merge a patch into a message's `batch` field. No-op when the message has no batch yet
     * (unless the patch brings the id). `persist: false` for step ticks, which are transient.
     */
    const patchMessageBatch = (
        messageId: string,
        patch: Partial<BatchInfo>,
        persist = true
    ): void => {
        const current = useChatStore.getState().messages.find((m) => m.id === messageId)?.batch;
        if (!current && !patch.id) return;
        updateMessage(messageId, { batch: { ...current, ...patch } as BatchInfo }, { persist });
    };

    /**
     * OpenRouter Batch mode, shared by the visible reply and the impersonation draft:
     * submit, then wait. Resolves `null` when the model cannot batch (rejected at submit or
     * failed at validation — nothing billed): the caller runs the same request live.
     * Aborts and terminal failures propagate.
     */
    const runBatchedGeneration = async (params: {
        body: Record<string, unknown>;
        customId: string;
        signal: AbortSignal;
        onSubmitted: (batchId: string, submittedAt: number) => void;
        onStep: (step: BatchWaitStep) => void;
        /** Suffix of the fallback toast, e.g. « réponse générée en direct ». */
        fallbackNotice: string;
    }): Promise<Awaited<ReturnType<typeof waitForBatchReply>> | null> => {
        try {
            const { batchId } = await submitBatchReply(
                { ...params.body, customId: params.customId },
                params.signal
            );
            const submittedAt = Date.now();
            params.onSubmitted(batchId, submittedAt);
            return await waitForBatchReply({
                apiKey: currentApiKey!,
                batchId,
                submittedAt,
                signal: params.signal,
                onStep: params.onStep,
            });
        } catch (error) {
            if (!(error instanceof BatchUnsupportedError)) throw error;
            notifyError(
                'Batch OpenRouter indisponible pour ce modèle',
                `${error.message} — ${params.fallbackNotice}.`
            );
            return null;
        }
    };

    /**
     * Shared tail of a generated reply, live or batched: thinking extraction, the speaker's
     * own "Name: " prefix (Scene Mode histories carry them, so models imitate the pattern),
     * and the <scratchpad> working memory, which is stored on the conversation.
     */
    const postProcessReply = (
        raw: string,
        speakerName?: string,
        provider: string = activeProvider
    ): { content: string; thought: string | null } => {
        const parsed = normalizeCoT(raw, provider);
        let content = parsed.content;
        if (speakerName) {
            const escaped = speakerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            content = content.replace(new RegExp(`^\\s*${escaped}\\s*:\\s*`), '');
        }
        const scratchpadMatch = content.match(/<scratchpad>([\s\S]*?)<\/scratchpad>/i);
        if (scratchpadMatch) {
            if (activeConversationId) {
                useChatStore
                    .getState()
                    .updateScratchpad(activeConversationId, scratchpadMatch[1].trim());
            }
            content = content.replace(/<scratchpad>[\s\S]*?<\/scratchpad>/i, '').trim();
        }
        return { content, thought: parsed.thought };
    };

    /**
     * OpenRouter Batch mode, after a reload: finish a reply whose batch was still pending.
     * The generation options are gone (supersededMessageId, beatPrefix, prefill), so this is
     * the plain version of the live tail — attribution falls back to the message's speaker.
     */
    const resumeBatchReply = async (
        msg: CAMessage,
        batch: NonNullable<CAMessage['batch']>
    ): Promise<void> => {
        if (!currentApiKey || !character) return;
        const conversationId = msg.conversationId;
        try {
            const result = await waitForBatchReply({
                apiKey: currentApiKey,
                batchId: batch.id,
                submittedAt: batch.submittedAt,
                onStep: (step) => patchMessageBatch(msg.id, { step }, false),
            });
            const finalResult = postProcessReply(
                result.content,
                msg.speaker?.kind === 'character' ? msg.speaker.name : undefined,
                'openrouter'
            );
            if (result.usage.cost && result.usage.cost > 0) {
                useSettingsStore.getState().addWeeklySpend(result.usage.cost);
            }
            updateMessage(msg.id, {
                content: finalResult.content,
                thought: finalResult.thought || result.reasoning || undefined,
                usage: result.usage,
                error: undefined,
                batch: { ...batch, status: 'completed', step: undefined },
            });
            const history = useChatStore
                .getState()
                .getActiveBranchMessages(conversationId)
                .filter((m) => m.messageOrder < msg.messageOrder);
            runPostBeat({
                character,
                conversationId,
                finalContent: finalResult.content,
                targetId: msg.id,
                history,
                isImpersonation: false,
                skipBeatAnalyses: false,
                speakerNames: [
                    msg.speaker?.kind === 'character' ? msg.speaker.name : character.name,
                ],
            });
        } catch (error) {
            console.error('[Batch] resume failed', error);
            updateMessage(msg.id, {
                batch: { ...batch, status: 'failed', step: undefined },
                error: error instanceof Error ? error.message : 'Reprise du batch impossible.',
            });
        }
    };

    // OpenRouter Batch mode: a reload must not pay for a new batch. Resume polling the
    // pending ones of the open conversation; a live call registers its id first, so the two
    // paths never poll the same batch twice.
    useEffect(() => {
        if (!activeConversationId || !currentApiKey || !character) return;
        for (const msg of messages) {
            if (msg.role !== 'assistant' || msg.batch?.status !== 'pending') continue;
            if (awaitedBatches.has(msg.id)) continue;
            const batch = msg.batch;
            if (batch.continuation) {
                // The pre-continue text is not stored, so the suffix cannot be stitched back
                // safely. Keep the message as it was; no Retry banner (it would delete it).
                updateMessage(msg.id, { batch: { ...batch, status: 'failed', step: undefined } });
                notifyError(
                    'Suite en batch perdue au rechargement',
                    'Relancez « Continuer » sur ce message.'
                );
                continue;
            }
            awaitedBatches.add(msg.id);
            resumeBatchReply(msg, batch).finally(() => awaitedBatches.delete(msg.id));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeConversationId, currentApiKey, character, messages]);

    const triggerAiReponse = async (
        history: CAMessage[],
        options: {
            isImpersonation?: boolean;
            prefill?: string;
            /**
             * Not a fresh beat: a non-final Troupe turn, or a regenerate/continue/retry.
             * Suppresses fact extraction AND the relationship analyst.
             */
            skipBeatAnalyses?: boolean;
            /**
             * Troupe: the earlier speakers' lines of the beat in progress (name-prefixed), so
             * the final turn can hand the analyst the whole beat instead of its last reply.
             */
            beatPrefix?: string;
            /** Troupe: every character who spoke in this beat, for analyst attribution. */
            beatSpeakers?: string[];
            /**
             * Regenerate / retry / reroll: the message this one replaces. Its relationship
             * deltas are rolled back before the new version is scored.
             */
            supersedesMessageId?: string;
            /**
             * Continue-in-place for providers WITHOUT assistant prefill (NanoGPT/OpenAI):
             * `history` must END with this existing assistant message; the model gets an
             * explicit continue instruction and the streamed continuation is appended to
             * the message (overlap-deduped) instead of creating a new one.
             */
            continueTargetId?: string;
            /** Scene Mode: attribute the generated message to this speaker (one turn). */
            speaker?: CAMessage['speaker'];
            /** Director stage direction for this speaker (Scene Mode). */
            sceneDirection?: string;
            /** Director dramatic goal for the beat (Scene Mode, first speaker only). */
            sceneGoal?: string;
            /** Unified scene style: one generation writes the whole directed beat. */
            sceneEnsemble?: import('@/lib/ai/payload-builder').BuildConversationPayloadParams['sceneEnsemble'];
            /**
             * Replay the history window planned by the beat's first agent build, so the
             * writer sends the same transcript bytes as the Director.
             */
            frozenWindow?: { startMessageId: string };
            /**
             * Scene Mode 'turns': beat id — the retrieval stack (canon/lorebook/RAG) is
             * computed on the first turn of the beat and REUSED for the following ones.
             */
            retrievalCacheKey?: string;
        } = {}
    ): Promise<{ id: string; content: string; usage?: CAMessage['usage'] } | undefined> => {
        if (!currentApiKey || !character) return;
        setIsLoading(true);

        // Failed generations stay in the transcript for the Retry UI, but must never be
        // sent back to the model: drop error-flagged messages with no usable content.
        history = history.filter((m) => !(m.error && !m.content.trim()));

        const requestController = new AbortController();
        abortControllerRef.current?.abort();
        abortControllerRef.current = requestController;

        const activePreset = getActivePreset();
        const activePersona = personas.find((p) => p.id === activePersonaId);
        const activeEngine = getActiveEngine();

        const currentConv = conversations.find((c) => c.id === activeConversationId);
        const combinedMemory = [...(currentConv?.notes || []), ...(character.longTermMemory || [])];
        const { enableHierarchicalSummaries, enableScratchpad } = useSettingsStore.getState();

        // Single shared retrieval stack (canon, lorebook, memoised Chronicle). On a Scene
        // Mode beat, reuse the stack computed for the Director / first turn.
        const retrievalCache =
            options.retrievalCacheKey &&
            sceneRetrievalCacheRef.current?.key === options.retrievalCacheKey
                ? sceneRetrievalCacheRef.current
                : null;
        const retrievalStack =
            retrievalCache ??
            (await buildRetrievalStack({
                character,
                conversation: currentConv,
                history,
                activeBranchMessageIds: messages.map((m) => m.id),
                personaName: activePersona?.name,
                preset: activePreset,
                lorebook: activeLorebook,
                enableHierarchicalSummaries,
                persistSticky: true,
            }));
        if (options.retrievalCacheKey && !retrievalCache) {
            sceneRetrievalCacheRef.current = {
                key: options.retrievalCacheKey,
                ...retrievalStack,
            };
        }

        const { canonOptions, activeEntries } = retrievalStack;
        const maxContextTokens = activePreset?.maxContextTokens ?? 16384;
        const maxOutputTokens = activePreset?.maxOutputTokens ?? 2048;

        const {
            messagesPayload,
            includedMessageCount,
            droppedMessageCount,
            stablePrefixLength,
            suggestedCutMessageId,
            nextDynamicReserve,
            historyWindow,
            tokenBreakdown,
        } = await buildConversationPayload({
            mode: options.isImpersonation ? 'impersonate' : 'generate',
            character,
            activeEntries,
            history,
            recentMessages: history,
            activePreset,
            activeEngine,
            learnedBanList: activeConversationId
                ? getActiveBranchBanList(activeConversationId)
                : undefined,
            userPersona: activePersona,
            longTermMemory: combinedMemory,
            storyGuidance: currentConv?.storyGuidance,
            scratchpad: currentConv?.scratchpad,
            enableScratchpad,
            canonOptions,
            assistantPrefill: options.prefill,
            activeProvider,
            maxContextTokens,
            maxOutputTokens,
            historyCutMessageId: currentConv?.historyCutMessageId,
            dynamicReserveTokens: currentConv?.dynamicReserveTokens,
            continueFromAssistant: !!options.continueTargetId,
            // A unified ensemble beat carries a speaker for attribution ('Scène'), but
            // its contract is the ENSEMBLE block — never the single-speaker/narrator ones.
            sceneSpeaker:
                options.speaker?.kind === 'character' && !options.sceneEnsemble
                    ? options.speaker.name
                    : undefined,
            sceneNarrator: options.speaker?.kind === 'narrator' && !options.sceneEnsemble,
            sceneDirection: options.sceneDirection,
            sceneGoal: options.sceneGoal,
            sceneEnsemble: options.sceneEnsemble,
            frozenWindow: options.frozenWindow,
            retrieveChronicle: retrievalStack.chronicle,
        });

        // The momentum nudge is one-shot: it has now been injected, so clear it.
        if (currentConv?.momentumNudge && activeConversationId) {
            useChatStore.getState().setMomentumNudge(activeConversationId, undefined);
        }

        // Persist the history-window state. Impersonation is excluded from BOTH fields: it
        // builds a different payload (no card system prompt, no Chronicle), so letting it
        // write the anchor or the reserve would corrupt the real conversation's window.
        if (activeConversationId && !options.isImpersonation) {
            const reserveDrift = Math.abs(
                nextDynamicReserve - (currentConv?.dynamicReserveTokens ?? 0)
            );
            // The reserve nudges a little every turn; writing it each time would mean an
            // IndexedDB write per message for a value nothing reads until it moves.
            const reserveWorthWriting =
                reserveDrift >= Math.max(64, (currentConv?.dynamicReserveTokens ?? 0) * 0.05);

            if (suggestedCutMessageId || reserveWorthWriting) {
                useChatStore.getState().setHistoryWindowState(activeConversationId, {
                    ...(suggestedCutMessageId ? { cutMessageId: suggestedCutMessageId } : {}),
                    ...(reserveWorthWriting ? { dynamicReserveTokens: nextDynamicReserve } : {}),
                });
            }
        }

        if (droppedMessageCount > 0 || historyWindow.action !== 'unchanged') {
            console.log(
                `[CTX] window=${historyWindow.action} | hist ${tokenBreakdown.history}/${tokenBreakdown.historyBudget} tk ` +
                    `(${Math.round((tokenBreakdown.history / Math.max(1, tokenBreakdown.historyBudget)) * 100)}%) ` +
                    `target ${tokenBreakdown.historyTarget} | reserve ${tokenBreakdown.dynamicReserve}→${nextDynamicReserve} | ` +
                    `sys ${tokenBreakdown.system} ph ${tokenBreakdown.postHistory} chronicle ${tokenBreakdown.rag} | ` +
                    `${includedMessageCount} in / ${droppedMessageCount} out`
            );
        }

        // 5. Prepare Target Message (Assistant or User). Continue-in-place reuses the
        // existing message (last of `history`) instead of creating a new one.
        const targetRole = options.isImpersonation ? 'user' : 'assistant';
        const continuing = !!options.continueTargetId;
        const targetId = options.continueTargetId ?? crypto.randomUUID();

        // Initialize content state
        const initialContent = continuing
            ? history[history.length - 1]?.content || ''
            : options.prefill || '';
        let fullContent = initialContent;
        let assistantThought = '';

        if (activeConversationId && !continuing) {
            addMessage({
                id: targetId,
                conversationId: activeConversationId,
                parentId: history[history.length - 1]?.id || null,
                role: targetRole,
                content: initialContent,
                isActiveBranch: true,
                createdAt: new Date(),
                messageOrder: history.length + 1,
                regenerationIndex: 0,
                speaker: options.speaker,
                // Unified beats persist their Director context so regen can replay it.
                sceneEnsemble: options.sceneEnsemble,
            });
        }

        try {
            // Sampler params: ONE definition, shared with every invisible agent, so a preset
            // change reaches the Director and the reflections too.
            const sampler = buildSamplerParams(activePreset, {
                temperature,
                enableReasoning,
                useFlexTier,
            });
            // ONE request body for both transports (live stream / OpenRouter Batch), so the
            // preset governs the reply identically whichever way it travels.
            const requestBody = {
                messages: messagesPayload,
                provider: activeProvider,
                model: activeModel,
                apiKey: currentApiKey,
                ...sampler,
                // System prompt is now in messages[0]
                systemInstruction: undefined,
                // Cache-stable prefix boundary (system + history) for Claude cache_control.
                cachePrefixLength: stablePrefixLength,
                sessionId: activeConversationId ?? undefined,
            };
            let usage: CAMessage['usage'];

            // OpenRouter Batch API, chosen by picking a `:batch` model: submit, wait, and land
            // the whole reply at once (half price, a few minutes). Foreground only — agents
            // keep the live route on their own model.
            let batchDone = false;
            if (activeProvider === 'openrouter' && isBatchModel(activeModel)) {
                const showBatch = !!activeConversationId;
                const mark = (patch: Partial<BatchInfo>, persist = true) => {
                    if (showBatch) patchMessageBatch(targetId, patch, persist);
                };
                try {
                    const result = await runBatchedGeneration({
                        body: requestBody,
                        customId: targetId,
                        signal: requestController.signal,
                        onSubmitted: (batchId, submittedAt) => {
                            // Registered BEFORE the store write so the resume effect never
                            // double-polls a batch this call is already waiting for.
                            awaitedBatches.add(targetId);
                            mark({
                                id: batchId,
                                status: 'pending',
                                submittedAt,
                                step: 'validating',
                                continuation: continuing || undefined,
                            });
                        },
                        onStep: (step) => mark({ step }, false),
                        fallbackNotice: 'réponse générée en direct au tarif standard',
                    });
                    if (result) {
                        fullContent = initialContent + result.content;
                        assistantThought = result.reasoning ?? '';
                        usage = result.usage;
                        mark({ status: 'completed', step: undefined });
                        batchDone = true;
                    } else {
                        // The `:batch` variant is a batch-only listing: the live route needs
                        // the base slug.
                        mark({ status: 'failed', step: undefined });
                        requestBody.model = stripBatchSuffix(activeModel);
                    }
                } finally {
                    awaitedBatches.delete(targetId);
                }
            }

            if (!batchDone) {
                const response = await fetch('/api/chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(requestBody),
                    signal: requestController.signal,
                });

                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    throw new Error(
                        errorData.error || `API Error: ${response.status} ${response.statusText}`
                    );
                }

                const reader = response.body?.getReader();
                if (!reader) throw new Error('No reader');

                const decoder = new TextDecoder();

                // An explicit prefill (the continue path) is the message's own text: the
                // stream continues AFTER it. Always maintain `fullContent`.
                fullContent = initialContent;

                // STREAMING HOT PATH: throttle the store flush (~20/s) and NEVER write
                // IndexedDB per chunk — a put of the whole growing message per token is
                // quadratic I/O. The single persisted write happens after the stream ends
                // (and on the error/abort paths below).
                let lastFlushAt = 0;
                const flushStreamed = (force = false) => {
                    const now = Date.now();
                    if (!force && now - lastFlushAt < 50) return;
                    lastFlushAt = now;
                    updateMessage(
                        targetId,
                        { content: fullContent, thought: assistantThought || undefined },
                        { persist: false }
                    );
                };

                // Parse the whole stream received so far (a <think> split across network chunks
                // leaked into the reply when chunks were parsed one by one), at the flush rate:
                // re-reading a long reasoning stream on every token would be quadratic.
                let raw = '';
                let lastParseAt = 0;
                const parseRaw = () => {
                    const split = splitStreamedReply(raw, activeProvider);
                    fullContent = initialContent + split.visible;
                    assistantThought = split.thought;
                    usage = split.usage;
                };
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    raw += decoder.decode(value, { stream: true });
                    const now = Date.now();
                    if (now - lastParseAt < 50) continue;
                    lastParseAt = now;
                    parseRaw();
                    flushStreamed(true);
                }
                parseRaw();
                flushStreamed(true);
            }

            // NanoGPT quota was just consumed by this generation — ask the usage badge/panel to
            // refetch (no-op for other providers; the badge only renders for NanoGPT).
            if (activeProvider === 'nanogpt') {
                window.dispatchEvent(new Event(NANOGPT_USAGE_REFRESH_EVENT));
            }

            // Continue-in-place: strip the overlap between the end of the original message
            // and the start of the continuation (models often re-emit the last sentence —
            // or the whole message — despite the instruction).
            if (continuing) {
                let streamed = fullContent.slice(initialContent.length);
                const maxOverlap = Math.min(initialContent.length, streamed.length);
                for (let n = maxOverlap; n >= 12; n--) {
                    if (streamed.startsWith(initialContent.slice(-n))) {
                        streamed = streamed.slice(n);
                        break;
                    }
                }
                const needsSpace =
                    streamed.length > 0 &&
                    !/\s$/.test(initialContent) &&
                    !/^[\s.,;:!?…»)"'\]]/.test(streamed);
                fullContent = initialContent + (needsSpace ? ' ' : '') + streamed;
            }

            // Extract the trailing usage sentinel (provider-reported token accounting). A
            // batch reply carries none — its usage was set from the batch object above.
            const sentinel = extractUsageSentinel(fullContent);
            fullContent = sentinel.clean;
            usage = usage ?? sentinel.usage;
            const requestedFlex =
                activeProvider === 'openrouter' && !batchDone && !!sampler.useFlexTier;

            // Final parse: thinking, speaker prefix, scratchpad.
            const finalResult = postProcessReply(
                fullContent,
                options.speaker?.kind === 'character' ? options.speaker.name : undefined
            );
            const finalContent = finalResult.content;

            // Weekly OpenRouter budget: accumulate the REAL accounted cost (never the
            // local estimates — the tracker only counts what OpenRouter actually billed).
            if (usage?.cost && usage.cost > 0) {
                useSettingsStore.getState().addWeeklySpend(usage.cost);
            }

            // No provider-reported usage (e.g. NanoGPT) → local tokenizer estimate, so the
            // per-message badge and quota tracking still work.
            if (!usage) {
                usage = {
                    promptTokens: Math.max(0, tokenBreakdown.total - maxOutputTokens),
                    completionTokens: countTokens(finalContent),
                    estimated: true,
                    ...(requestedFlex ? { requestedFlex: true } : {}),
                };
            } else if (requestedFlex) {
                usage = { ...usage, requestedFlex: true };
            }

            updateMessage(targetId, {
                content: finalContent,
                thought: finalResult.thought || assistantThought || undefined,
                usage,
            });

            // Post-beat pipeline: arc capture + canon dossier fetch, momentum, relationship
            // analysis — single background entry point.
            if (character && activeConversationId) {
                runPostBeat({
                    character,
                    conversationId: activeConversationId,
                    finalContent,
                    targetId,
                    history,
                    isImpersonation: !!options.isImpersonation,
                    skipBeatAnalyses: !!options.skipBeatAnalyses,
                    // Troupe final turn: stitch this reply onto the earlier speakers' lines so
                    // the relationship analyst judges the beat as a whole.
                    beatContent: options.beatPrefix
                        ? `${options.beatPrefix}\n${
                              options.speaker?.name ? `${options.speaker.name}: ` : ''
                          }${finalContent}`
                        : undefined,
                    // Ground truth for the relationship analyst: who actually wrote this beat.
                    // Inferring it from the prose fails — a character's own line rarely names
                    // them. Troupe passes every speaker of the beat; otherwise it's the card.
                    // Only a 'character' speaker is a person on stage — the Troupe narrator
                    // ("Scène") would otherwise be announced to the analyst as cast.
                    speakerNames: options.beatSpeakers ?? [
                        options.speaker?.kind === 'character'
                            ? options.speaker.name
                            : character.name,
                    ],
                    supersededMessageId: options.supersedesMessageId,
                });
            }

            return { id: targetId, content: finalContent, usage };
        } catch (error) {
            // A batch still waiting when this call gives up. OpenRouter documents no cancel:
            // the batch still completes upstream and is billed, but nothing here needs it.
            const pendingBatch = activeConversationId
                ? useChatStore.getState().messages.find((m) => m.id === targetId)?.batch
                : undefined;
            const settledBatch =
                pendingBatch?.status === 'pending'
                    ? { ...pendingBatch, step: undefined }
                    : undefined;

            if (error instanceof Error && error.name === 'AbortError') {
                if (activeConversationId && settledBatch) {
                    updateMessage(targetId, {
                        batch: { ...settledBatch, status: 'cancelled' },
                        // A continuation keeps its text and stays retry-free (Retry would
                        // DELETE it); a fresh reply gets the banner with Retry.
                        ...(continuing ? {} : { error: 'Attente batch interrompue.' }),
                    });
                    return;
                }
                // Streaming no longer persists per chunk — write the partial content once
                // so a stopped generation survives a reload.
                if (activeConversationId && fullContent) {
                    updateMessage(targetId, {
                        content: fullContent,
                        thought: assistantThought || undefined,
                    });
                }
                return;
            }

            notifyError(
                'Échec de la génération de la réponse',
                error instanceof Error ? error.message : 'Erreur inconnue'
            );

            if (activeConversationId) {
                const failedBatch = settledBatch
                    ? { batch: { ...settledBatch, status: 'failed' as const } }
                    : {};
                if (continuing) {
                    // A failed continuation must not damage the existing message (and must
                    // not flag it with `error` — Retry would DELETE it). Restore and let
                    // the notification carry the failure.
                    updateMessage(targetId, { content: initialContent, ...failedBatch });
                } else {
                    // Keep the error OUT of `content` (it would be sent back to the model on
                    // the next turn) — ChatBubble renders it as a banner with a Retry action.
                    updateMessage(targetId, {
                        content: fullContent,
                        error:
                            error instanceof Error
                                ? error.message
                                : 'Échec de la réponse. Vérifiez la clé API ou le réseau.',
                        ...failedBatch,
                    });
                }
            }
        } finally {
            setIsLoading(false);
            if (abortControllerRef.current === requestController) abortControllerRef.current = null;
        }
    };

    const stop = () => {
        stopRequestedRef.current = true;
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            setIsLoading(false);
        }
    };

    /**
     * Scene Mode beat: one cheap Director call (background AI) decides narration, roster
     * changes and up to 3 speakers; each speaker then gets their own streamed generation
     * attributed via `speaker`. Post-beat analyses (facts/relations/journal) run ONCE, on the
     * last turn, over the whole beat — `skipBeatAnalyses` holds back the earlier turns and
     * `beatPrefix` carries their lines forward. (Relations used to ignore that and fire per
     * speaker: N background calls, and N × NORMAL_DELTA_CAP of drift for a single beat.)
     */
    const runSceneBeat = async (historyOverride?: CAMessage[]) => {
        if (!activeConversationId || !character) return;
        const conv = useChatStore
            .getState()
            .conversations.find((c) => c.id === activeConversationId);
        if (!conv?.sceneMode) {
            const { addNotification, updateNotification } = useNotificationStore.getState();
            const id = addNotification('Mode Troupe requis', 'world');
            updateNotification(
                id,
                'error',
                'Réactivez le mode Troupe pour régénérer ou reprendre ce beat.'
            );
            return;
        }
        const roster = (conv.sceneRoster ?? []).filter(Boolean);
        if (roster.length === 0) {
            const { addNotification, updateNotification } = useNotificationStore.getState();
            const id = addNotification('Scène sans participant', 'world');
            updateNotification(id, 'error', 'Ajoutez au moins un personnage à la scène.');
            return;
        }

        stopRequestedRef.current = false;
        const beatHistory: CAMessage[] = [...(historyOverride ?? messages)];
        const activePersona = personas.find((p) => p.id === activePersonaId);
        const userName = activePersona?.name || 'the player';

        setIsSceneRunning(true);
        try {
            const classicPreset = getActivePreset();
            const classicSettings = useSettingsStore.getState();
            const beatRetrievalKey = crypto.randomUUID();
            const isUnified = (conv.sceneStyle ?? 'turns') === 'unified';

            let classicWindow: { startMessageId: string } | undefined;
            const runSyncDirector = async () => {
                const classicStack = await buildRetrievalStack({
                    character,
                    conversation: conv,
                    history: beatHistory,
                    activeBranchMessageIds: messages.map((m) => m.id),
                    personaName: activePersona?.name,
                    preset: classicPreset,
                    lorebook: activeLorebook,
                    enableHierarchicalSummaries: classicSettings.enableHierarchicalSummaries,
                    persistSticky: true,
                });
                sceneRetrievalCacheRef.current = {
                    key: beatRetrievalKey,
                    ...classicStack,
                };
                const classicRoute = await resolveBackgroundRoute().catch(() => null);
                return directorDecide({
                    roster,
                    userName,
                    recentMessages: beatHistory,
                    relationships: conv.relationships,
                    arcPosition: conv.arc?.currentPosition,
                    maxSpeakers: classicSettings.maxSceneSpeakers,
                    context: classicRoute
                        ? {
                              route: classicRoute,
                              sampler: buildSamplerParams(classicPreset, classicSettings),
                              buildPayload: async (contract) => {
                                  const payload = await buildAgentPayload({
                                      stack: classicStack,
                                      character,
                                      conversation: conv,
                                      history: beatHistory,
                                      preset: classicPreset,
                                      engine: getActiveEngine(),
                                      persona: activePersona,
                                      provider: activeProvider,
                                      learnedBanList: getActiveBranchBanList(conv.id),
                                      agentContract: contract,
                                      frozenWindow: classicWindow,
                                  });
                                  classicWindow ??= payload.windowStartMessageId
                                      ? { startMessageId: payload.windowStartMessageId }
                                      : undefined;
                                  return payload;
                              },
                          }
                        : undefined,
                });
            };

            // 'unified' style (Mode MJ): use the pre-computed background GM plan when fresh
            // (zero Director wait — same speed as normal chat), else fall back silently to
            // the synchronous Director.
            if (isUnified) {
                const lastAssistantId = [...beatHistory]
                    .reverse()
                    .find((m) => m.role === 'assistant')?.id;
                const plan = freshPlan(conv.gmPlan, lastAssistantId);
                let usedFallbackCache = false;
                const decision = await resolveUnifiedDecision(
                    plan,
                    async () => {
                        usedFallbackCache = true;
                        return runSyncDirector();
                    },
                    classicSettings.maxSceneSpeakers
                );
                if (stopRequestedRef.current) return;

                const newRoster = applySceneChange(roster, decision.sceneChange);
                if (newRoster.join('|') !== roster.join('|')) {
                    useChatStore.getState().setSceneRoster(activeConversationId, newRoster);
                }

                const ensembleFromPlan = plan
                    ? planToEnsemble(plan, classicSettings.maxSceneSpeakers)
                    : null;

                await triggerAiReponse(withSpeakerPrefixes(beatHistory), {
                    // Attribution: the unified beat is a directed SCENE, not the main
                    // character speaking — labeled 'Scène' (narrator styling).
                    speaker: { kind: 'narrator', name: 'Scène' },
                    sceneEnsemble: {
                        roster: newRoster,
                        directions: decision.speakers,
                        sceneGoal: decision.sceneGoal,
                        narrationHint: decision.narration,
                        ...(ensembleFromPlan
                            ? {
                                  pressure: ensembleFromPlan.pressure,
                                  threads: ensembleFromPlan.threads,
                                  introduce: ensembleFromPlan.introduce,
                              }
                            : {}),
                        userName,
                    },
                    skipBeatAnalyses: false,
                    // The unified beat is attributed to the narrator, so name the characters
                    // the Director/GM actually put in it for the relationship analyst.
                    beatSpeakers: decision.speakers.map((s) => s.name),
                    ...(usedFallbackCache ? { retrievalCacheKey: beatRetrievalKey } : {}),
                });
                return;
            }

            // 1. Classic 'turns' mode: Director decision (never on the paid RP model).
            const decision = await runSyncDirector();
            if (stopRequestedRef.current) return;

            // 2. Roster enter/exit.
            const newRoster = applySceneChange(roster, decision.sceneChange);
            if (newRoster.join('|') !== roster.join('|')) {
                useChatStore.getState().setSceneRoster(activeConversationId, newRoster);
            }

            // 3. Narration (already written by the Director — no extra LLM call).
            if (decision.narration) {
                const narratorMsg: CAMessage = {
                    id: crypto.randomUUID(),
                    conversationId: activeConversationId,
                    parentId: beatHistory[beatHistory.length - 1]?.id || null,
                    role: 'assistant',
                    content: decision.narration,
                    isActiveBranch: true,
                    createdAt: new Date(),
                    messageOrder: beatHistory.length + 1,
                    regenerationIndex: 0,
                    speaker: { kind: 'narrator', name: 'Narrateur' },
                };
                addMessage(narratorMsg);
                beatHistory.push(narratorMsg);
            }

            // 4. Character turns, sequential and streamed. Hard cap; Stop (or a new user
            // message) cancels the remaining turns.
            const speakers = decision.speakers;
            // Lines written so far in THIS beat, handed to the final turn so the post-beat
            // analyses see the whole scene and not just whoever spoke last.
            const beatLines: string[] = [];
            for (let i = 0; i < speakers.length; i++) {
                if (stopRequestedRef.current) break;
                const speaker = { kind: 'character' as const, name: speakers[i].name };
                const isFinalTurn = i === speakers.length - 1;
                const result = await triggerAiReponse(withSpeakerPrefixes(beatHistory), {
                    speaker,
                    sceneDirection: speakers[i].direction,
                    sceneGoal: i === 0 ? decision.sceneGoal : undefined,
                    skipBeatAnalyses: !isFinalTurn,
                    beatPrefix:
                        isFinalTurn && beatLines.length > 0 ? beatLines.join('\n') : undefined,
                    beatSpeakers: isFinalTurn ? speakers.map((s) => s.name) : undefined,
                    retrievalCacheKey: beatRetrievalKey,
                    frozenWindow: classicWindow,
                });
                if (!result) break;
                beatLines.push(`${speaker.name}: ${result.content}`);
                beatHistory.push({
                    id: result.id,
                    conversationId: activeConversationId,
                    parentId: beatHistory[beatHistory.length - 1]?.id || null,
                    role: 'assistant',
                    content: result.content,
                    isActiveBranch: true,
                    createdAt: new Date(),
                    messageOrder: beatHistory.length + 1,
                    regenerationIndex: 0,
                    speaker,
                });
            }
        } finally {
            setIsSceneRunning(false);
            sceneRetrievalCacheRef.current = null; // never reuse across beats
        }
    };

    const send = async (userMessage: string, onCommitted?: () => void) => {
        if (!activeConversationId || !character) return;

        // Extraction on the PREVIOUS assistant message (the one the user is confirming by replying).
        // This ensures only the active regeneration branch gets extracted.
        const { lorebookAutoExtract } = useSettingsStore.getState();
        // Whole-work RPG cards use the canon-safe RP journal instead of the (canon-destroying)
        // lorebook accretion: canonical identity stays immutable, only "in this RP" notes are logged.
        const isCanonCard = !!(
            character.work ||
            (character.canonCast && character.canonCast.length)
        );
        if (lorebookAutoExtract && messages.length > 0) {
            const lastAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
            if (lastAssistantMsg?.content) {
                const convId = activeConversationId;
                const currentConv = useChatStore
                    .getState()
                    .conversations.find((c) => c.id === convId);
                const roster = Array.from(
                    new Set(
                        [
                            character.name,
                            ...(character.canonCast ?? []),
                            ...(currentConv?.sceneRoster ?? []),
                        ].filter(Boolean)
                    )
                );
                const userName =
                    personas.find((p) => p.id === activePersonaId)?.name || 'the player';
                const cardKnown = (activeLorebook?.entries ?? [])
                    .map((e) => e.keys[0]?.trim())
                    .filter((k): k is string => Boolean(k));
                const excludeNames = [...roster, userName];

                extractStoryDevelopments(lastAssistantMsg.content, {
                    roster,
                    userName,
                    existing: currentConv?.worldEntries ?? [],
                    cardKnown,
                })
                    .then(async (devs) => {
                        const store = useChatStore.getState();
                        if (isCanonCard && devs.characterNotes.length > 0) {
                            const touchedCharacters = new Set<string>();
                            // Journal only the cast (as the old extractor did): notes about the
                            // player or a passing NPC are never injected and would only grow it.
                            const rosterByLower = new Map(roster.map((n) => [n.toLowerCase(), n]));
                            for (const d of devs.characterNotes) {
                                const name = rosterByLower.get(d.character.toLowerCase());
                                if (!name) continue;
                                store.appendRpJournal(convId, name, d.note);
                                touchedCharacters.add(name);
                            }
                            for (const charName of touchedCharacters) {
                                const latestConv = useChatStore
                                    .getState()
                                    .conversations.find((c) => c.id === convId);
                                const notes = latestConv?.rpJournal?.[charName] ?? [];
                                if (notes.length > JOURNAL_CONSOLIDATE_THRESHOLD) {
                                    const consolidated = await consolidateJournal(charName, notes);
                                    const current =
                                        useChatStore
                                            .getState()
                                            .conversations.find((c) => c.id === convId)
                                            ?.rpJournal?.[charName] ?? [];
                                    const merged =
                                        consolidated &&
                                        mergeConsolidatedJournal(notes, current, consolidated);
                                    if (merged) {
                                        useChatStore
                                            .getState()
                                            .setRpJournalForCharacter(convId, charName, merged);
                                    }
                                }
                            }
                        }
                        if (devs.world.length > 0) {
                            const latestConv = useChatStore
                                .getState()
                                .conversations.find((c) => c.id === convId);
                            const updated = applyWorldUpserts(
                                latestConv?.worldEntries ?? [],
                                devs.world,
                                excludeNames
                            );
                            useChatStore.getState().setWorldEntries(convId, updated);
                        }
                    })
                    .catch((err) => console.error('Story developments extraction failed:', err));
            }
        }

        const lastParams = messages.length > 0 ? messages[messages.length - 1] : null;

        // Stamp the persona used AT SEND TIME — switching personas later must not rewrite
        // the attribution of past messages.
        const sendPersona = personas.find((p) => p.id === activePersonaId);
        const newUserMessage: Message = {
            id: crypto.randomUUID(),
            conversationId: activeConversationId,
            parentId: lastParams?.id || null,
            role: 'user',
            content: userMessage,
            isActiveBranch: true,
            createdAt: new Date(),
            messageOrder: messages.length + 1,
            regenerationIndex: 0,
            speaker: {
                kind: 'user',
                name: sendPersona?.name || 'You',
                personaId: sendPersona?.id,
            },
        };

        await useChatStore.getState().commitUserMessage(newUserMessage);
        onCommitted?.();
        if (useChatStore.getState().activeConversationId !== activeConversationId) return;

        // Construct history for API (include the new message)
        const history = [...messages, newUserMessage];

        // Scene Mode: the beat is orchestrated (director + up to 3 character turns). A new
        // user message always cancels any still-running beat first.
        stopRequestedRef.current = true;
        const convForSend = conversations.find((c) => c.id === activeConversationId);
        if (
            convForSend?.sceneMode &&
            (convForSend.sceneRoster?.length ?? 0) > 0 &&
            useSettingsStore.getState().enableTroupeMode
        ) {
            await runSceneBeat(history);
            return;
        }

        // The preset prefill is added (hidden) by buildConversationPayload, not shown here.
        await triggerAiReponse(history);
    };

    /**
     * Draft the player's next message. `directive` is whatever was already typed in the input
     * box: an outline the drafted message must enact, rather than a free continuation.
     */
    const impersonate = async (directive?: string): Promise<string | void> => {
        if (!activeConversationId || isLoading || !currentApiKey || !character) return;

        setIsLoading(true);

        let generatedText = '';

        try {
            const activePreset = getActivePreset();
            const activePersona = personas.find((p) => p.id === activePersonaId);

            const impConv = conversations.find((c) => c.id === activeConversationId);
            const impMem = [...(impConv?.notes || []), ...(character.longTermMemory || [])];

            // 1. Context — lexical lorebook scan via the shared resolver (card + conversation world entries).
            const activeEntries = await resolveActiveLorebookEntries({
                messages,
                lorebook: activeLorebook,
                preset: activePreset,
                characterName: character.name,
                userPersonaName: activePersona?.name,
                tokenBudget: activePreset?.lorebookTokenBudget,
                extraEntries: impConv?.worldEntries,
            });

            // Unified assembly with the INVERTED contract (mode: 'impersonate'): the builder
            // strips "Do not speak for <user>" and asserts the write-only-the-player contract
            // after history. Kept context-light (no canon/RAG) as before.
            const { messagesPayload } = await buildConversationPayload({
                mode: 'impersonate',
                character,
                activeEntries,
                history: messages,
                recentMessages: messages,
                activePreset,
                activeEngine: getActiveEngine(),
                learnedBanList: activeConversationId
                    ? getActiveBranchBanList(activeConversationId)
                    : undefined,
                userPersona: activePersona,
                longTermMemory: impMem,
                impersonationDirective: directive,
                storyGuidance: impConv?.storyGuidance,
                scratchpad: impConv?.scratchpad,
                activeProvider,
                maxContextTokens: activePreset?.maxContextTokens ?? 16384,
                maxOutputTokens: activePreset?.maxOutputTokens ?? 2048,
            });

            // 2. API Call — one body for both transports.
            const requestBody = {
                messages: messagesPayload,
                provider: activeProvider,
                model: activeModel,
                apiKey: currentApiKey,
                temperature: activePreset?.temperature ?? temperature,
                maxTokens: activePreset?.maxOutputTokens ?? 2048,
                topP: activePreset?.topP,
                topK: activePreset?.topK,
                frequencyPenalty: activePreset?.frequencyPenalty,
                presencePenalty: activePreset?.presencePenalty,
                repetitionPenalty: activePreset?.repetitionPenalty,
                minP: activePreset?.minP,
                stoppingStrings: activePreset?.stoppingStrings,
                enableReasoning: activePreset?.enableReasoning ?? enableReasoning,
                useFlexTier: activePreset?.useFlexTier ?? useFlexTier,
            };

            // Single AbortController for both batch and live impersonation so Stop aborts it.
            const controller = new AbortController();
            abortControllerRef.current?.abort();
            abortControllerRef.current = controller;

            try {
                // A `:batch` model: the draft arrives whole after a few minutes. The wait is
                // shown next to the input (there is no bubble for a draft) and Stop cancels it.
                let batchDone = false;
                if (activeProvider === 'openrouter' && isBatchModel(activeModel)) {
                    let submittedAt = 0;
                    try {
                        const result = await runBatchedGeneration({
                            body: requestBody,
                            customId: crypto.randomUUID(),
                            signal: controller.signal,
                            onSubmitted: (_batchId, at) => {
                                submittedAt = at;
                                setBatchWait({ step: 'validating', submittedAt });
                            },
                            onStep: (step) => setBatchWait({ step, submittedAt }),
                            fallbackNotice: 'brouillon généré en direct au tarif standard',
                        });
                        if (result) {
                            // Same wire shape as the live route, so the shared parser below applies.
                            generatedText =
                                (result.reasoning ? `<think>${result.reasoning}</think>` : '') +
                                result.content;
                            if (result.usage.cost && result.usage.cost > 0) {
                                useSettingsStore.getState().addWeeklySpend(result.usage.cost);
                            }
                            batchDone = true;
                        } else {
                            // Batch-only listing: the live route needs the base slug.
                            requestBody.model = stripBatchSuffix(activeModel);
                        }
                    } finally {
                        setBatchWait(null);
                    }
                }

                if (!batchDone) {
                    const response = await fetch('/api/chat', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(requestBody),
                        signal: controller.signal,
                    });

                    if (!response.ok) throw new Error('Impersonation failed');

                    const reader = response.body?.getReader();
                    if (!reader) throw new Error('No reader');
                    const decoder = new TextDecoder();

                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        const chunk = decoder.decode(value, { stream: true });
                        // We must accumulate the raw text first, because chunk-based parsing
                        // of thoughts split across chunks is unreliable.
                        generatedText += chunk;
                    }
                }
            } finally {
                if (abortControllerRef.current === controller) abortControllerRef.current = null;
            }

            // Strip the trailing usage sentinel — the drafted text goes into the input box.
            // Impersonation runs on the PAID foreground model: its real cost counts toward
            // the weekly budget like any other generation. (A batch draft has no sentinel;
            // its cost was counted above.)
            const impSentinel = extractUsageSentinel(generatedText);
            generatedText = impSentinel.clean;
            if (impSentinel.usage?.cost && impSentinel.usage.cost > 0) {
                useSettingsStore.getState().addWeeklySpend(impSentinel.usage.cost);
            }
            const final = normalizeCoT(generatedText, activeProvider);
            return final.content;
        } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') return;
            console.error('Impersonation error:', err);
        } finally {
            setIsLoading(false);
        }
    };

    const regenerate = async (id: string) => {
        if (!activeConversationId) return;

        const msgIndex = messages.findIndex((m) => m.id === id);
        if (msgIndex === -1) return;

        const msgToRegen = messages[msgIndex];

        // Only assistant messages can be regenerated — this creates a sibling. A Scene
        // Mode turn keeps its speaker: same attribution, same voice contract, and the
        // history keeps its 'Name:' prefixes so the model knows who said what.
        if (msgToRegen.role === 'assistant') {
            const history = messages.slice(0, msgIndex);
            await triggerAiReponse(msgToRegen.speaker ? withSpeakerPrefixes(history) : history, {
                // Relationships ARE re-scored on a reroll: the discarded version's deltas
                // are rolled back first (see supersedesMessageId), so the beat counts once.
                supersedesMessageId: id,
                speaker: msgToRegen.speaker,
                // Unified beat: replay the SAME Director context — without it the scene
                // would collapse into an ordinary single-character reply.
                sceneEnsemble: msgToRegen.sceneEnsemble,
            });
        }
    };

    const continueMessage = async (id: string) => {
        if (!activeConversationId || !character) return;

        const msgIndex = messages.findIndex((m) => m.id === id);
        if (msgIndex === -1) return;

        const msgToContinue = messages[msgIndex];

        // Only continue assistant messages
        if (msgToContinue.role !== 'assistant') return;

        // Gemini ≥ 3.6 and Claude 4.6+ reject a request ending with a model turn (HTTP 400).
        const supportsPrefill =
            activeProvider === 'openrouter' && !/gemini|claude/i.test(activeModel);
        if (supportsPrefill) {
            // Prefill path: the trailing assistant message makes the model literally keep
            // typing. Replace the message with prefill + continuation.
            const prefill = msgToContinue.content + ' ';
            const history = messages.slice(0, msgIndex);
            deleteMessage(id);
            await triggerAiReponse(msgToContinue.speaker ? withSpeakerPrefixes(history) : history, {
                prefill,
                // The continuation replaces the message, so its earlier deltas are rolled
                // back and the longer text is scored fresh.
                supersedesMessageId: id,
                speaker: msgToContinue.speaker,
                sceneEnsemble: msgToContinue.sceneEnsemble,
            });
        } else {
            // No prefill support (NanoGPT/OpenAI): keep the message in place and in the
            // history, instruct an explicit continuation, append it (overlap-deduped).
            // The old code deleted the message and regenerated everything — duplicated text.
            // NOTE: history must stay UNPREFIXED here — the target message is its last
            // element and `initialContent` (rewritten into the message at stream end) is
            // read from it verbatim; a "Name: " prefix would leak into the saved content.
            const history = messages.slice(0, msgIndex + 1);
            await triggerAiReponse(history, {
                continueTargetId: id,
                // Continue-in-place keeps the same message id, so the analyst's own
                // messageId rollback covers it; passing it is belt-and-braces.
                supersedesMessageId: id,
                speaker: msgToContinue.speaker,
                sceneEnsemble: msgToContinue.sceneEnsemble,
            });
        }
    };

    // Retry a failed generation: drop the errored message and regenerate from the same point.
    const retry = async (id: string) => {
        const msgIndex = messages.findIndex((m) => m.id === id);
        if (msgIndex === -1) return;
        const msgToRetry = messages[msgIndex];
        const history = messages.slice(0, msgIndex);
        deleteMessage(id);
        await triggerAiReponse(msgToRetry.speaker ? withSpeakerPrefixes(history) : history, {
            supersedesMessageId: id,
            speaker: msgToRetry.speaker,
            sceneEnsemble: msgToRetry.sceneEnsemble,
        });
    };

    return {
        isLoading,
        batchWait,
        isSceneRunning,
        send,
        stop,
        regenerate,
        continueMessage,
        impersonate,
        retry,
        runSceneBeat,
    };
}
