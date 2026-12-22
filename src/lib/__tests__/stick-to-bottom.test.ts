import { describe, expect, it } from 'vitest';
import { nextStick } from '@/lib/stick-to-bottom';

describe('nextStick', () => {
    it('lets go as soon as the reader scrolls up, even by 10 px', () => {
        expect(nextStick(true, { scrollTop: 990, lastScrollTop: 1000, distance: 10 })).toBe(false);
    });

    it('keeps following while the text grows without a gesture', () => {
        expect(nextStick(true, { scrollTop: 1000, lastScrollTop: 1000, distance: 300 })).toBe(true);
    });

    it('does not start following on its own far from the bottom', () => {
        expect(nextStick(false, { scrollTop: 600, lastScrollTop: 500, distance: 400 })).toBe(false);
    });

    it('follows again once the reader is back near the bottom', () => {
        expect(nextStick(false, { scrollTop: 980, lastScrollTop: 900, distance: 20 })).toBe(true);
    });

    it('survives the end of the iOS bounce and content that shrinks', () => {
        expect(nextStick(true, { scrollTop: 1000, lastScrollTop: 1012, distance: 0 })).toBe(true);
        expect(nextStick(true, { scrollTop: 1005, lastScrollTop: 1012, distance: -5 })).toBe(true);
        expect(nextStick(true, { scrollTop: 700, lastScrollTop: 1000, distance: 0 })).toBe(true);
    });
});
