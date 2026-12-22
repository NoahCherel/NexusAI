/**
 * Pure reasoning-effort helpers shared across client, edge API routes, and unit tests.
 * Edge-safe and store-free.
 */

export const REASONING_EFFORTS = [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** What the user picks: 'auto' = send nothing, the model's own default applies. */
export type ReasoningSetting = 'auto' | ReasoningEffort;

/**
 * Per-model reasoning metadata.
 * `efforts`: accepted levels when the provider lists them.
 * `mandatory`: thinking cannot be turned off (`undefined` = not stated).
 */
export interface ModelReasoningInfo {
    efforts?: ReasoningEffort[];
    mandatory?: boolean;
}

const EFFORT_SET = new Set<string>(REASONING_EFFORTS);

function isReasoningEffort(value: unknown): value is ReasoningEffort {
    return typeof value === 'string' && EFFORT_SET.has(value);
}

function extractEfforts(raw: unknown): ReasoningEffort[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const valid: ReasoningEffort[] = [];
    for (const item of raw) {
        if (isReasoningEffort(item) && !valid.includes(item)) {
            valid.push(item);
        }
    }
    return valid.length > 0 ? valid : undefined;
}

/**
 * Clamp a user-selected reasoning setting against a model's reasoning metadata.
 * - `info === undefined`: metadata unknown.
 * - `info === null`: known model that does not reason.
 */
export function clampReasoningEffort(
    wanted: ReasoningSetting,
    info: ModelReasoningInfo | null | undefined
): ReasoningEffort | undefined {
    if (wanted === 'auto') return undefined;
    if (info === null) return undefined;

    if (info?.efforts && info.efforts.length > 0) {
        if (info.efforts.includes(wanted)) return wanted;

        const wantedIdx = REASONING_EFFORTS.indexOf(wanted);
        let best: ReasoningEffort | undefined;
        let bestDist = Infinity;
        let bestIdx = -1;

        for (const candidate of info.efforts) {
            const idx = REASONING_EFFORTS.indexOf(candidate);
            if (idx === -1) continue;
            const dist = Math.abs(idx - wantedIdx);
            // Ties go to the higher level in REASONING_EFFORTS order.
            if (dist < bestDist || (dist === bestDist && idx > bestIdx)) {
                best = candidate;
                bestDist = dist;
                bestIdx = idx;
            }
        }
        if (best !== undefined) return best;
    }

    if (wanted === 'none') {
        return info?.mandatory === false ? 'none' : undefined;
    }
    return wanted;
}

/**
 * Levels worth offering for a model: exactly those the app would send unchanged. The current
 * setting stays listed even when the model adjusts it, so the control never looks empty.
 */
export function effortOptions(
    info: ModelReasoningInfo | null | undefined,
    current: ReasoningSetting
): ReasoningSetting[] {
    return [
        'auto',
        ...REASONING_EFFORTS.filter(
            (effort) => effort === current || clampReasoningEffort(effort, info) === effort
        ),
    ];
}

/** Parse a persisted or imported reasoning setting (`'min'` maps to `'minimal'`). */
export function parseReasoningSetting(value: unknown): ReasoningSetting | undefined {
    if (typeof value !== 'string') return undefined;
    if (value === 'auto') return 'auto';
    if (value === 'min') return 'minimal';
    return isReasoningEffort(value) ? value : undefined;
}

/** Map the legacy boolean `enableReasoning` toggle to the new setting. */
export function legacyReasoningSetting(enableReasoning: unknown): ReasoningSetting | undefined {
    if (enableReasoning === true) return 'medium';
    if (enableReasoning === false) return 'auto';
    return undefined;
}

/** Normalize the `reasoning` field from OpenRouter's `/api/v1/models` list. */
export function normalizeOpenRouterReasoning(raw: unknown): ModelReasoningInfo | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const info: ModelReasoningInfo = {};
    const efforts = extractEfforts(obj.supported_efforts);
    if (efforts) info.efforts = efforts;
    if (typeof obj.mandatory === 'boolean') info.mandatory = obj.mandatory;
    return info;
}

/** Normalize a NanoGPT model entry from `/api/subscription/v1/models?detailed=true`. */
export function normalizeNanoGptReasoning(
    item: Record<string, unknown>
): ModelReasoningInfo | null {
    const capabilities =
        item.capabilities &&
        typeof item.capabilities === 'object' &&
        !Array.isArray(item.capabilities)
            ? (item.capabilities as Record<string, unknown>)
            : null;
    const reasoningObj =
        item.reasoning && typeof item.reasoning === 'object' && !Array.isArray(item.reasoning)
            ? (item.reasoning as Record<string, unknown>)
            : null;

    if (capabilities?.reasoning !== true && !reasoningObj) return null;

    const info: ModelReasoningInfo = {};
    const efforts =
        extractEfforts(reasoningObj?.supported_efforts) ?? extractEfforts(item.reasoning_efforts);
    if (efforts) info.efforts = efforts;

    if (reasoningObj?.toggleable === false) info.mandatory = true;
    else if (reasoningObj?.toggleable === true) info.mandatory = false;

    return info;
}
