import { describe, expect, it } from 'vitest';
import { resolveFolderName } from '@/lib/character-folders';

describe('resolveFolderName', () => {
    it.each([
        ['', undefined],
        ['   ', undefined],
        [' école ', 'École'],
        ['École', 'École'],
        ['  Pirates ', 'Pirates'],
    ])('« %s » → %s', (name, expected) => {
        expect(resolveFolderName(name, ['École', 'Amis'])).toBe(expected);
    });
});
