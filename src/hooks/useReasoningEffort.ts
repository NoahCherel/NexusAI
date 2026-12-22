'use client';

import { useEffect, useState } from 'react';
import { useSettingsStore } from '@/stores/settings-store';
import { getModelReasoningInfo } from '@/lib/ai/model-catalog';
import {
    clampReasoningEffort,
    effortOptions,
    type ModelReasoningInfo,
    type ReasoningEffort,
    type ReasoningSetting,
} from '@/lib/ai/reasoning-effort';

export const REASONING_LABELS: Record<ReasoningSetting, string> = {
    auto: 'Défaut du modèle',
    none: 'Désactivé',
    minimal: 'Minimal',
    low: 'Bas',
    medium: 'Moyen',
    high: 'Élevé',
    xhigh: 'Très élevé',
    max: 'Maximum',
};

export interface ReasoningEffortControls {
    value: ReasoningSetting;
    /** Writes where the current value comes from: the preset when it sets one, else globally. */
    setValue: (effort: ReasoningSetting) => void;
    source: 'preset' | 'global';
    /** Levels the active model accepts (every level but « Désactivé » while unknown). */
    options: ReasoningSetting[];
    note: { text: string; warning?: boolean } | null;
    /** Level actually sent for the active model; undefined = the model's own default. */
    resolved: ReasoningEffort | undefined;
    /** The model's metadata has been looked up (it may still be unavailable). */
    loaded: boolean;
}

/**
 * Reasoning effort of the active model, shared by the preset editor and the AI panel.
 * `lookupAuto: false` skips the model-list request while the setting is « Défaut du modèle ».
 */
export function useReasoningEffort({ lookupAuto = true } = {}): ReasoningEffortControls {
    const {
        activeProvider,
        activeModel,
        nanogptModels,
        presets,
        activePresetId,
        updatePreset,
        reasoningEffort: globalEffort,
        setReasoningEffort,
    } = useSettingsStore();

    const preset = presets.find((p) => p.id === activePresetId);
    const fromPreset = preset?.reasoningEffort !== undefined;
    const value: ReasoningSetting = preset?.reasoningEffort ?? globalEffort;
    const setValue = (effort: ReasoningSetting) =>
        preset && fromPreset
            ? updatePreset(preset.id, { reasoningEffort: effort })
            : setReasoningEffort(effort);

    const modelKey = `${activeProvider}\0${activeModel}`;
    const [lookup, setLookup] = useState<{
        key: string;
        info: ModelReasoningInfo | null | undefined;
    } | null>(null);
    const skipLookup = value === 'auto' && !lookupAuto;

    useEffect(() => {
        if (skipLookup) return;
        let cancelled = false;
        void getModelReasoningInfo(activeProvider, activeModel).then((info) => {
            if (!cancelled) setLookup({ key: modelKey, info });
        });
        return () => {
            cancelled = true;
        };
    }, [activeProvider, activeModel, nanogptModels, modelKey, skipLookup]);

    // A lookup for the previous model must not describe the new one.
    const current = lookup?.key === modelKey ? lookup : null;
    const resolved = current ? clampReasoningEffort(value, current.info) : undefined;

    let note: ReasoningEffortControls['note'] = null;
    if (activeProvider === 'openai') {
        note = { text: 'Inactif avec le fournisseur actuel', warning: true };
    } else if (current?.info === null) {
        note = { text: 'Modèle actif : ne gère pas le raisonnement' };
    } else if (value === 'auto') {
        note = { text: 'Modèle actif : réglage par défaut du modèle' };
    } else if (current) {
        if (resolved === undefined && current.info === undefined) {
            note = {
                text: 'Modèle actif : informations indisponibles, « Désactivé » laisse le réglage par défaut du modèle',
            };
        } else if (resolved === undefined) {
            note = {
                text: 'Modèle actif : ne peut pas désactiver sa réflexion, réglage par défaut du modèle',
            };
        } else {
            const adjusted = resolved !== value ? ' (ajusté)' : '';
            note = { text: `Modèle actif : ${REASONING_LABELS[resolved]}${adjusted}` };
        }
    }

    return {
        value,
        setValue,
        source: fromPreset ? 'preset' : 'global',
        options: effortOptions(current?.info, value),
        note,
        resolved,
        loaded: current !== null,
    };
}
