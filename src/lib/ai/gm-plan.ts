'use client';

/**
 * GM Mode ("Mode MJ") background beat planner.
 *
 * Replaces the old synchronous Director wait in `unified` scene mode: right after each MJ
 * beat finishes, a background call prepares character agendas, world pressure, active open
 * threads, and optional canonical entrances for the NEXT beat while the player reads.
 *
 * Anti-railroad contract:
 * - Agendas describe what each character WANTS and will do if the player does nothing —
 *   never scripted dialogue or forced outcomes.
 * - `pressure` describes what the world does next if the player's action leaves room.
 * - A fresh plan NEVER removes characters from the roster (only entries are applied); exits
 *   stay with the synchronous fallback Director or the player via SceneBar.
 * - If the plan is missing, stale, or failed, `resolveUnifiedDecision` falls back silently
 *   to the synchronous Director with zero visible error.
 */

import type { CharacterCard } from '@/types/character';
import type { Message } from '@/types/chat';
import type { DirectorDecision, SceneChange } from '@/lib/ai/scene-orchestrator';
import { backgroundAICall } from '@/lib/ai/background-ai';
import { buildAgentPayload, buildRetrievalStack } from '@/lib/ai/conversation-context';
import { getLatestOpenThreads } from '@/lib/ai/hierarchical-summarizer';
import { resolvePersonaId } from '@/lib/conversation-persona';
import { useChatStore } from '@/stores/chat-store';
import { useLorebookStore } from '@/stores/lorebook-store';
import { useSettingsStore } from '@/stores/settings-store';

export const GM_PLAN_MAX_AGENDAS = 5;
export const GM_PLAN_MAX_THREADS = 4;
export const GM_PLAN_MAX_STRING = 300;

export interface GmPlan {
    forMessageId: string;
    createdAt: number;
    sceneGoal?: string;
    agendas: { name: string; intent: string }[];
    pressure?: string;
    threads: string[];
    introduce?: string;
    sceneChange?: SceneChange;
}

export interface GmPlannerContractParams {
    roster: string[];
    userName: string;
    dueToAppear?: string[];
    openThreads?: string[];
    /** Exact dated Chronicle line ("Open threads (as of ...; some may have been resolved since): ..."). */
    openThreadsLine?: string;
    arcNextBeat?: string;
}

