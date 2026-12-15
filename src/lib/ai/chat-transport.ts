'use client';

/**
 * Chat transport — the parts of a foreground generation that need no React: the /api/chat
 * stream, OpenRouter Batch submit-and-wait (and its resume after a reload), the final parse
 * of a reply and the continue-in-place stitch. Driven by `useChatGeneration`.
 */

import type { CharacterCard } from '@/types/character';
import type { Message } from '@/types/chat';
import { useChatStore } from '@/stores/chat-store';
import { useSettingsStore } from '@/stores/settings-store';
import { notifyError } from '@/components/ui/api-notification';
import { normalizeCoT } from '@/lib/ai/cot-middleware';
import {
    BatchUnsupportedError,
    submitBatchReply,
    waitForBatchReply,
    type BatchWaitStep,
} from '@/lib/ai/batch-client';
import type { PostBeatParams } from '@/lib/ai/post-beat';

type BatchInfo = NonNullable<Message['batch']>;

/**
 * Merge a patch into a message's `batch` field. No-op when the message has no batch yet
 * (unless the patch brings the id). `persist: false` for step ticks, which are transient.
 */
export function patchMessageBatch(
    messageId: string,
    patch: Partial<BatchInfo>,
    persist = true
): void {
    const store = useChatStore.getState();
    const current = store.messages.find((m) => m.id === messageId)?.batch;
    if (!current && !patch.id) return;
    store.updateMessage(messageId, { batch: { ...current, ...patch } as BatchInfo }, { persist });
}

/** POST /api/chat. Throws with the route's own error message when it fails. */
export async function postChat(
    body: Record<string, unknown>,
    signal: AbortSignal
): Promise<Response> {
    const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
    });
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `API Error: ${response.status} ${response.statusText}`);
    }
    return response;
}

/**
 * Read a /api/chat stream to its end and return the whole raw text. `onProgress` gets the
 * text received so far at most every `throttleMs`, and once more at the end: callers parse
 * the whole text (a <think> split across network chunks leaked when chunks were parsed one
 * by one), and re-parsing a long reasoning stream on every token would be quadratic.
 */
export async function readChatStream(
    response: Response,
    onProgress?: (raw: string) => void,
    throttleMs = 50
): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('No reader');
    const decoder = new TextDecoder();
    let raw = '';
    let lastProgressAt = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        const now = Date.now();
        if (now - lastProgressAt < throttleMs) continue;
        lastProgressAt = now;
        onProgress?.(raw);
    }
    raw += decoder.decode();
    onProgress?.(raw);
    return raw;
}

/**
 * Continue-in-place: drop the overlap between the end of the original message and the start
 * of the continuation (models often re-emit the last sentence — or the whole message —
 * despite the instruction), and add a space when the two would otherwise glue together.
 */
export function stitchContinuation(initial: string, streamed: string): string {
    const maxOverlap = Math.min(initial.length, streamed.length);
    for (let n = maxOverlap; n >= 12; n--) {
        if (streamed.startsWith(initial.slice(-n))) {
            streamed = streamed.slice(n);
            break;
        }
    }
    const needsSpace =
        streamed.length > 0 && !/\s$/.test(initial) && !/^[\s.,;:!?…»)"'\]]/.test(streamed);
    return initial + (needsSpace ? ' ' : '') + streamed;
}

/**
 * Shared tail of a generated reply, live or batched: thinking extraction, the speaker's own
 * "Name: " prefix (Scene Mode histories carry them, so models imitate the pattern), and the
 * <scratchpad> working memory, which is stored on the conversation.
 */
export function postProcessReply(
    raw: string,
    opts: { provider: string; conversationId: string | null; speakerName?: string }
): { content: string; thought: string | null } {
    const parsed = normalizeCoT(raw, opts.provider);
    let content = parsed.content;
    if (opts.speakerName) {
        const escaped = opts.speakerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        content = content.replace(new RegExp(`^\\s*${escaped}\\s*:\\s*`), '');
    }
    const scratchpadMatch = content.match(/<scratchpad>([\s\S]*?)<\/scratchpad>/i);
    if (scratchpadMatch) {
        if (opts.conversationId) {
            useChatStore
                .getState()
                .updateScratchpad(opts.conversationId, scratchpadMatch[1].trim());
        }
        content = content.replace(/<scratchpad>[\s\S]*?<\/scratchpad>/i, '').trim();
    }
    return { content, thought: parsed.thought };
}

/**
 * OpenRouter Batch mode, shared by the visible reply and the impersonation draft: submit,
 * then wait. Resolves `null` when the model cannot batch (rejected at submit or failed at
 * validation — nothing billed): the caller runs the same request live. Aborts and terminal
 * failures propagate.
 */
export async function runBatchedGeneration(params: {
    apiKey: string;
    body: Record<string, unknown>;
    customId: string;
    signal: AbortSignal;
    onSubmitted: (batchId: string, submittedAt: number) => void;
    onStep: (step: BatchWaitStep) => void;
    /** Suffix of the fallback toast, e.g. « réponse générée en direct ». */
    fallbackNotice: string;
}): Promise<Awaited<ReturnType<typeof waitForBatchReply>> | null> {
    try {
        const { batchId } = await submitBatchReply(
            { ...params.body, customId: params.customId },
            params.signal
        );
        const submittedAt = Date.now();
        params.onSubmitted(batchId, submittedAt);
        return await waitForBatchReply({
            apiKey: params.apiKey,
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
}

/**
 * OpenRouter Batch mode, after a reload: finish a reply whose batch was still pending.
 * The generation options are gone (supersededMessageId, beatPrefix, prefill), so this is
 * the plain version of the live tail — attribution falls back to the message's speaker.
 */
export async function resumeBatchReply(p: {
    msg: Message;
    batch: BatchInfo;
    apiKey: string;
    character: CharacterCard;
    runPostBeat: (params: PostBeatParams) => void;
}): Promise<void> {
    const { msg, batch, character } = p;
    const conversationId = msg.conversationId;
    const { updateMessage } = useChatStore.getState();
    const speakerName = msg.speaker?.kind === 'character' ? msg.speaker.name : undefined;
    try {
        const result = await waitForBatchReply({
            apiKey: p.apiKey,
            batchId: batch.id,
            submittedAt: batch.submittedAt,
            onStep: (step) => patchMessageBatch(msg.id, { step }, false),
        });
        const finalResult = postProcessReply(result.content, {
            provider: 'openrouter',
            conversationId,
            speakerName,
        });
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
        p.runPostBeat({
            character,
            conversationId,
            finalContent: finalResult.content,
            targetId: msg.id,
            history,
            isImpersonation: false,
            skipBeatAnalyses: false,
            speakerNames: [speakerName ?? character.name],
        });
    } catch (error) {
        console.error('[Batch] resume failed', error);
        updateMessage(msg.id, {
            batch: { ...batch, status: 'failed', step: undefined },
            error: error instanceof Error ? error.message : 'Reprise du batch impossible.',
        });
    }
}
