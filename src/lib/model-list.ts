import type { Provider } from '@/lib/ai/providers';
import type { CustomModel } from '@/stores/settings-store';

/** A model is identified by the pair: NanoGPT and OpenRouter can share the same `modelId`. */
export interface ModelRef {
    provider: Provider;
    modelId: string;
}

export const RECENT_MODELS_LIMIT = 5;
export const QUICK_MODELS_LIMIT = 8;

export const sameModel = (a: ModelRef, b: ModelRef): boolean =>
    a.provider === b.provider && a.modelId === b.modelId;

/** Keep the first occurrence of each model. */
export function dedupeModels<T extends ModelRef>(models: readonly T[]): T[] {
    const seen = new Set<string>();
    return models.filter((m) => {
        const key = `${m.provider}\0${m.modelId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** Most recent first. The model being left is kept too, so going back takes one tap. */
export function pushRecentModel(
    recents: readonly ModelRef[],
    next: ModelRef,
    previous: ModelRef
): ModelRef[] {
    return dedupeModels([next, previous, ...recents])
        .slice(0, RECENT_MODELS_LIMIT)
        .map(({ provider, modelId }) => ({ provider, modelId }));
}

/**
 * Short list of the AI panel: favourites, then recent models, then the user's own models.
 * A reference whose model no longer exists (NanoGPT subscription changed) is skipped.
 */
export function buildQuickModels({
    all,
    favorites,
    recents,
    custom,
    active,
    limit = QUICK_MODELS_LIMIT,
}: {
    all: readonly CustomModel[];
    favorites: readonly ModelRef[];
    recents: readonly ModelRef[];
    custom: readonly CustomModel[];
    active: ModelRef;
    limit?: number;
}): CustomModel[] {
    const find = (ref: ModelRef) => all.find((m) => sameModel(m, ref));
    const known = [...favorites, ...recents].map(find).filter((m): m is CustomModel => !!m);
    const quick = dedupeModels([...known, ...custom]).slice(0, limit);

    const activeModel = find(active);
    if (activeModel && !quick.some((m) => sameModel(m, active))) {
        if (quick.length >= limit) quick.pop();
        quick.push(activeModel);
    }
    return quick;
}

export interface ModelGroup {
    id: 'favorites' | 'custom' | 'free' | 'premium' | 'nanogpt';
    title: string;
    models: CustomModel[];
    /** Hundreds of entries: closed until the user opens it or searches. */
    collapsed: boolean;
}

/** Full list, grouped. Each model appears once, in the first group that claims it. */
export function groupModels({
    all,
    custom,
    favorites,
    query,
}: {
    all: readonly CustomModel[];
    custom: readonly CustomModel[];
    favorites: readonly ModelRef[];
    query: string;
}): ModelGroup[] {
    const q = query.trim().toLowerCase();
    const groups: ModelGroup[] = [
        { id: 'favorites', title: 'Favoris', models: [], collapsed: false },
        { id: 'custom', title: 'Mes modèles', models: [], collapsed: false },
        { id: 'free', title: 'OpenRouter gratuits', models: [], collapsed: false },
        { id: 'premium', title: 'OpenRouter premium', models: [], collapsed: false },
        { id: 'nanogpt', title: 'NanoGPT', models: [], collapsed: !q },
    ];
    const [favoriteGroup, customGroup, freeGroup, premiumGroup, nanoGroup] = groups;

    for (const model of dedupeModels([...custom, ...all])) {
        if (q && !model.name.toLowerCase().includes(q) && !model.modelId.toLowerCase().includes(q))
            continue;
        if (favorites.some((f) => sameModel(f, model))) favoriteGroup.models.push(model);
        else if (custom.some((c) => sameModel(c, model))) customGroup.models.push(model);
        else if (model.provider === 'nanogpt') nanoGroup.models.push(model);
        else if (model.isFree) freeGroup.models.push(model);
        else premiumGroup.models.push(model);
    }
    return groups.filter((g) => g.models.length > 0);
}

/** Display name of the active model; its raw id when it is no longer listed anywhere. */
export function modelLabel(active: ModelRef, all: readonly CustomModel[]): string {
    return all.find((m) => sameModel(m, active))?.name ?? active.modelId;
}
