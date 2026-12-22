'use client';
import { useSettingsStore } from '@/stores';
import { ModelSelector } from '@/components/chat/ModelSelector';
import { BUILTIN_ENGINES } from '@/lib/ai/rp-engine';

export function PresetSelect() {
    const { presets, activePresetId, setActivePreset } = useSettingsStore();
    return (
        <label className="block space-y-1">
            <span className="text-sm font-medium">Preset</span>
            <select
                className="w-full rounded-md border bg-background p-3"
                value={activePresetId || ''}
                onChange={(e) => setActivePreset(e.target.value)}
            >
                {!activePresetId && <option value="">Aucun preset</option>}
                {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                        {p.name}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** Model, preset and RP engine, for Settings. The chat uses `AiSheet`. */
export function ResponseControls() {
    const state = useSettingsStore();
    return (
        <div className="space-y-4 min-w-0">
            <div>
                <p className="text-sm text-muted-foreground mb-1">Modèle actif</p>
                <ModelSelector />
            </div>
            <PresetSelect />
            <label className="block space-y-1">
                <span className="text-sm font-medium">Moteur RP</span>
                <select
                    className="w-full rounded-md border bg-background p-3"
                    value={state.activeEngineId || ''}
                    onChange={(e) => state.setActiveEngineId(e.target.value || null)}
                >
                    <option value="">Désactivé</option>
                    {[...BUILTIN_ENGINES, ...state.customEngines].map((e) => (
                        <option key={e.id} value={e.id}>
                            {e.name}
                        </option>
                    ))}
                </select>
            </label>
        </div>
    );
}
