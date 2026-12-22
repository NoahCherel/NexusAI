'use client';

import { Star } from 'lucide-react';
import { useSettingsStore, type CustomModel } from '@/stores/settings-store';
import { sameModel } from '@/lib/model-list';
import { cn } from '@/lib/utils';

export function ModelStar({ model }: { model: CustomModel }) {
    const isFavorite = useSettingsStore((s) => s.favoriteModels.some((f) => sameModel(f, model)));
    const toggleFavoriteModel = useSettingsStore((s) => s.toggleFavoriteModel);
    return (
        <button
            type="button"
            aria-pressed={isFavorite}
            aria-label={
                isFavorite
                    ? `Retirer ${model.name} des favoris`
                    : `Ajouter ${model.name} aux favoris`
            }
            onClick={() => toggleFavoriteModel(model)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-muted/60"
        >
            <Star
                className={cn(
                    'h-4 w-4',
                    isFavorite ? 'fill-yellow-500 text-yellow-500' : 'text-muted-foreground'
                )}
            />
        </button>
    );
}
