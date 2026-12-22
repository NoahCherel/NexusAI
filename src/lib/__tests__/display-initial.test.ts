import { describe, expect, it } from 'vitest';
import { displayInitial } from '@/lib/display-initial';

describe('displayInitial', () => {
    it('returns the uppercased first character of a regular name', () => {
        expect(displayInitial('akira')).toBe('A');
        expect(displayInitial('  hana  ')).toBe('H');
        expect(displayInitial('élodie')).toBe('É');
    });

    it('returns the default fallback when empty, whitespace, null, or undefined', () => {
        expect(displayInitial('')).toBe('?');
        expect(displayInitial('   ')).toBe('?');
        expect(displayInitial(undefined)).toBe('?');
        expect(displayInitial(null)).toBe('?');
    });

    it('supports a custom fallback', () => {
        expect(displayInitial('', 'U')).toBe('U');
        expect(displayInitial('   ', 'P')).toBe('P');
    });

    it('preserves full emoji code points instead of splitting surrogate pairs', () => {
        expect(displayInitial('🦊 Renard')).toBe('🦊');
        expect(displayInitial('  🌸 Sakura')).toBe('🌸');
    });
});