export function buildGmPlannerContract(p: GmPlannerContractParams): string {
    const { roster, userName, dueToAppear, openThreads, openThreadsLine, arcNextBeat } = p;
    const dueLine =
        dueToAppear && dueToAppear.length > 0
            ? `Canonical characters due to appear (ONLY valid choices for "introduce"): ${dueToAppear.join(', ')}`
            : 'Canonical characters due to appear: none (omit "introduce").';

    const threadsLine =
        openThreadsLine ||
        (openThreads && openThreads.length > 0
            ? `Open threads: ${openThreads.join('; ')}`
            : undefined);

    return [
        '[STRUCTURED PLANNING TURN — this is NOT a chat reply.',
        'Ignore every instruction above about prose, length, formatting and staying in character: they govern the visible reply, not this request. The story above is your memory: use it. Return exactly one JSON object and nothing else.]',
        '',
        'You are the behind-the-scenes Game Master. You prepare the NEXT beat BEFORE the player acts.',
        'Reply with ONE JSON object and nothing else:',
        '{',
        '  "sceneGoal": "one sentence: dramatic tension, question, or turning point for the upcoming beat",',
        '  "agendas": [',
        '    { "name": "Name", "intent": "what this character wants right now and what they will do if the player does nothing" }',
        '  ],',
        '  "pressure": "one sentence: the next thing the world does if the player\'s action leaves room (ticking clock, hazard, arrival, consequence). Omit if none.",',
        '  "threads": ["up to 4 still-active open threads from the list below"],',
        '  "introduce": "at most one name from dueToAppear if their entrance fits naturally now, else omit",',
        '  "sceneChange": { "location": "...", "event": "...", "enter": ["Name"] }',
        '}',
        '',
        'Rules:',
        `- "agendas": at most ${GM_PLAN_MAX_AGENDAS} entries, ONLY characters on stage (or entering via "introduce"/"sceneChange.enter"). Each "intent" is a desire and default trajectory if the player does nothing — NEVER scripted dialogue or a rigid sequence of actions.`,
        '- "pressure": describes what the world does next ONLY if the player\'s action leaves room.',
        `- "threads": at most ${GM_PLAN_MAX_THREADS} items, chosen from the open threads provided below — keep ONLY threads that are still alive and unresolved given the latest messages.`,
        '- "introduce": ONLY from dueToAppear below; omit if none fits.',
        '- "sceneChange": optional; may only include "location", "event", or "enter" (never remove characters from the roster before the player acts).',
        `- Never decide ${userName}'s (the player's) actions, words, or feelings.`,
        '',
        `On stage: ${roster.join(', ')}`,
        `The player is: ${userName}`,
        arcNextBeat ? `Next beat to steer toward: ${arcNextBeat}` : '',
        dueLine,
        threadsLine ?? '',
    ]
        .filter((line) => line !== undefined)
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function trimCap(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.length > GM_PLAN_MAX_STRING
        ? trimmed.slice(0, GM_PLAN_MAX_STRING).trimEnd()
        : trimmed;
}

/**
 * Tolerant parser for the GM planner JSON (same `{...}` extraction style as
 * `parseDirectorResponse`). Enforces known roster/entering names, caps (5 agendas, 4 threads,
 * 300 chars per string), optional `dueToAppear` restriction on `introduce`, and strips any
 * `sceneChange.exit` (fresh plans never remove characters before the player acts).
 */
export function parseGmPlan(
    raw: string,
    forMessageId: string,
    roster: string[],
    opts?: { dueToAppear?: string[]; maxSpeakers?: number }
): GmPlan | null {
    if (!raw || !forMessageId) return null;

    const cleaned = raw
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
        .trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end <= start) return null;

    let parsed: unknown;
    try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;

    // Resolve `introduce` (strictly restricted to `dueToAppear` when supplied).
    let introduce: string | undefined;
    const rawIntroduce = trimCap(obj.introduce);
    if (rawIntroduce) {
        if (opts?.dueToAppear !== undefined) {
            const match = opts.dueToAppear.find(
                (n) => n.trim().toLowerCase() === rawIntroduce.toLowerCase()
            );
            if (match) introduce = trimCap(match);
        } else {
            introduce = rawIntroduce;
        }
    }

    // Parse enter-only `sceneChange` (never keep `exit` from a pre-computed plan).
    let sceneChange: SceneChange | undefined;
    const rawSc = obj.sceneChange;
    if (rawSc && typeof rawSc === 'object' && !Array.isArray(rawSc)) {
        const sc = rawSc as Record<string, unknown>;
        const location = trimCap(sc.location);
        const event = trimCap(sc.event);
        const enterRaw = Array.isArray(sc.enter) ? sc.enter : [];
        const seenEnter = new Set<string>();
        const enter: string[] = [];
        for (const item of enterRaw) {
            const name = trimCap(item);
            if (!name) continue;
            const key = name.toLowerCase();
            if (!seenEnter.has(key)) {
                seenEnter.add(key);
                enter.push(name);
            }
        }
        if (location || event || enter.length > 0) {
            sceneChange = {
                ...(location ? { location } : {}),
                ...(event ? { event } : {}),
                ...(enter.length > 0 ? { enter } : {}),
            };
        }
    }

    // Allowed agenda names: current roster + anyone entering in this plan.
    const canonical = new Map<string, string>();
    for (const name of roster) {
        const clean = name.trim();
        if (clean) canonical.set(clean.toLowerCase(), clean);
    }
    if (introduce && !canonical.has(introduce.toLowerCase())) {
        canonical.set(introduce.toLowerCase(), introduce);
    }
    for (const entering of sceneChange?.enter ?? []) {
        if (!canonical.has(entering.toLowerCase())) {
            canonical.set(entering.toLowerCase(), entering);
        }
    }

    const agendaCap =
        opts?.maxSpeakers !== undefined
            ? Math.max(1, Math.min(GM_PLAN_MAX_AGENDAS, opts.maxSpeakers))
            : GM_PLAN_MAX_AGENDAS;

    const agendas: { name: string; intent: string }[] = [];
    const seenAgenda = new Set<string>();
    if (Array.isArray(obj.agendas)) {
        for (const item of obj.agendas) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const entry = item as Record<string, unknown>;
            const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
            const intent = trimCap(entry.intent);
            if (!rawName || !intent) continue;
            const resolved = canonical.get(rawName.toLowerCase());
            if (!resolved) continue;
            const key = resolved.toLowerCase();
            if (seenAgenda.has(key)) continue;
            seenAgenda.add(key);
            agendas.push({ name: resolved, intent });
            if (agendas.length >= agendaCap) break;
        }
    }

    const threads: string[] = [];
    const seenThreads = new Set<string>();
    if (Array.isArray(obj.threads)) {
        for (const item of obj.threads) {
            const t = trimCap(item);
            if (!t) continue;
            const key = t.toLowerCase();
            if (seenThreads.has(key)) continue;
            seenThreads.add(key);
            threads.push(t);
            if (threads.length >= GM_PLAN_MAX_THREADS) break;
        }
    }

    const sceneGoal = trimCap(obj.sceneGoal);
    const pressure = trimCap(obj.pressure);

    if (
        !sceneGoal &&
        !pressure &&
        !introduce &&
        !sceneChange &&
        agendas.length === 0 &&
        threads.length === 0
    ) {
        return null;
    }

    return {
        forMessageId,
        createdAt: Date.now(),
        ...(sceneGoal ? { sceneGoal } : {}),
        agendas,
        ...(pressure ? { pressure } : {}),
        threads,
        ...(introduce ? { introduce } : {}),
        ...(sceneChange ? { sceneChange } : {}),
    };
}

