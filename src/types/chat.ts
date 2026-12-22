// Chat and conversation types
import type { BatchWaitStep } from '@/lib/ai/openrouter-batch';
import type { GmPlan } from '@/lib/ai/gm-plan';
import type { LorebookEntry } from './character';
import type { CharacterRef } from './scene';

export interface Message {
    id: string;
    conversationId: string;
    parentId: string | null;
    role: 'user' | 'assistant' | 'system';
    content: string;
    thought?: string;
    // Generation failure for this message (shown as a banner with Retry). Kept OUT of
    // `content` so it is never sent back to the model as part of the history.
    error?: string;
    isActiveBranch: boolean;
    createdAt: Date;
    banListSnapshot?: string[]; // Style Guard ban list as of this branch tip (branch-aware)

    // Message ordering and regeneration tracking
    messageOrder: number; // Sequential position in timeline (1, 2, 3...)
    regenerationIndex: number; // Which regeneration attempt (0 = original, 1+ = regens)

    // OpenRouter Batch mode: the deferred generation this message is waiting for. Persisted
    // so a reload can resume polling the same batch instead of paying for a new one.
    batch?: {
        id: string;
        status: 'pending' | 'completed' | 'failed' | 'cancelled';
        submittedAt: number;
        step?: BatchWaitStep;
        /** True for a continue-in-place: cannot be resumed after a reload. */
        continuation?: boolean;
    };

    // Token accounting for this generation (assistant messages). Provider-reported when
    // available; `estimated` marks a local tokenizer estimate.
    usage?: {
        promptTokens: number;
        completionTokens: number;
        cachedTokens?: number;
        cost?: number; // USD (OpenRouter credits)
        estimated?: boolean;
        requestedFlex?: boolean;
        serviceTier?: string | null;
    };

    // Who is talking: Scene Mode attribution (character/narrator) AND, for user messages,
    // the persona active AT SEND TIME — switching personas later must not rewrite history.
    // Absent = legacy fallback (card's main character / currently active persona).
    speaker?: {
        kind: 'user' | 'character' | 'narrator';
        name: string;
        /** For kind 'user': id of the persona used when sending (avatar lookup). */
        personaId?: string;
    };

    // Scene Mode 'unified': the Director's beat context this message was generated with.
    // Persisted so regenerate/retry/continue can replay the SAME ensemble contract instead
    // of collapsing the multi-character scene into an ordinary single-character reply.
    sceneEnsemble?: SceneEnsembleInfo;

    // Directed ensemble beat metadata. Private intentions remain in `sceneBeats` and are
    // deliberately not copied onto transcript messages.
    sceneBeatId?: string;
    sceneTurnIndex?: number;
    characterRef?: CharacterRef;
    storyStateRevisionId?: string;
}

/** Director beat context for a 'unified' scene message (mirrors the payload param). */
export interface SceneEnsembleInfo {
    roster: string[];
    directions: { name: string; direction?: string }[];
    sceneGoal?: string;
    narrationHint?: string;
    pressure?: string;
    threads?: string[];
    introduce?: string;
    userName?: string;
}

