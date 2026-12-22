import { describe, expect, it } from 'vitest';
import { findEntryIndex } from '@/lib/lorebook-entry-index';
import type { LorebookEntry } from '@/types/character';

function makeEntry(title: string, content: string, keys: string[] = []): LorebookEntry {
    return {
        title,
        content,
        keys,
        enabled: true,
        priority: 10,
    };
}

describe('findEntryIndex', () => {
    it('finds the exact object reference first even when duplicates exist', () => {
        const first = makeEntry('Auberge', 'Un lieu chaud');
        const second = makeEntry('Auberge', 'Un lieu chaud');
        const list = [first, second];

        expect(findEntryIndex(list, second)).toBe(1);
        expect(findEntryIndex(list, first)).toBe(0);
    });

    it('falls back to matching title and content when the list was cloned', () => {
        const a = makeEntry('Tour', 'Haute tour');
        const b = makeEntry('Port', 'Bateaux');
        const clonedB = { ...b };

        expect(findEntryIndex([a, b], clonedB)).toBe(1);
    });

    it('treats missing title and empty string title as equivalent', () => {
        const entry: LorebookEntry = {
            keys: ['x'],
            content: 'Sans titre',
            enabled: true,
            priority: 10,
        };
        const copy: LorebookEntry = {
            title: '',
            keys: ['x'],
            content: 'Sans titre',
            enabled: true,
            priority: 10,
        };

        expect(findEntryIndex([entry], copy)).toBe(0);
    });

    it('returns -1 when title or content changed in the background', () => {
        const original = makeEntry('Auberge', 'Ancien texte');
        const updated = makeEntry('Auberge', 'Nouveau texte');

        expect(findEntryIndex([updated], original)).toBe(-1);
        expect(findEntryIndex([], original)).toBe(-1);
    });
});
