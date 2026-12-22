import { describe, expect, it } from 'vitest';
import { isFormDirty } from '@/lib/form-dirty';

describe('isFormDirty', () => {
    it('returns false when initial and current values are identical', () => {
        const initial = { name: 'Hana', description: 'Un personnage' };
        const current = { name: 'Hana', description: 'Un personnage' };
        expect(isFormDirty(initial, current)).toBe(false);
    });

    it('returns true when any field value has changed', () => {
        const initial = { name: 'Hana', description: 'Un personnage' };
        const current = { name: 'Hana', description: 'Un personnage modifié' };
        expect(isFormDirty(initial, current)).toBe(true);
    });

    it('returns false when a value was changed and then restored to the initial value', () => {
        const initial = { name: 'Hana', bio: 'Initiale' };
        const edited = { ...initial, bio: 'Temporaire' };
        expect(isFormDirty(initial, edited)).toBe(true);

        const restored = { ...edited, bio: 'Initiale' };
        expect(isFormDirty(initial, restored)).toBe(false);
    });
});
