/**
 * The /api/chat stream appends a trailing `<|nexus_usage|>{json}` sentinel carrying the
 * provider-reported token accounting (OpenRouter's REAL billed cost included). EVERY
 * consumer of that stream must strip it — a JSON parser downstream (Director, extractors)
 * or a saved note would otherwise ingest the raw sentinel as content.
 */

import type { Message } from '@/types/chat';

export interface ProviderUsage {
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
    cost?: number;
    serviceTier?: string | null;
}

export const USAGE_SENTINEL_RE = /\n?<\|nexus_usage\|>(\{[\s\S]*?\})\s*$/;

/** Strip the sentinel and parse its payload (undefined when absent/malformed). */
export function extractUsageSentinel(raw: string): { clean: string; usage?: ProviderUsage } {
    const match = raw.match(USAGE_SENTINEL_RE);
    if (!match) return { clean: raw };
    const clean = raw.replace(USAGE_SENTINEL_RE, '');
    try {
        const u = JSON.parse(match[1]);
        return {
            clean,
            usage: {
                promptTokens: u.promptTokens ?? 0,
                completionTokens: u.completionTokens ?? 0,
                cachedTokens: u.cachedTokens,
                cost: u.cost,
                serviceTier: u.serviceTier ?? null,
            },
        };
    } catch {
        return { clean }; // malformed sentinel — caller falls back to local estimates
    }
}

/**
 * Aggregate prompt-cache hit ratio across the last `last` assistant messages carrying real
 * (provider-reported, non-estimated) usage. Returns null when no real usage exists yet.
 */
export function cacheHitRatio(messages: Message[], last = 10): number | null {
    if (last <= 0) return null;
    const real = messages
        .filter(
            (m) =>
                m.role === 'assistant' &&
                !!m.usage &&
                !m.usage.estimated &&
                m.usage.promptTokens > 0
        )
        .slice(-last);
    if (real.length === 0) return null;

    let cachedSum = 0;
    let promptSum = 0;
    for (const m of real) {
        cachedSum += m.usage!.cachedTokens ?? 0;
        promptSum += m.usage!.promptTokens;
    }
    if (promptSum <= 0) return null;
    return cachedSum / promptSum;
}