/** Return the plan only if it was computed specifically for the current active assistant tip. */
export function freshPlan(
    plan: GmPlan | undefined,
    lastAssistantId: string | undefined
): GmPlan | null {
    if (!plan || !lastAssistantId) return null;
    return plan.forMessageId === lastAssistantId ? plan : null;
}

/** Project a GM plan into the writer's `sceneEnsemble` fields. */
export function planToEnsemble(
    plan: GmPlan,
    maxSpeakers?: number
): {
    sceneGoal?: string;
    directions: { name: string; direction: string }[];
    pressure?: string;
    threads?: string[];
    introduce?: string;
} {
    const agendas =
        maxSpeakers !== undefined
            ? plan.agendas.slice(0, Math.max(1, maxSpeakers))
            : plan.agendas;
    return {
        ...(plan.sceneGoal ? { sceneGoal: plan.sceneGoal } : {}),
        directions: agendas.map((a) => ({ name: a.name, direction: a.intent })),
        ...(plan.pressure ? { pressure: plan.pressure } : {}),
        ...(plan.threads.length > 0 ? { threads: plan.threads } : {}),
        ...(plan.introduce ? { introduce: plan.introduce } : {}),
    };
}

/**
 * Resolve a unified-mode DirectorDecision: when a fresh GM plan is ready, convert it
 * immediately (enter-only sceneChange, never removing anyone from the roster) without
 * calling the synchronous Director fallback. Otherwise run `fallback()`.
 */
