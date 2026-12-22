import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterWithMemory } from '@/lib/db';
import { useCharacterStore } from '@/stores/character-store';

const db = vi.hoisted(() => ({ getAllCharacters: vi.fn() }));
vi.mock('@/lib/db', () => db);

describe('loadCharacters', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        useCharacterStore.setState(useCharacterStore.getInitialState(), true);
    });

    it('tells an unreadable database from an empty library, and recovers on retry', async () => {
        db.getAllCharacters.mockRejectedValueOnce(new Error('Connection to IndexedDB lost'));
        await useCharacterStore.getState().loadCharacters();
        expect(useCharacterStore.getState()).toMatchObject({ isLoading: false, loadFailed: true });

        db.getAllCharacters.mockResolvedValueOnce([{ id: 'c1' } as CharacterWithMemory]);
        await useCharacterStore.getState().loadCharacters();
        expect(useCharacterStore.getState()).toMatchObject({
            characters: [{ id: 'c1' }],
            loadFailed: false,
        });
    });

    it('does not report an empty library as a failure', async () => {
        db.getAllCharacters.mockResolvedValueOnce([]);
        await useCharacterStore.getState().loadCharacters();
        expect(useCharacterStore.getState()).toMatchObject({ characters: [], loadFailed: false });
    });
});