export interface Conversation {
    /** undefined: legacy association not resolved yet; null: explicitly no persona. */
    lastPersonaId?: string | null;
    draftText?: string;
    id: string;
    characterId: string;
    title: string;
    /** Chosen by the user: shown as is, even when it looks like an automatic title. */
    titleEdited?: boolean;
    /** Last visible message in one line, for the discussion list. */
    lastExcerpt?: string;
    // NOTE: legacy `worldState`/`worldStates` fields may still exist on persisted rows in
    // IndexedDB — they are simply ignored (the loader spreads the stored object).
    notes?: string[]; // Conversation-scoped persona notes/memories
    worldEntries?: LorebookEntry[]; // Conversation-scoped world lorebook entries (auto/manual)
    storyGuidance?: string; // User-written memo to guide the AI's narrative direction
    scratchpad?: string; // AI's working memory from the previous turn
    arc?: ArcCompass; // Directed progression toward the work's canonical arc
    momentumNudge?: string; // Transient anti-stall directive, consumed next turn then cleared
    rpJournal?: Record<string, string[]>; // Per-character "in this RP" developments, layered on canon
    relationships?: DirectedRelationship[]; // Phase 2: directional, multi-axis, history-aware bonds
    banList?: string[]; // Style Guard: conversation-level fallback for branches without a banListSnapshot (legacy/seed)
    // Prompt-cache hysteresis: id of the OLDEST message included in the API window. The
    // window only moves when the budget overflows (then cuts a whole block), keeping the
    // history prefix byte-stable between turns so provider prompt caching can hit.
    historyCutMessageId?: string;
    // Smoothed size of the dynamic zone (Chronicle, lorebook, journal, contracts…), used to
    // SIZE the history window against a stable budget instead of this turn's rendered block.
    // Without it the fattest turn in a conversation capped the window for every turn after.
    dynamicReserveTokens?: number;
    // Canon cast stickiness: name -> history length at last mention. A dossier stays
    // injected for a window of beats after its last mention so the (cached) system prompt
    // doesn't flap when a name drops out of the recent-scan window.
    stickyCast?: Record<string, number>;
    // Scene Mode (Troupe): AI narrator + one reply per on-stage character.
    sceneMode?: boolean;
    sceneRoster?: string[]; // characters currently on stage
    // 'turns': historical sequential mode. 'composed-turns': one directed, atomic beat
    // rendered as separate bubbles. 'unified': one prose message for the whole ensemble.
    sceneStyle?: 'turns' | 'composed-turns' | 'unified';
    /** Missing means the existing directed implementation (v1). V2 is experimental opt-in. */
    directedNarrativeVersion?: 1 | 2;
    /** Incremented by explicit Arc Compass edits; generated commits never outrank it. */
    arcRevision?: number;
    activeStoryStateRevisionId?: string; // denormalized active-branch cache
    directedSceneSuggestionDismissed?: boolean;
    /** Pre-computed background GM plan for the next unified MJ beat (keyed by forMessageId). */
    gmPlan?: GmPlan;
    /** User choices for ambiguous scene names, keyed by normalized display name. */
    sceneCharacterOverrides?: Record<string, CharacterRef>;
    createdAt: Date;
    updatedAt: Date;
}

// ============================================================================
// Relationships (Phase 2) — directional, multi-axis, history-aware.
// Directional, multi-axis, history-aware bonds between characters.
// ============================================================================

/** Canonical sentinel used as a stable `from`/`to` key for the player's persona. */
export const USER_REL_KEY = '{{user}}';

export type RelationshipAxis = 'trust' | 'affection' | 'respect' | 'attraction';

export interface RelationshipAxes {
    trust: number; // -100..100 — belief/reliance. Slow to build, fast to break.
    affection: number; // -100..100 — warmth/liking.
    respect: number; // -100..100 — regard for competence/standing.
    attraction: number; // -100..100 — romantic/sexual interest.
}

/** A single recorded change to one axis, with the reason that justified it. */
export interface RelationshipLedgerEntry {
    ts: number;
    axis: RelationshipAxis;
    delta: number; // the EFFECTIVE delta applied after inertia rules
    reason: string;
    messageId?: string;
}

/** One character's feelings toward another. Directional: A→B is independent of B→A. */
export interface DirectedRelationship {
    from: string; // character name, or USER_REL_KEY for the player
    to: string; // character name, or USER_REL_KEY for the player
    axes: RelationshipAxes;
    ledger: RelationshipLedgerEntry[]; // most-recent-last, capped
    note?: string; // freeform: known facts / current thoughts about the target
    seededFromCanon?: boolean; // true if the starting values came from a canon relationship
    updatedAt?: number;
}

// Directed progression toward the next canonical beat of the work.
// The full arc outline lives in the `arcOutlines` store (keyed by `work`); this holds
// only the per-conversation cursor and the next beat to steer toward.
export interface ArcCompass {
    enabled?: boolean;
    work?: string;
    currentPosition?: string; // auto-captured from the GM's trailing [timeline …]; = canon timelineCap
    nextBeat?: string; // the specific canonical beat to steer toward, subtly
}
