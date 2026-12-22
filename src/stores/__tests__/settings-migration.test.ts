import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_KEY } from '@/lib/settings-storage';
import { migrateSettings, useSettingsStore } from '@/stores/settings-store';

describe('settings persistence migrations', () => {
    it('restores the Flex toggle from the short-lived batch rename, on the root and on presets', () => {
        const migrated = migrateSettings(
            {
                useBatchMode: true,
                presets: [
                    { id: 'a', name: 'A', useBatchMode: true },
                    { id: 'b', name: 'B', useBatchMode: false },
                    { id: 'c', name: 'C' },
                ],
            },
            1
        ) as Record<string, unknown>;

        expect(migrated.useFlexTier).toBe(true);
        expect(migrated).not.toHaveProperty('useBatchMode');
        expect(migrated.presets).toEqual([
            { id: 'a', name: 'A', useFlexTier: true },
            { id: 'b', name: 'B', useFlexTier: false },
            { id: 'c', name: 'C' },
        ]);
    });

    it('leaves a v0 store (already on useFlexTier) and a v2 store alone', () => {
        const v0 = { useFlexTier: true, presets: [{ id: 'a', useFlexTier: true }] };
        expect(migrateSettings(structuredClone(v0), 0)).toEqual(v0);
        const v2 = { useFlexTier: false, presets: [] };
        expect(migrateSettings(structuredClone(v2), 2)).toEqual(v2);
    });

    it('drops the removed Anthropic provider (v2 → v3)', () => {
        const migrated = migrateSettings(
            {
                activeProvider: 'anthropic',
                apiKeys: [
                    { provider: 'anthropic', encryptedKey: 'a' },
                    { provider: 'openrouter', encryptedKey: 'o' },
                ],
            },
            2
        ) as Record<string, unknown>;
        expect(migrated.activeProvider).toBe('openrouter');
        expect(migrated.apiKeys).toEqual([{ provider: 'openrouter', encryptedKey: 'o' }]);
    });

    it('defaults the flex tier to off', () => {
        expect(useSettingsStore.getInitialState().useFlexTier).toBe(false);
    });

    it('loads a v4 store saved before favourites existed with empty lists', async () => {
        const rows = new Map([
            [SETTINGS_KEY, JSON.stringify({ version: 4, state: { activeModel: 'x/y' } })],
        ]);
        const storage = {
            getItem: (key: string) => rows.get(key) ?? null,
            setItem: (key: string, value: string) => void rows.set(key, value),
            removeItem: (key: string) => void rows.delete(key),
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        vi.resetModules();
        const { useSettingsStore: reloaded } = await import('@/stores/settings-store');
        vi.unstubAllGlobals();
        expect(reloaded.getState()).toMatchObject({
            activeModel: 'x/y',
            favoriteModels: [],
            recentModels: [],
        });
    });
});
