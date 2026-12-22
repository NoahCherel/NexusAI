import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createSafeSettingsStorage, SETTINGS_KEY, SETTINGS_VERSION } from '@/lib/settings-storage';
import type { APIPreset } from '@/types/preset';
import { DEFAULT_PRESETS } from '@/types/preset';
import type { RPEngine } from '@/types/engine';
import { IMMERSIVE_NEXUS_KEY, getEngineById } from '@/lib/ai/rp-engine';
import type { Provider } from '@/lib/ai/providers';
import { pushRecentModel, sameModel, type ModelRef } from '@/lib/model-list';
import {
    legacyReasoningSetting,
    type ModelReasoningInfo,
    type ReasoningSetting,
} from '@/lib/ai/reasoning-effort';

/** Monday of the current week (local time), as YYYY-MM-DD — the weekly-budget anchor. */
export function currentWeekStart(): string {
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

export interface ApiKeyConfig {
    provider: Provider;
    encryptedKey: string;
    isValid?: boolean;
}

export interface Persona {
    id: string;
    name: string;
    displayName?: string; // For UI demarcation
    bio: string;
    avatar?: string;
}

export interface CustomModel {
    id: string;
    name: string;
    modelId: string;
    provider: Provider;
    isFree: boolean;
    // undefined = list cached before reasoning metadata was stored
    reasoning?: ModelReasoningInfo | null;
}

// Default models available out of the box
export const DEFAULT_MODELS: CustomModel[] = [
    {
        id: 'openrouter-free',
        name: 'Gratuit (routeur OpenRouter)',
        modelId: 'openrouter/free',
        provider: 'openrouter',
        isFree: true,
    },
    {
        id: 'gemini-3-1-pro',
        name: 'Gemini 3.1 Pro',
        modelId: 'google/gemini-3.1-pro-preview',
        provider: 'openrouter',
        isFree: false,
    },
    {
        id: 'Gemini-3.8-flash',
        name: 'Gemini 3.8 Flash',
        modelId: 'google/gemini-3.8-flash',
        provider: 'openrouter',
        isFree: false,
    },
];

interface SettingsState {
    // API Keys (encrypted)
    apiKeys: ApiKeyConfig[];
    activeProvider: Provider;

    // Model settings
    activeModel: string;
    customModels: CustomModel[];
    // NanoGPT subscription models, fetched dynamically from the user's subscription
    // (GET /api/subscription/v1/models). Empty until a valid NanoGPT key is saved.
    nanogptModels: CustomModel[];
    /** Starred models, and the last ones used (most recent first): the AI panel's short list. */
    favoriteModels: ModelRef[];
    recentModels: ModelRef[];
    temperature: number;
    reasoningEffort: ReasoningSetting;
    // OpenRouter flex service tier (service_tier: 'flex'): half price, slower capacity on
    // the same live request. Unrelated to the Batch API, which a `:batch` model selects.
    useFlexTier: boolean;

    // User Personas
    personas: Persona[];
    activePersonaId: string | null;

    // API Presets
    presets: APIPreset[];
    activePresetId: string | null;

    // RP Engine — behavioral/writing layer, chosen independently of the API preset.
    activeEngineId: string | null; // null = off (legacy behaviour, no engine block)
    customEngines: RPEngine[]; // user-created engines (built-ins live as code constants)

    // UI Settings
    showThoughts: boolean;
    immersiveMode: boolean;
    lorebookAutoExtract: boolean;

    // Background AI routing
    // 'auto' = NanoGPT subscription quota when a key exists (better models), else free
    // OpenRouter rotation. Web-search tasks (canon retrieval) always stay on OpenRouter.
    backgroundProvider: 'auto' | 'nanogpt' | 'openrouter-free';
    backgroundModel: string | null; // OpenRouter background override (null = free model rotation)
    nanogptBackgroundModel: string | null; // NanoGPT background override (null = auto-pick from subscription)

    // RAG / Memory Settings
    enableHierarchicalSummaries: boolean;

    // Per-response <scratchpad> working memory. Costs output tokens on every reply and
    // invalidates prompt caching, so it's opt-in.
    enableScratchpad: boolean;
    // Per-message token/cost badge under assistant replies.
    showUsageBadge: boolean;
    // Weekly OpenRouter budget (USD). null = tracking off. Real accounted costs only.
    weeklyBudgetUsd: number | null;
    // Cumulated OpenRouter cost for the current week (rolls over on Monday).
    weeklySpend: { weekStart: string; cost: number };
    // Scene Mode (Troupe): AI narrator + one reply per on-stage character. Global gate;
    // each conversation opts in via its own 🎬 toggle.
    enableTroupeMode: boolean;
    // Max character turns per scene beat (the Director may pick fewer). 1..8.
    maxSceneSpeakers: number;
    // Directional relationship analyst (one background call per beat).
    enableRelationshipAnalyst: boolean;
    // Anti-stall detection + one-shot momentum nudge.
    enableMomentum: boolean;

    // Canon Codex (Arc + Casting + Director)
    // Master switch: when false, no canon/arc/casting injection happens at all.
    useCanonCodex: boolean;
    // When false, the web-fetch buttons (Peupler le casting, Plus de persos, Récupérer la
    // carte des arcs, Récupérer la fiche complète) are disabled. Useful for custom universes
    // where the user writes everything manually. Dossiers already in the DB are still injected.
    useCanonAutoFetch: boolean;
    // When false, Casting dossiers stay out of the prompt (cards that already describe their
    // cast in the description / lorebook). Arc, relationships and journal are unaffected.
    injectCanonDossiers: boolean;

    // Actions
    setApiKey: (config: ApiKeyConfig) => void;
    removeApiKey: (provider: string) => void;
    setActiveProvider: (provider: Provider) => void;
    setActiveModel: (model: string) => void;
    /** Provider and model change together: one without the other routes to the wrong API. */
    selectModel: (ref: ModelRef) => void;
    toggleFavoriteModel: (ref: ModelRef) => void;
    addCustomModel: (model: CustomModel) => void;
    removeCustomModel: (id: string) => void;
    setNanogptModels: (models: CustomModel[]) => void;
    setTemperature: (temp: number) => void;
    setReasoningEffort: (effort: ReasoningSetting) => void;
    setUseFlexTier: (enabled: boolean) => void;

    // Persona Actions
    addPersona: (persona: Persona) => void;
    updatePersona: (id: string, updates: Partial<Persona>) => void;
    deletePersona: (id: string) => void;
    setActivePersonaId: (id: string | null) => void;

    setShowThoughts: (show: boolean) => void;
    setImmersiveMode: (immersive: boolean) => void;
    setLorebookAutoExtract: (enabled: boolean) => void;
    setBackgroundProvider: (provider: 'auto' | 'nanogpt' | 'openrouter-free') => void;
    setBackgroundModel: (model: string | null) => void;
    setNanogptBackgroundModel: (model: string | null) => void;
    setEnableScratchpad: (enabled: boolean) => void;
    setShowUsageBadge: (enabled: boolean) => void;
    setWeeklyBudgetUsd: (usd: number | null) => void;
    addWeeklySpend: (cost: number) => void;
    setEnableTroupeMode: (enabled: boolean) => void;
    setMaxSceneSpeakers: (max: number) => void;
    setEnableRelationshipAnalyst: (enabled: boolean) => void;
    setEnableMomentum: (enabled: boolean) => void;
    setEnableHierarchicalSummaries: (enabled: boolean) => void;
    setUseCanonCodex: (enabled: boolean) => void;
    setUseCanonAutoFetch: (enabled: boolean) => void;
    setInjectCanonDossiers: (enabled: boolean) => void;

    // Preset Actions
    addPreset: (preset: APIPreset) => void;
    updatePreset: (id: string, updates: Partial<APIPreset>) => void;
    deletePreset: (id: string) => void;
    setActivePreset: (id: string | null) => void;
    getActivePreset: () => APIPreset | null;
    initializeDefaultPresets: () => void;

    // RP Engine Actions
    setActiveEngineId: (id: string | null) => void;
    addCustomEngine: (engine: RPEngine) => void;
    updateCustomEngine: (id: string, updates: Partial<RPEngine>) => void;
    deleteCustomEngine: (id: string) => void;
    getActiveEngine: () => RPEngine | null;
}

/**
 * Persisted-shape migrations. v1 briefly renamed the "Palier Flex" toggle to `useBatchMode`;
 * v2 restores `useFlexTier` (Flex and the Batch API are different products — a batch is
 * chosen by picking a `:batch` model, not by a toggle). A v1 store gets its value back; a
 * v0 store is already in the right shape.
 */
export function migrateSettings(persisted: unknown, version: number): unknown {
    if (!persisted || typeof persisted !== 'object') return persisted;
    const state = persisted as Record<string, unknown>;
    if (version < 2) {
        const restoreFlex = (obj: Record<string, unknown>) => {
            if ('useBatchMode' in obj) {
                if (obj.useFlexTier === undefined) obj.useFlexTier = obj.useBatchMode;
                delete obj.useBatchMode;
            }
        };
        restoreFlex(state);
        if (Array.isArray(state.presets)) {
            state.presets = state.presets.map((preset) => {
                if (!preset || typeof preset !== 'object') return preset;
                const copy = { ...(preset as Record<string, unknown>) };
                restoreFlex(copy);
                return copy;
            });
        }
    }
    if (version < 3) {
        // The "Anthropic" provider was removed: its key was checked against Anthropic but
        // sent to OpenRouter, so it never worked. Claude stays reachable through OpenRouter.
        if (state.activeProvider === 'anthropic') state.activeProvider = 'openrouter';
        if (Array.isArray(state.apiKeys)) {
            state.apiKeys = state.apiKeys.filter(
                (key) => (key as { provider?: string } | null)?.provider !== 'anthropic'
            );
        }
    }
    if (version < 4) {
        const migrateReasoning = (obj: Record<string, unknown>) => {
            if ('enableReasoning' in obj) {
                obj.reasoningEffort = legacyReasoningSetting(obj.enableReasoning) ?? 'auto';
                delete obj.enableReasoning;
            }
        };
        migrateReasoning(state);
        if (Array.isArray(state.presets)) {
            state.presets = state.presets.map((preset) => {
                if (!preset || typeof preset !== 'object') return preset;
                const copy = { ...(preset as Record<string, unknown>) };
                migrateReasoning(copy);
                return copy;
            });
        }
    }
    return state;
}

export const useSettingsStore = create<SettingsState>()(
    persist(
        (set, get) => ({
            // Default state
            apiKeys: [],
            activeProvider: 'openrouter',
            activeModel: 'openrouter/free',
            customModels: [],
            nanogptModels: [],
            favoriteModels: [],
            recentModels: [],
            temperature: 0.8,
            reasoningEffort: 'auto',
            useFlexTier: false,
            personas: [],
            activePersonaId: null,
            presets: [],
            activePresetId: null,
            activeEngineId: IMMERSIVE_NEXUS_KEY,
            customEngines: [],
            showThoughts: true,
            immersiveMode: false,
            lorebookAutoExtract: true,
            backgroundProvider: 'auto',
            backgroundModel: null,
            nanogptBackgroundModel: null,
            enableScratchpad: false,
            showUsageBadge: true,
            weeklyBudgetUsd: null,
            weeklySpend: { weekStart: '', cost: 0 },
            enableTroupeMode: true,
            maxSceneSpeakers: 5,
            enableRelationshipAnalyst: true,
            enableMomentum: true,
            enableHierarchicalSummaries: true,
            useCanonCodex: true,
            useCanonAutoFetch: true,
            injectCanonDossiers: true,

            // Actions
            setApiKey: (config) =>
                set((state) => ({
                    apiKeys: [
                        ...state.apiKeys.filter((k) => k.provider !== config.provider),
                        config,
                    ],
                })),

            removeApiKey: (provider) =>
                set((state) => ({
                    apiKeys: state.apiKeys.filter((k) => k.provider !== provider),
                })),

            setActiveProvider: (provider) => set({ activeProvider: provider }),
            setActiveModel: (model) => set({ activeModel: model }),
            selectModel: ({ provider, modelId }) =>
                set((state) => ({
                    activeProvider: provider,
                    activeModel: modelId,
                    recentModels: pushRecentModel(
                        state.recentModels,
                        { provider, modelId },
                        { provider: state.activeProvider, modelId: state.activeModel }
                    ),
                })),
            toggleFavoriteModel: ({ provider, modelId }) =>
                set((state) => ({
                    favoriteModels: state.favoriteModels.some((f) =>
                        sameModel(f, { provider, modelId })
                    )
                        ? state.favoriteModels.filter((f) => !sameModel(f, { provider, modelId }))
                        : [...state.favoriteModels, { provider, modelId }],
                })),

            addCustomModel: (model) =>
                set((state) => ({
                    customModels: [...state.customModels, model],
                })),
            removeCustomModel: (id) =>
                set((state) => ({
                    customModels: state.customModels.filter((m) => m.id !== id),
                })),
            setNanogptModels: (models) => set({ nanogptModels: models }),

            setTemperature: (temperature) => set({ temperature }),
            setReasoningEffort: (reasoningEffort) => set({ reasoningEffort }),
            setUseFlexTier: (useFlexTier) => set({ useFlexTier }),

            // Persona Actions
            addPersona: (persona) => set((state) => ({ personas: [...state.personas, persona] })),
            updatePersona: (id, updates) =>
                set((state) => ({
                    personas: state.personas.map((p) => (p.id === id ? { ...p, ...updates } : p)),
                })),
            deletePersona: (id) =>
                set((state) => ({
                    personas: state.personas.filter((p) => p.id !== id),
                    activePersonaId: state.activePersonaId === id ? null : state.activePersonaId,
                })),
            setActivePersonaId: (activePersonaId) => set({ activePersonaId }),

            setShowThoughts: (showThoughts) => set({ showThoughts }),
            setImmersiveMode: (immersiveMode) => set({ immersiveMode }),
            setLorebookAutoExtract: (lorebookAutoExtract) => set({ lorebookAutoExtract }),
            setBackgroundProvider: (backgroundProvider) => set({ backgroundProvider }),
            setBackgroundModel: (backgroundModel) => set({ backgroundModel }),
            setNanogptBackgroundModel: (nanogptBackgroundModel) => set({ nanogptBackgroundModel }),
            setEnableScratchpad: (enableScratchpad) => set({ enableScratchpad }),
            setShowUsageBadge: (showUsageBadge) => set({ showUsageBadge }),
            setWeeklyBudgetUsd: (weeklyBudgetUsd) => set({ weeklyBudgetUsd }),
            addWeeklySpend: (cost) =>
                set((state) => {
                    const week = currentWeekStart();
                    const prev = state.weeklySpend.weekStart === week ? state.weeklySpend.cost : 0;
                    return { weeklySpend: { weekStart: week, cost: prev + cost } };
                }),
            setEnableTroupeMode: (enableTroupeMode) => set({ enableTroupeMode }),
            setMaxSceneSpeakers: (maxSceneSpeakers) =>
                set({ maxSceneSpeakers: Math.max(1, Math.min(8, Math.round(maxSceneSpeakers))) }),
            setEnableRelationshipAnalyst: (enableRelationshipAnalyst) =>
                set({ enableRelationshipAnalyst }),
            setEnableMomentum: (enableMomentum) => set({ enableMomentum }),
            setEnableHierarchicalSummaries: (enableHierarchicalSummaries) =>
                set({ enableHierarchicalSummaries }),
            setUseCanonCodex: (useCanonCodex) => set({ useCanonCodex }),
            setUseCanonAutoFetch: (useCanonAutoFetch) => set({ useCanonAutoFetch }),
            setInjectCanonDossiers: (injectCanonDossiers) => set({ injectCanonDossiers }),

            // Preset Actions
            addPreset: (preset) =>
                set((state) => ({
                    presets: [...state.presets, preset],
                })),

            updatePreset: (id, updates) =>
                set((state) => ({
                    presets: state.presets.map((p) =>
                        p.id === id
                            ? // Editing a built-in marks it userModified so the reconciler
                              // never silently overwrites the user's changes on a version bump.
                              {
                                  ...p,
                                  ...updates,
                                  userModified: p.builtinKey ? true : p.userModified,
                              }
                            : p
                    ),
                })),

            deletePreset: (id) =>
                set((state) => ({
                    presets: state.presets.filter((p) => p.id !== id),
                    activePresetId: state.activePresetId === id ? null : state.activePresetId,
                })),

            setActivePreset: (activePresetId) => set({ activePresetId }),

            getActivePreset: () => {
                const state = get();
                if (!state.activePresetId) return null;
                return state.presets.find((p) => p.id === state.activePresetId) || null;
            },

            // Seeds built-in presets on first run, and on later runs reconciles by
            // stable `builtinKey`: back-fills the key onto legacy presets (id `default-N`,
            // no key) by name, then appends any built-in the user is missing — without
            // ever overwriting a preset the user has edited or touching their custom ones.
            initializeDefaultPresets: () =>
                set((state) => {
                    if (state.presets.length === 0) {
                        const seeded: APIPreset[] = DEFAULT_PRESETS.map((p, i) => ({
                            ...p,
                            id: `default-${i}`,
                            createdAt: new Date(),
                        }));
                        const balanced = seeded.find((p) => p.builtinKey === 'balanced');
                        return {
                            presets: seeded,
                            activePresetId: balanced?.id || seeded[0]?.id || null,
                        };
                    }

                    // Map the original seeded ids to stable keys (the order BEFORE "Immersive
                    // RP" was inserted), so a renamed preset still gets matched by id and isn't
                    // duplicated. Name is only a fallback for installs that lost the ids.
                    const idToKey: Record<string, string> = {
                        'default-0': 'balanced',
                        'default-1': 'creative',
                        'default-2': 'precise',
                    };
                    const nameToKey: Record<string, string> = {
                        Balanced: 'balanced',
                        Creative: 'creative',
                        Precise: 'precise',
                        'Immersive RP': 'immersive-rp',
                    };

                    let changed = false;
                    const reconciled = state.presets.map((p) => {
                        if (!p.builtinKey && p.isDefault) {
                            const key = idToKey[p.id] || nameToKey[p.name];
                            if (key) {
                                changed = true;
                                return { ...p, builtinKey: key, builtinVersion: 1 };
                            }
                        }
                        return p;
                    });

                    const existingKeys = new Set(
                        reconciled.map((p) => p.builtinKey).filter(Boolean)
                    );
                    const toAdd: APIPreset[] = DEFAULT_PRESETS.filter(
                        (d) => d.builtinKey && !existingKeys.has(d.builtinKey)
                    ).map((d) => ({
                        ...d,
                        id: `builtin-${d.builtinKey}`,
                        createdAt: new Date(),
                    }));

                    if (!changed && toAdd.length === 0) return {};
                    return { presets: [...reconciled, ...toAdd] };
                }),

            // RP Engine Actions
            setActiveEngineId: (activeEngineId) => set({ activeEngineId }),
            addCustomEngine: (engine) =>
                set((state) => ({ customEngines: [...state.customEngines, engine] })),
            updateCustomEngine: (id, updates) =>
                set((state) => ({
                    customEngines: state.customEngines.map((e) =>
                        e.id === id ? { ...e, ...updates } : e
                    ),
                })),
            deleteCustomEngine: (id) =>
                set((state) => ({
                    customEngines: state.customEngines.filter((e) => e.id !== id),
                    activeEngineId:
                        state.activeEngineId === id ? IMMERSIVE_NEXUS_KEY : state.activeEngineId,
                })),
            getActiveEngine: () => {
                const state = get();
                return getEngineById(state.activeEngineId, state.customEngines) || null;
            },
        }),
        {
            name: SETTINGS_KEY,
            storage: createJSONStorage(() => {
                if (typeof window === 'undefined') throw new Error('Browser storage only');
                return createSafeSettingsStorage(() => window.localStorage);
            }),
            // NOTE: everything persisted here is genuinely needed across reloads
            // (nanogptModels is only refetched when the key is saved) — no partialize.
            version: SETTINGS_VERSION,
            migrate: (persisted, version) => migrateSettings(persisted, version),
        }
    )
);
