/**
 * Should the message list keep following the reply being written?
 * The gesture comes first: text arrives ~20 times a second, so a finger scrolling up slowly
 * would otherwise be pulled back down between two moves.
 */
export function nextStick(
    prev: boolean,
    { scrollTop, lastScrollTop, distance }: ScrollReading
): boolean {
    if (scrollTop < lastScrollTop && distance > 1) return false;
    if (distance < 40) return true;
    return prev;
}

export interface ScrollReading {
    scrollTop: number;
    lastScrollTop: number;
    /** Pixels left below the visible area; ≤ 0 at the bottom (iOS overscroll goes negative). */
    distance: number;
}
