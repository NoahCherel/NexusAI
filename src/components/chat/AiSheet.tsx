'use client';

import { Check, ChevronRight } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ModelStar } from '@/components/chat/ModelStar';
import { PresetSelect } from '@/components/settings/ResponseControls';
import { ReasoningEffortControl } from '@/components/settings/ReasoningEffortControl';
import { useAllModels } from '@/hooks/useAllModels';
import { useSettingsStore } from '@/stores/settings-store';
import { buildQuickModels, sameModel } from '@/lib/model-list';
import { cn } from '@/lib/utils';

/** Phone panel: effort, short model list and preset. One tap applies the choice and closes. */
export function AiSheet({
    open,
    onOpenChange,
    onOpenAllModels,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onOpenAllModels: () => void;
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="mobile-picker max-sm:translate-x-0 max-sm:translate-y-0 flex max-w-md flex-col overflow-y-auto">
                <DialogTitle className="text-base">Modèle et effort</DialogTitle>
                <DialogDescription className="sr-only">
                    Choisissez l’effort de réflexion, le modèle et le preset.
                </DialogDescription>
                <div className="min-w-0 space-y-5">
                    <ReasoningEffortControl onChosen={() => onOpenChange(false)} />
                    <QuickModels
                        onChosen={() => onOpenChange(false)}
                        onOpenAllModels={onOpenAllModels}
                    />
                    <PresetSelect />
                </div>
            </DialogContent>
        </Dialog>
    );
}

function QuickModels({
    onChosen,
    onOpenAllModels,
}: {
    onChosen: () => void;
    onOpenAllModels: () => void;
}) {
    const { activeProvider, activeModel, favoriteModels, recentModels, customModels, selectModel } =
        useSettingsStore();
    const all = useAllModels();
    const active = { provider: activeProvider, modelId: activeModel };
    const quick = buildQuickModels({
        all,
        favorites: favoriteModels,
        recents: recentModels,
        custom: customModels,
        active,
    });

    return (
        <div className="space-y-2">
            <p className="text-sm font-medium">Modèle</p>
            <div className="divide-y divide-border/40 rounded-lg border border-border/60 bg-card/50">
                {quick.map((model) => {
                    const isActive = sameModel(model, active);
                    return (
                        <div
                            key={`${model.provider}-${model.modelId}`}
                            className="flex items-center"
                        >
                            <button
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => {
                                    selectModel(model);
                                    onChosen();
                                }}
                                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left"
                            >
                                <span className="min-w-0 flex-1">
                                    <span
                                        className={cn(
                                            'block truncate text-sm',
                                            isActive && 'font-semibold text-primary'
                                        )}
                                    >
                                        {model.name}
                                    </span>
                                    <span className="block text-[11px] text-muted-foreground">
                                        {model.provider === 'nanogpt' ? 'NanoGPT' : 'OpenRouter'}
                                    </span>
                                </span>
                                {isActive && <Check className="h-4 w-4 shrink-0 text-primary" />}
                            </button>
                            <ModelStar model={model} />
                        </div>
                    );
                })}
                <button
                    type="button"
                    onClick={onOpenAllModels}
                    className="flex min-h-11 w-full items-center justify-between px-3 text-left text-sm"
                >
                    Tous les modèles…
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </button>
            </div>
        </div>
    );
}
