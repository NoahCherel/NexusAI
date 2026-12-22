'use client';

import { useMemo } from 'react';
import { DEFAULT_MODELS, useSettingsStore, type CustomModel } from '@/stores/settings-store';

/** Every selectable model. The user's own entries come first, so their names win. */
export function useAllModels(): CustomModel[] {
    const customModels = useSettingsStore((s) => s.customModels);
    const nanogptModels = useSettingsStore((s) => s.nanogptModels);
    return useMemo(
        () => [...customModels, ...DEFAULT_MODELS, ...nanogptModels],
        [customModels, nanogptModels]
    );
}
