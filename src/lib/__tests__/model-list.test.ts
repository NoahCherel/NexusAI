import { beforeEach, describe, expect, it } from 'vitest';
import { buildQuickModels, groupModels, modelLabel, pushRecentModel } from '@/lib/model-list';
import { useSettingsStore, type CustomModel } from '@/stores/settings-store';

const model = (
    provider: CustomModel['provider'],
    modelId: string,
    name = modelId,
    isFree = false
): CustomModel => ({ id: `${provider}-${modelId}`, provider, modelId, name, isFree });

const nano = Array.from({ length: 300 }, (_, i) => model('nanogpt', `nano/${i}`, `Nano ${i}`));
const mine = model('openrouter', 'me/mine', 'Le mien');
const free = model('openrouter', 'free/one', 'Gratuit', true);
const premium = model('openrouter', 'openai/gpt', 'GPT');
const nanoTwin = model('nanogpt', 'openai/gpt', 'GPT (abonnement)');
const all = [mine, free, premium, nanoTwin, ...nano];

describe('buildQuickModels', () => {
    it('treats the same modelId on two providers as two models', () => {
        const quick = buildQuickModels({
            all,
            favorites: [{ provider: 'nanogpt', modelId: 'openai/gpt' }],
            recents: [{ provider: 'openrouter', modelId: 'openai/gpt' }],
            custom: [],
            active: premium,
        });
        expect(quick.map((m) => m.name)).toEqual(['GPT (abonnement)', 'GPT']);
    });

    it('offers a custom model with no favourite and no recent model', () => {
        const quick = buildQuickModels({
            all,
            favorites: [],
            recents: [],
            custom: [mine],
            active: free,
        });
        expect(quick.map((m) => m.name)).toEqual(['Le mien', 'Gratuit']);
    });

    it('skips a favourite that left the subscription', () => {
        const quick = buildQuickModels({
            all,
            favorites: [{ provider: 'nanogpt', modelId: 'gone' }],
            recents: [],
            custom: [],
            active: { provider: 'nanogpt', modelId: 'gone' },
        });
        expect(quick).toEqual([]);
    });

    it('caps the list but always keeps the active model', () => {
        const quick = buildQuickModels({
            all,
            favorites: nano.slice(0, 12),
            recents: [],
            custom: [mine],
            active: premium,
            limit: 8,
        });
        expect(quick).toHaveLength(8);
        expect(quick.at(-1)).toBe(premium);
    });
});

describe('groupModels', () => {
    it('orders the groups, lists each model once and closes NanoGPT', () => {
        const groups = groupModels({ all, custom: [mine], favorites: [nano[4]], query: '' });
        expect(groups.map((g) => [g.id, g.models.length, g.collapsed])).toEqual([
            ['favorites', 1, false],
            ['custom', 1, false],
            ['free', 1, false],
            ['premium', 1, false],
            ['nanogpt', 300, true],
        ]);
    });

    it('opens and filters NanoGPT while searching, by name or id', () => {
        const groups = groupModels({ all, custom: [mine], favorites: [], query: ' nano 29' });
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({ id: 'nanogpt', collapsed: false });
        expect(groups[0].models).toHaveLength(11);
        expect(groupModels({ all, custom: [], favorites: [], query: 'ME/MI' })[0].models).toEqual([
            mine,
        ]);
    });
});

describe('modelLabel', () => {
    it('falls back to the raw id when the model is no longer listed', () => {
        expect(modelLabel(nanoTwin, all)).toBe('GPT (abonnement)');
        expect(modelLabel({ provider: 'nanogpt', modelId: 'gone/x' }, all)).toBe('gone/x');
    });
});

describe('model selection in the settings store', () => {
    beforeEach(() => {
        useSettingsStore.setState(useSettingsStore.getInitialState(), true);
    });

    it('sets provider and model together and remembers the model being left', () => {
        useSettingsStore.getState().selectModel(nanoTwin);
        const state = useSettingsStore.getState();
        expect([state.activeProvider, state.activeModel]).toEqual(['nanogpt', 'openai/gpt']);
        expect(state.recentModels).toEqual([
            { provider: 'nanogpt', modelId: 'openai/gpt' },
            { provider: 'openrouter', modelId: 'openrouter/free' },
        ]);
    });

    it('keeps five recent models without duplicates', () => {
        let recents = pushRecentModel([], nano[0], nano[1]);
        for (const m of nano.slice(2, 8)) recents = pushRecentModel(recents, m, recents[0]);
        expect(recents.map((r) => r.modelId)).toEqual([
            'nano/7',
            'nano/6',
            'nano/5',
            'nano/4',
            'nano/3',
        ]);
    });

    it('toggles a favourite', () => {
        const { toggleFavoriteModel } = useSettingsStore.getState();
        toggleFavoriteModel(mine);
        expect(useSettingsStore.getState().favoriteModels).toEqual([
            { provider: 'openrouter', modelId: 'me/mine' },
        ]);
        toggleFavoriteModel(mine);
        expect(useSettingsStore.getState().favoriteModels).toEqual([]);
    });
});
