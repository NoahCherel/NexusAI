import { describe, expect, it } from 'vitest';
import { CHARACTER_AVATAR, fitWithin, PERSONA_AVATAR } from '@/lib/image-file';
import { createSafeSettingsStorage, SETTINGS_KEY, SETTINGS_VERSION } from '@/lib/settings-storage';

describe('fitWithin', () => {
    it('shrinks to the longest side and never enlarges', () => {
        expect(fitWithin(4000, 3000, 256)).toEqual({ width: 256, height: 192 });
        expect(fitWithin(3000, 4000, CHARACTER_AVATAR.max)).toEqual({ width: 576, height: 768 });
        expect(fitWithin(100, 80, 256)).toEqual({ width: 100, height: 80 });
        expect(fitWithin(10_000, 1, 100)).toEqual({ width: 100, height: 1 });
    });
});

describe('PERSONA_AVATAR', () => {
    it('leaves room for 20 personas with a photo, history included', () => {
        const entries = new Map<string, string>();
        const storage = createSafeSettingsStorage(
            () =>
                ({
                    getItem: (key: string) => entries.get(key) ?? null,
                    setItem: (key: string, value: string) => void entries.set(key, value),
                    removeItem: (key: string) => void entries.delete(key),
                }) as unknown as Storage
        );
        storage.getItem(SETTINGS_KEY);
        const avatar = 'data:image/jpeg;base64,'.padEnd(PERSONA_AVATAR.maxChars, 'A');
        for (let version = 0; version < 8; version++) {
            const personas = Array.from({ length: 20 }, (_, i) => ({
                id: `p${i}`,
                name: `Persona ${i} v${version}`,
                avatar,
            }));
            storage.setItem(
                SETTINGS_KEY,
                JSON.stringify({ state: { personas }, version: SETTINGS_VERSION })
            );
        }
        const total = [...entries.values()].reduce((sum, value) => sum + value.length, 0);
        expect(entries.size).toBeGreaterThan(1); // the history is really there
        expect(total).toBeGreaterThan(1_000_000);
        expect(total).toBeLessThan(2_000_000);
    });
});