export async function resolveUnifiedDecision(
    plan: GmPlan | null,
    fallback: () => Promise<DirectorDecision>,
    maxSpeakers?: number
): Promise<DirectorDecision> {
    if (!plan) return fallback();

    const ensemble = planToEnsemble(plan, maxSpeakers);

    // Enter-only sceneChange: combine sceneChange.enter + plan.introduce, NEVER pass exit.
    const enter: string[] = [];
    const seenEnter = new Set<string>();
    for (const candidate of [...(plan.sceneChange?.enter ?? []), ...(plan.introduce ? [plan.introduce] : [])]) {
        const clean = candidate.trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (!seenEnter.has(key)) {
            seenEnter.add(key);
            enter.push(clean);
        }
    }

    const hasChange =
        Boolean(plan.sceneChange?.location) ||
        Boolean(plan.sceneChange?.event) ||
        enter.length > 0;
    const sceneChange: SceneChange | undefined = hasChange
        ? {
              ...(plan.sceneChange?.location ? { location: plan.sceneChange.location } : {}),
              ...(plan.sceneChange?.event ? { event: plan.sceneChange.event } : {}),
              ...(enter.length > 0 ? { enter } : {}),
          }
        : undefined;

    return {
        speakers: ensemble.directions,
        sceneGoal: ensemble.sceneGoal,
        sceneChange,
    };
}

/**
 * Background GM planner: builds the shared conversation payload with the planner contract
 * and calls `backgroundAICall` (NanoGPT first, OpenRouter fallback, priority `'background'`).
 * Never throws; returns `null` when unavailable or unparseable so the next beat silently
 * falls back to the synchronous Director.
 */
export async function planNextBeat(p: {
    character: CharacterCard;
    conversationId: string;
    afterMessageId: string;
    history: Message[];
}): Promise<GmPlan | null> {
    try {
        const chatState = useChatStore.getState();
        const conv = chatState.conversations.find((c) => c.id === p.conversationId);
        if (!conv) return null;

        const roster = (conv.sceneRoster ?? []).filter(Boolean);
        if (roster.length === 0) return null;

        const settings = useSettingsStore.getState();
        const preset = settings.getActivePreset();
        const engine = settings.getActiveEngine();
        const personaId = resolvePersonaId(conv, p.history, settings.activePersonaId);
        const persona = settings.personas.find((per) => per.id === personaId) ?? null;
        const userName = persona?.name || 'the player';
        const lorebook =
            useLorebookStore.getState().activeLorebook ?? p.character.character_book ?? null;
        const activeBranchIds = p.history.map((m) => m.id);

        const [stack, latestThreads] = await Promise.all([
            buildRetrievalStack({
                character: p.character,
                conversation: conv,
                history: p.history,
                activeBranchMessageIds: activeBranchIds,
                personaName: persona?.name,
                preset,
                lorebook,
                enableHierarchicalSummaries: settings.enableHierarchicalSummaries,
                persistSticky: false,
            }),
            getLatestOpenThreads(p.conversationId, activeBranchIds).catch(() => null),
        ]);

        const dueToAppear = stack.canonOptions.dueToAppear;
        const contract = buildGmPlannerContract({
            roster,
            userName,
            dueToAppear,
            openThreads: latestThreads?.threads,
            openThreadsLine: latestThreads?.line,
            arcNextBeat: conv.arc?.enabled !== false ? conv.arc?.nextBeat : undefined,
        });

        const payload = await buildAgentPayload({
            stack,
            character: p.character,
            conversation: conv,
            history: p.history,
            preset,
            engine,
            persona,
            provider: settings.activeProvider,
            learnedBanList: chatState.getActiveBranchBanList(p.conversationId),
            agentContract: contract,
        });

        const result = await backgroundAICall({
            systemPrompt: '',
            userPrompt: '',
            messages: payload.messages,
            cachePrefixLength: payload.stablePrefixLength,
            temperature: 0.5,
            maxTokens: 900,
            disableReasoning: true,
            thinkTagStrategy: 'strict-remove-blocks',
            priority: 'background',
        });
        if (!result) return null;

        const plan = parseGmPlan(result.content, p.afterMessageId, roster, {
            dueToAppear,
            maxSpeakers: settings.maxSceneSpeakers,
        });
        if (plan) {
            console.log(`[GM] plan ready for ${p.afterMessageId}`);
        }
        return plan;
    } catch (err) {
        console.warn('[GM] planNextBeat failed:', err);
        return null;
    }
}
