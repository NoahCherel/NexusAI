'use client';

/**
 * Client-side model metadata lookup (pricing + reasoning capabilities).
 * Shares one session-wide fetch of OpenRouter's public `/api/v1/models` list.
 */

import { useSettingsStore } from '@/stores/settings-store';
import { stripBatchSuffix } from '@/lib/ai/openrouter-batch';
import {
    clampReasoningEffort,
    normalizeOpenRouterReasoning,
    type ModelReasoningInfo,
    type ReasoningEffort,
    type ReasoningSetting,
} from '@/lib/ai/reasoning-effort';

export interface ModelPrice {
    prompt: number; // USD per token
    completion: number;
}

export interface OpenRouterCatalogEntry {
    price?: ModelPrice;
    reasoning: ModelReasoningInfo | null;
}

// Session-wide catalog cache (the models list is ~1MB; fetch once).
let catalogPromise: Promise<Map<string, OpenRouterCatalogEntry>> | null = null;

export function getOpenRouterCatalog(): Promise<Map<string, OpenRouterCatalogEntry>> {
    if (!catalogPromise) {
        // The reply awaits this lookup: a stalled download must not hold it forever.
        catalogPromise = fetch('https://openrouter.ai/api/v1/models', {
            signal: AbortSignal.timeout(10_000),
        })
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
            .then(
                (json: {
                    data?: {
                        id: string;
                        pricing?: { prompt?: string; completion?: string };
                        reasoning?: unknown;
                    }[];
                }) => {
                    const map = new Map<string, OpenRouterCatalogEntry>();
                    for (const m of json.data ?? []) {
                        if (!m.id) continue;
                        const prompt = Number(m.pricing?.prompt ?? NaN);
                        const completion = Number(m.pricing?.completion ?? NaN);
                        const entry: OpenRouterCatalogEntry = {
                            reasoning: normalizeOpenRouterReasoning(m.reasoning),
                        };
                        if (Number.isFinite(prompt) && Number.isFinite(completion)) {
                            entry.price = { prompt, completion };
                        }
                        map.set(m.id, entry);
                    }
                    return map;
                }
            )
            .catch((err) => {
                console.warn('[Catalog] OpenRouter models fetch failed:', err);
                catalogPromise = null; // allow a later retry
                return new Map<string, OpenRouterCatalogEntry>();
            });
    }
    return catalogPromise;
}

export async function getModelReasoningInfo(
    provider: string,
    modelId: string
): Promise<ModelReasoningInfo | null | undefined> {
    if (provider === 'openrouter') {
        const catalog = await getOpenRouterCatalog();
        if (catalog.size === 0) return undefined;
        const entry = catalog.get(modelId) ?? catalog.get(stripBatchSuffix(modelId));
        return entry ? entry.reasoning : undefined;
    }
    if (provider === 'nanogpt') {
        const model = useSettingsStore.getState().nanogptModels.find((m) => m.modelId === modelId);
        if (!model || model.reasoning === undefined) return undefined;
        return model.reasoning;
    }
    return null;
}

export async function resolveReasoningEffort(
    provider: string,
    modelId: string,
    wanted: ReasoningSetting
): Promise<ReasoningEffort | undefined> {
    if (wanted === 'auto') return undefined;
    return clampReasoningEffort(wanted, await getModelReasoningInfo(provider, modelId));
}
