import type { LorebookEntry } from '@/types/character';

/**
 * Locate a lorebook entry inside a fresh list read from the store.
 * Background extraction can append or mutate entries while a confirmation dialog
 * is open, so we match by exact object reference first, then by title + content.
 */
export function findEntryIndex(list: readonly LorebookEntry[], target: LorebookEntry): number {
    const refIndex = list.indexOf(target);
    if (refIndex !== -1) return refIndex;

    const targetTitle = target.title ?? '';
    return list.findIndex(
        (entry) => (entry.title ?? '') === targetTitle && entry.content === target.content
    );
}
