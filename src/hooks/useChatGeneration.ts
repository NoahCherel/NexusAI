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
import { buildConversationPayload, type CanonPayloadOptions } from '@/lib/ai/payload-builder';
import {
    buildCanonOptions,
    nameMatchesText,
    resolveConversationWork,
} from '@/lib/ai/canon-context';
import { fetchCharacterDossier } from '@/lib/ai/canon-retrieval';
import { resolveActiveLorebookEntries } from '@/lib/ai/rag-service';
import {
    buildChronicle,
    EMPTY_CHRONICLE,
    type ChronicleResult,
} from '@/lib/ai/hierarchical-summarizer';
import { extractLorebookEntries, extractRpDevelopments } from '@/lib/lorebook-extractor';
import { directorDecide, applySceneChange } from '@/lib/ai/scene-orchestrator';
import { NANOGPT_USAGE_REFRESH_EVENT, fetchNanoGPTUsage } from '@/lib/ai/nanogpt-usage';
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
import type { DirectedTriggerKind, SceneBeatRecord, SceneGenerationProgress } from '@/types/scene';
import { directSceneBeat } from '@/lib/ai/directed-scene';
import {
    executeDirectedBeat,
    type DirectedBeatDeps,
    type DirectedBeatOutcome,
} from '@/lib/ai/directed-beat';
import { resolveBackgroundRoute } from '@/lib/ai/background-ai';
import {
    buildAgentPayload,
    buildRetrievalStack,
    buildSamplerParams,
    withSpeakerPrefixes,
    type RetrievalStack,
} from '@/lib/ai/conversation-context';
import {
    getStoryStateForBranch,
    resolveSceneCharacters,
    resolveSceneEntryCandidates,
    storyRoster,
} from '@/lib/ai/story-state';
import {
    commitSceneBeat,
    commitStoryStateRevision,
    getSceneBeat,
    getSceneBeatsByConversation,
    getStoryState,
    saveSceneBeat,
} from '@/lib/db';
import { invalidateNarrativeMaintenance } from '@/lib/ai/narrative-maintenance';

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
    const [sceneProgress, setSceneProgress] = useState<SceneGenerationProgress | null>(null);
    const [lastSceneBeat, setLastSceneBeat] = useState<SceneBeatRecord | null>(null);
    const activeBranchKey = messages.map((message) => message.id).join('\u0000');

    // Coulisses survive reloads and branch switches. Only surface beats whose trigger or
    // committed output belongs to the currently selected branch.
    useEffect(() => {
        let cancelled = false;
        if (!activeConversationId) {
            Promise.resolve().then(() => {
                if (!cancelled) {
                    setLastSceneBeat(null);
                    setSceneProgress(null);
                }
            });
            return () => {
                cancelled = true;
            };
        }

        const activeMessageIds = new Set(activeBranchKey ? activeBranchKey.split('\u0000') : []);
        void getSceneBeatsByConversation(activeConversationId).then((beats) => {
            if (cancelled) return;
            const latest = beats
                .filter(
                    (beat) =>
                        activeMessageIds.has(beat.triggerMessageId) ||
                        beat.outputMessageIds.some((id) => activeMessageIds.has(id))
                )
                .sort((a, b) => b.updatedAt - a.updatedAt)[0];
            setLastSceneBeat(latest ?? null);
            setSceneProgress(
                latest &&
                    ['directing', 'reflecting', 'composing', 'validating'].includes(latest.status)
                    ? {
                          beatId: latest.id,
                          status: latest.status,
                          completedReflections: latest.intents.length,
                          totalReflections:
                              latest.decision?.participants.filter(
                                  (participant) =>
                                      participant.attention !== 'none' &&
                                      participant.mode !== 'silent'
                              ).length ?? 0,
                      }
                    : null
            );
        });
        return () => {
            cancelled = true;
        };
    }, [activeConversationId, activeBranchKey]);
    // Scene Mode 'turns': the full retrieval stack (canon, hybrid lorebook, Chronicle) barely
    // changes between the speakers of ONE beat — compute it once on the first turn and
    // reuse it for the rest of the beat (keyed by beat id).
    const sceneRetrievalCacheRef = useRef<{
        key: string;
        canonOptions: CanonPayloadOptions;
        activeEntries: Awaited<ReturnType<typeof resolveActiveLorebookEntries>>;
        /** Memoised: the first build of the beat fixes the text, later builds reuse it. */
        chronicle: (budget: number) => Promise<ChronicleResult>;
    } | null>(null);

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
            /** Directed scene composer contract; response stays buffered until validated. */
            sceneComposition?: string;
            /**
             * Replay the history window planned by the beat's first agent build, so the
             * writer sends the same transcript bytes as the Director and the reflections.
             */
            frozenWindow?: { startMessageId: string };
            bufferedOnly?: boolean;
            /** Reuse the scene-wide cancellation signal across director/reflection/composer. */
            requestController?: AbortController;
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

        // Ordinary calls supersede the previous request. Directed composition deliberately
        // reuses the scene-wide controller so moving to the composer does not cancel its own beat.
        const requestController = options.requestController ?? new AbortController();
        if (!options.requestController) abortControllerRef.current?.abort();
        abortControllerRef.current = requestController;

        const activePreset = getActivePreset();
        const activePersona = personas.find((p) => p.id === activePersonaId);
        const activeEngine = getActiveEngine();

        // 1. Canon Codex first (immutable identity + Arc + momentum + relationships): its
        // injected text also feeds the lorebook keyword scan below, so entries fire on
        // canon/journal facts, not just recent messages.
        // persistSticky: generation updates the sticky-cast window (previews never mutate).
        const currentConv = conversations.find((c) => c.id === activeConversationId);
        const combinedMemory = [...(currentConv?.notes || []), ...(character.longTermMemory || [])];
        // Scene-beat retrieval reuse: only the Director's directions change between the
        // speakers of one beat — canon/lorebook/RAG barely do. Hit = skip the whole stack.
        const retrievalCache =
            options.retrievalCacheKey &&
            sceneRetrievalCacheRef.current?.key === options.retrievalCacheKey
                ? sceneRetrievalCacheRef.current
                : null;
        const canonOptions =
            retrievalCache?.canonOptions ??
            (await buildCanonOptions(
                character,
                currentConv,
                history,
                activePersona?.name || 'the player',
                { persistSticky: true }
            ));
        const canonScanText = [
            ...(canonOptions.canonDossiers ?? []).map(
                (d) => `${d.character}\n${d.identity}\n${d.backstory ?? ''}`
            ),
            ...Object.entries(canonOptions.rpJournal ?? {}).flatMap(([name, notes]) => [
                name,
                ...notes,
            ]),
            canonOptions.relationshipBlock ?? '',
        ]
            .filter(Boolean)
            .join('\n');

        // 2. Active lorebook entries — single shared resolver (hybrid: keyword + semantic).
        const lastUserMsg = history[history.length - 1]?.content || '';
        const activeEntries =
            retrievalCache?.activeEntries ??
            (await resolveActiveLorebookEntries({
                messages: history,
                lorebook: activeLorebook,
                preset: activePreset,
                characterName: character.name,
                userPersonaName: activePersona?.name,
                hybrid: true,
                queryText: lastUserMsg,
                tokenBudget: activePreset?.lorebookTokenBudget ?? 2000,
                extraScanText: canonScanText || undefined,
            }));

        const { enableHierarchicalSummaries, enableScratchpad } = useSettingsStore.getState();
        const maxContextTokens = activePreset?.maxContextTokens ?? 16384;
        const maxOutputTokens = activePreset?.maxOutputTokens ?? 2048;

        // Captured from inside the retrieval callback so a Troupe beat can reuse the exact
        // same Chronicle across its speakers instead of rebuilding it per turn.
        let capturedChronicle: ChronicleResult | undefined;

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
            enableScratchpad: options.bufferedOnly ? false : enableScratchpad,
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
                options.speaker?.kind === 'character' &&
                !options.sceneEnsemble &&
                !options.sceneComposition
                    ? options.speaker.name
                    : undefined,
            sceneNarrator:
                options.speaker?.kind === 'narrator' &&
                !options.sceneEnsemble &&
                !options.sceneComposition,
            sceneDirection: options.sceneDirection,
            sceneGoal: options.sceneGoal,
            sceneEnsemble: options.sceneEnsemble,
            agentContract: options.sceneComposition,
            frozenWindow: options.frozenWindow,
            retrieveChronicle: retrievalCache
                ? retrievalCache.chronicle
                : enableHierarchicalSummaries && activeConversationId
                  ? async (budget) => {
                        const chronicle = await buildChronicle(
                            activeConversationId,
                            budget,
                            // The Chronicle only covers what has been EVICTED from the
                            // verbatim window (the hysteresis cut position) — anything
                            // still in the window would be paid for twice.
                            currentConv?.historyCutMessageId
                                ? Math.max(
                                      0,
                                      history.findIndex(
                                          (m) => m.id === currentConv.historyCutMessageId
                                      )
                                  )
                                : 0,
                            messages.map((m) => m.id),
                            {
                                scanText: history
                                    .slice(-4)
                                    .map((m) => m.content)
                                    .join('\n'),
                                excludeNames: [
                                    character.name,
                                    character.displayName ?? '',
                                    activePersona?.name ?? '',
                                    ...(canonOptions.canonDossiers ?? []).map((d) => d.character),
                                ].filter(Boolean),
                            }
                        );
                        capturedChronicle = chronicle;
                        return chronicle;
                    }
                  : undefined,
        });

        // First turn of a scene beat: store the retrieval stack for the beat's next turns.
        if (options.retrievalCacheKey && !retrievalCache) {
            const chronicle = capturedChronicle ?? EMPTY_CHRONICLE;
            sceneRetrievalCacheRef.current = {
                key: options.retrievalCacheKey,
                canonOptions,
                activeEntries,
                chronicle: async () => chronicle,
            };
        }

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

        if (activeConversationId && !continuing && !options.bufferedOnly) {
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
                // Buffered Troupe turns have no bubble: the wait is silent for them.
                const showBatch = !options.bufferedOnly && !!activeConversationId;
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
                    if (options.bufferedOnly) return;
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

            if (!options.bufferedOnly) {
                updateMessage(targetId, {
                    content: finalContent,
                    thought: finalResult.thought || assistantThought || undefined,
                    usage,
                });
            }

            // Post-beat pipeline: arc capture + canon dossier fetch, momentum, relationship
            // analysis — single background entry point.
            if (character && activeConversationId && !options.bufferedOnly) {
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
            if (options.bufferedOnly) throw error;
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

    /** Prefix scene-attributed messages with their speaker so the model knows who spoke. */
    const runDirectedSceneBeat = async (
        conv: NonNullable<(typeof conversations)[number]>,
        beatHistory: CAMessage[],
        userName: string,
        retrySource?: SceneBeatRecord,
        preferStoredRoster = false,
        triggerKind: DirectedTriggerKind = 'player-message'
    ) => {
        if (!activeConversationId || !character || beatHistory.length === 0) return;
        const triggerMessage = beatHistory[beatHistory.length - 1];
        const controller = new AbortController();
        // Every agent now carries the whole conversation and may take minutes on a slow
        // route; reflections serialise on OpenRouter free. Budget per potential call.
        const maxSpeakersForDeadline = useSettingsStore.getState().maxSceneSpeakers;
        const beatDeadlineMs = Math.min(
            20 * 60_000,
            4 * 60_000 + (2 + maxSpeakersForDeadline) * 2 * 60_000
        );
        const beatDeadline = window.setTimeout(() => controller.abort(), beatDeadlineMs);
        abortControllerRef.current?.abort();
        abortControllerRef.current = controller;
        // The visible beat outranks background bookkeeping: a maintenance pass still running
        // for the previous beat must not land a revision under this one's guarded commit.
        invalidateNarrativeMaintenance(conv.id);

        const activePreset = getActivePreset();
        const activePersona = personas.find((p) => p.id === activePersonaId);
        const settings = useSettingsStore.getState();

        // ONE retrieval stack for the whole beat: canon, lorebook (one embedding) and the
        // Chronicle. Every agent AND the composer build their payload from it, so they cannot
        // reason about different memories. Lazily built so the ambiguous-profile path, which
        // fails before any model call, pays nothing.
        let stackPromise: Promise<RetrievalStack> | null = null;
        const getStack = () => {
            stackPromise ??= buildRetrievalStack({
                character,
                conversation: conv,
                history: beatHistory,
                activeBranchMessageIds: messages.map((m) => m.id),
                personaName: activePersona?.name,
                preset: activePreset,
                lorebook: activeLorebook,
                enableHierarchicalSummaries: settings.enableHierarchicalSummaries,
                // This ONE stack is the visible turn's stack too (the composer reuses it
                // below), so the sticky-cast window is written exactly once per beat.
                persistSticky: true,
            });
            return stackPromise;
        };
        const beatCacheKey = crypto.randomUUID();
        const learnedBanList = getActiveBranchBanList(conv.id);

        // The orchestrator itself lives in lib/ai/directed-beat.ts so the exact state
        // machine can be replayed under test; this wrapper only supplies the real world.
        const deps: DirectedBeatDeps = {
            resolveRoute: () => resolveBackgroundRoute({ refreshSubscriptionModels: true }),
            loadStoredState: getStoryStateForBranch,
            loadState: getStoryState,
            resolveCharacters: resolveSceneCharacters,
            resolveEntryCandidates: resolveSceneEntryCandidates,
            // The casting ladder: a planned need already filled → an existing card or a
            // complete dossier of the named character → a canon/library character whose name
            // the request mentions → hydration of a canon stub → (caller) original creation.
            resolveCastingProfile: async ({ request, state }) => {
                const lowerRole = `${request.role} ${request.reason}`.toLocaleLowerCase();
                const filledNeed = (state.plot.castingNeeds ?? []).find(
                    (need) =>
                        need.characterRefId &&
                        need.role.trim() &&
                        (need.role.toLocaleLowerCase() === request.role.toLocaleLowerCase() ||
                            lowerRole.includes(need.role.trim().toLocaleLowerCase()))
                );
                const persisted = filledNeed?.characterRefId
                    ? state.characters?.[filledNeed.characterRefId]
                    : undefined;
                let name = request.preferredName?.trim() || persisted?.ref.displayName;
                if (!name) {
                    // No name from the Director: an expected canon character or library card
                    // whose name appears in the dramatic role/reason is preferred to inventing.
                    const candidates = await resolveSceneEntryCandidates(character);
                    const expected = candidates.find((candidate) =>
                        [candidate.ref.displayName, ...(candidate.ref.aliases ?? [])].some(
                            (alias) => alias && nameMatchesText(alias, lowerRole)
                        )
                    );
                    name = expected?.ref.displayName;
                }
                if (!name) return undefined;
                let [profile] = await resolveSceneCharacters(
                    [name],
                    character,
                    conv.sceneCharacterOverrides,
                    state.characters
                );
                if (profile?.ref.readiness === 'ready') return profile;
                if (profile?.ref.source !== 'canon-dossier') return undefined;
                const work = resolveConversationWork(character, conv);
                if (!work) return undefined;
                const dossier = await fetchCharacterDossier(
                    work,
                    profile.ref.displayName,
                    state.plot.canonPosition ?? conv.arc?.currentPosition ?? 'Start'
                );
                if (!dossier || dossier.stub) {
                    throw new Error('Le dossier canonique demandé n’a pas pu être hydraté.');
                }
                [profile] = await resolveSceneCharacters(
                    [name],
                    character,
                    conv.sceneCharacterOverrides,
                    state.characters
                );
                return profile?.ref.readiness === 'ready' ? profile : undefined;
            },
            buildAgentPayload: async ({ contract, frozenWindow }) =>
                buildAgentPayload({
                    stack: await getStack(),
                    character,
                    conversation: conv,
                    history: beatHistory,
                    preset: activePreset,
                    engine: getActiveEngine(),
                    persona: activePersona,
                    // The composer's provider, so the agent payload is byte-identical to it
                    // (this only governs assistant-prefill support, which agents never use).
                    provider: activeProvider,
                    learnedBanList,
                    agentContract: contract,
                    frozenWindow,
                }),
            sampler: buildSamplerParams(activePreset, {
                temperature: settings.temperature,
                enableReasoning: settings.enableReasoning,
                useFlexTier: settings.useFlexTier,
            }),
            direct: directSceneBeat,
            compose: async ({ contract, history, frozenWindow }) => {
                // The writer reads from the beat's stack and replays its window: canon,
                // lorebook, Chronicle and transcript are the bytes the agents just saw.
                const stack = await getStack();
                sceneRetrievalCacheRef.current = {
                    key: beatCacheKey,
                    canonOptions: stack.canonOptions,
                    activeEntries: stack.activeEntries,
                    chronicle: stack.chronicle ?? (async () => EMPTY_CHRONICLE),
                };
                const result = await triggerAiReponse(withSpeakerPrefixes(history), {
                    bufferedOnly: true,
                    sceneComposition: contract,
                    frozenWindow,
                    skipBeatAnalyses: true,
                    requestController: controller,
                    retrievalCacheKey: beatCacheKey,
                });
                return result ? { content: result.content, usage: result.usage } : null;
            },
            fetchRemainingTokens: async () => {
                const usage = await fetchNanoGPTUsage(false);
                return usage?.primary?.unit === 'tokens' ? usage.primary.remaining : null;
            },
            persistBeat: async (record) => {
                await saveSceneBeat(record);
                setLastSceneBeat(record);
            },
            commitObservedState: async (state, anchorMessageId) => {
                await commitStoryStateRevision(state, anchorMessageId);
                useChatStore.getState().applyStoryStateRevision({
                    conversationId: conv.id,
                    messageId: anchorMessageId,
                    storyStateRevisionId: state.id,
                    roster: storyRoster(state),
                });
            },
            commitBeat: commitSceneBeat,
            assertCurrent: () => {
                const store = useChatStore.getState();
                const activePath = store.getActiveBranchMessages(conv.id);
                if (
                    store.activeConversationId !== conv.id ||
                    !activePath.some((message) => message.id === triggerMessage.id)
                ) {
                    throw new DOMException('Beat obsolète ou annulé.', 'AbortError');
                }
            },
            onProgress: setSceneProgress,
        };

        let outcome: DirectedBeatOutcome | undefined;
        try {
            outcome = await executeDirectedBeat(
                {
                    conversation: conv,
                    character,
                    beatHistory,
                    userName,
                    retrySource,
                    preferStoredRoster,
                    maxSpeakers: useSettingsStore.getState().maxSceneSpeakers,
                    reflectionConcurrency:
                        useSettingsStore.getState().sceneReflectionConcurrency ?? 4,
                    rpJournal: (await getStack()).canonOptions.rpJournal,
                    composer: { provider: activeProvider, model: activeModel },
                    signal: controller.signal,
                    triggerKind,
                    auditMode: settings.directedAuditMode ?? 'shadow',
                },
                deps
            );
        } finally {
            window.clearTimeout(beatDeadline);
            if (outcome?.record.backgroundRoute?.provider === 'nanogpt') {
                window.dispatchEvent(new Event(NANOGPT_USAGE_REFRESH_EVENT));
            }
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
        }

        if (!outcome) return;
        const { addNotification, updateNotification } = useNotificationStore.getState();
        switch (outcome.kind) {
            case 'committed': {
                useChatStore.getState().applyCommittedSceneBeat({
                    conversationId: conv.id,
                    messages: outcome.messages,
                    storyStateRevisionId: outcome.state.id,
                    roster: storyRoster(outcome.state),
                });
                setLastSceneBeat(outcome.record);
                const finalMessage = outcome.messages[outcome.messages.length - 1];
                runPostBeat({
                    character,
                    conversationId: conv.id,
                    finalContent: outcome.beatContent,
                    targetId: finalMessage.id,
                    history: beatHistory,
                    isImpersonation: false,
                    skipBeatAnalyses: false,
                    beatContent: outcome.beatContent,
                    speakerNames: outcome.speakerNames,
                    // The Auditor and the Story Director read the story the writer read.
                    // Passed by value: this hook's caches are torn down before they run.
                    sceneContext: {
                        stack: await getStack(),
                        conversation: conv,
                        preset: activePreset,
                        engine: getActiveEngine(),
                        persona: activePersona,
                        provider: activeProvider,
                        learnedBanList,
                        sampler: deps.sampler,
                    },
                });
                return;
            }
            case 'awaiting-profile': {
                const notificationId = addNotification('Choix de personnage requis', 'world');
                updateNotification(
                    notificationId,
                    'error',
                    `Plusieurs profils correspondent à « ${outcome.ambiguity.name} ».`
                );
                return;
            }
            case 'failed': {
                const notificationId = addNotification('Beat dirigé interrompu', 'world');
                updateNotification(
                    notificationId,
                    'error',
                    outcome.error instanceof Error ? outcome.error.message : 'Erreur inconnue'
                );
                return;
            }
            case 'cancelled':
                return;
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
    const runSceneBeat = async (
        historyOverride?: CAMessage[],
        retrySource?: SceneBeatRecord,
        preferStoredRoster = false,
        // "Advance the scene" on an UNANSWERED player message (the previous beat failed or
        // was cancelled) is that message's beat: its facts must still be observed.
        triggerKind: DirectedTriggerKind = historyOverride
            ? 'player-message'
            : messages[messages.length - 1]?.role === 'user'
              ? 'player-message'
              : 'advance-scene'
    ) => {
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
        const isDirectedV2 =
            conv.sceneStyle === 'composed-turns' &&
            conv.directedNarrativeVersion === 2 &&
            useSettingsStore.getState().enableDirectedSceneMode;
        if (roster.length === 0 && !isDirectedV2) {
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
            if (
                conv.sceneStyle === 'composed-turns' &&
                useSettingsStore.getState().enableDirectedSceneMode
            ) {
                await runDirectedSceneBeat(
                    conv,
                    beatHistory,
                    userName,
                    retrySource,
                    preferStoredRoster,
                    triggerKind
                );
                return;
            }
            // 1. Director decision (never on the paid RP model). It reads the same context
            // the speakers will: one retrieval stack for the beat, planned window replayed
            // by every turn. Without a background route it falls back to its old digest.
            const classicPreset = getActivePreset();
            const classicSettings = useSettingsStore.getState();
            const beatRetrievalKey = crypto.randomUUID();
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
                canonOptions: classicStack.canonOptions,
                activeEntries: classicStack.activeEntries,
                chronicle: classicStack.chronicle ?? (async () => EMPTY_CHRONICLE),
            };
            const classicRoute = await resolveBackgroundRoute().catch(() => null);
            let classicWindow: { startMessageId: string } | undefined;
            const decision = await directorDecide({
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
            if (stopRequestedRef.current) return;

            // 2. Roster enter/exit.
            const newRoster = applySceneChange(roster, decision.sceneChange);
            if (newRoster.join('|') !== roster.join('|')) {
                useChatStore.getState().setSceneRoster(activeConversationId, newRoster);
            }

            // 'unified' style: ONE RP call writes the whole directed beat as a single
            // message (narration woven in — no separate narrator bubble, no per-speaker
            // turns). Cheaper than turn-by-turn; regen redoes the whole beat.
            if ((conv.sceneStyle ?? 'turns') === 'unified') {
                await triggerAiReponse(withSpeakerPrefixes(beatHistory), {
                    // Attribution: the unified beat is a directed SCENE, not the main
                    // character speaking — labeled 'Scène' (narrator styling).
                    speaker: { kind: 'narrator', name: 'Scène' },
                    sceneEnsemble: {
                        roster: newRoster,
                        directions: decision.speakers,
                        sceneGoal: decision.sceneGoal,
                        narrationHint: decision.narration,
                        userName,
                    },
                    skipBeatAnalyses: false,
                    // The unified beat is attributed to the narrator, so name the characters
                    // the Director actually put in it for the relationship analyst.
                    beatSpeakers: decision.speakers.map((s) => s.name),
                });
                return;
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
                if (isCanonCard) {
                    const convId = activeConversationId;
                    extractRpDevelopments(lastAssistantMsg.content, character.canonCast || [])
                        .then((devs) => {
                            const { appendRpJournal } = useChatStore.getState();
                            for (const d of devs) appendRpJournal(convId, d.character, d.note);
                        })
                        .catch((err) => console.error('RP journal extraction failed:', err));
                } else if (activeLorebook) {
                    const existingKeys = activeLorebook.entries.flatMap((e) => e.keys);
                    extractLorebookEntries(lastAssistantMsg.content, existingKeys)
                        .then((newEntries) => {
                            if (newEntries.length > 0) {
                                const { addSuggestions } = useLorebookStore.getState();
                                addSuggestions(
                                    newEntries.map((e) => ({
                                        keys: e.keys,
                                        content: e.content,
                                        category: e.category,
                                    }))
                                );
                            }
                        })
                        .catch((err) => console.error('Lorebook extraction failed:', err));
                }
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
        const directedSolo =
            convForSend?.sceneStyle === 'composed-turns' &&
            convForSend.directedNarrativeVersion === 2 &&
            useSettingsStore.getState().enableDirectedSceneMode;
        if (
            convForSend?.sceneMode &&
            ((convForSend.sceneRoster?.length ?? 0) > 0 || directedSolo) &&
            useSettingsStore.getState().enableTroupeMode
        ) {
            await runSceneBeat(history, undefined, false, 'player-message');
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

            // 1. Context — keyword-only lorebook scan via the shared resolver. NOTE: the
            // historical impersonation budget (preset value or the scanner's own default)
            // is kept as-is.
            const activeEntries = await resolveActiveLorebookEntries({
                messages,
                lorebook: activeLorebook,
                preset: activePreset,
                characterName: character.name,
                userPersonaName: activePersona?.name,
                tokenBudget: activePreset?.lorebookTokenBudget,
            });

            const impConv = conversations.find((c) => c.id === activeConversationId);
            const impMem = [...(impConv?.notes || []), ...(character.longTermMemory || [])];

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

            // A `:batch` model: the draft arrives whole after a few minutes. The wait is
            // shown next to the input (there is no bubble for a draft) and Stop cancels it.
            let batchDone = false;
            if (activeProvider === 'openrouter' && isBatchModel(activeModel)) {
                const controller = new AbortController();
                abortControllerRef.current?.abort();
                abortControllerRef.current = controller;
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
                } catch (error) {
                    if (error instanceof Error && error.name === 'AbortError') return;
                    throw error;
                } finally {
                    setBatchWait(null);
                    if (abortControllerRef.current === controller)
                        abortControllerRef.current = null;
                }
            }

            if (!batchDone) {
                const response = await fetch('/api/chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(requestBody),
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

        if (msgToRegen.sceneBeatId) {
            const firstBeatIndex = messages.findIndex(
                (message) => message.sceneBeatId === msgToRegen.sceneBeatId
            );
            if (firstBeatIndex > 0) {
                // A regenerate replays the ORIGINAL trigger: a beat born from "advance the
                // scene" must not reread the last player message as a fresh action.
                const original = await getSceneBeat(msgToRegen.sceneBeatId).catch(() => undefined);
                const replayKind: DirectedTriggerKind =
                    original?.triggerKind && original.triggerKind !== 'retry'
                        ? original.triggerKind
                        : 'retry';
                await runSceneBeat(messages.slice(0, firstBeatIndex), undefined, true, replayKind);
            }
            return;
        }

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

        // A composed bubble is one fragment of an atomic beat. Continuing it in place would
        // break the scene contract; start a fresh directed beat after the complete group.
        if (msgToContinue.sceneBeatId) {
            await runSceneBeat(messages, undefined, false, 'advance-scene');
            return;
        }

        // Gemini ≥ 3.6 rejects a request ending with a model turn (HTTP 400).
        const supportsPrefill = activeProvider === 'openrouter' && !/gemini/i.test(activeModel);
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

    const retrySceneBeat = async () => {
        if (!lastSceneBeat || !activeConversationId) return;
        const triggerIndex = messages.findIndex(
            (message) => message.id === lastSceneBeat.triggerMessageId
        );
        if (triggerIndex === -1) return;
        await runSceneBeat(messages.slice(0, triggerIndex + 1), lastSceneBeat, true, 'retry');
    };

    return {
        isLoading,
        batchWait,
        isSceneRunning,
        sceneProgress,
        lastSceneBeat,
        send,
        stop,
        regenerate,
        continueMessage,
        impersonate,
        retry,
        retrySceneBeat,
        runSceneBeat,
    };
}
