/**
 * Return the first visible character (grapheme cluster / code point) of a name,
 * uppercased for avatar fallbacks. Never splits UTF-16 surrogate pairs and never
 * throws on empty, blank, or missing names.
 */
export function displayInitial(name: string | null | undefined, fallback = '?'): string {
    const trimmed = name?.trim();
    if (!trimmed) return fallback;

    let first: string | undefined;
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        const next = segmenter.segment(trimmed)[Symbol.iterator]().next();
        if (!next.done) first = next.value.segment;
    }

    if (!first) {
        first = Array.from(trimmed)[0];
    }

    return first ? first.toUpperCase() : fallback;
}
