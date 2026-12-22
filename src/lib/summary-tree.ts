import type { MemorySummary } from '@/types/rag';

export interface SummaryNode {
    summary: MemorySummary;
    children: SummaryNode[];
}

const newestFirst = (a: MemorySummary, b: MemorySummary) =>
    b.messageRange[1] - a.messageRange[1] || b.createdAt - a.createdAt;

/**
 * Arrange the Chronicle for reading: each Arc holds its Sections, each Section its Fragments.
 * Whatever no parent claims stays at the top, so nothing is ever hidden. Display only.
 */
export function buildSummaryTree(summaries: readonly MemorySummary[]): SummaryNode[] {
    const sorted = [...summaries].sort(newestFirst);
    const byId = new Map(sorted.map((s) => [s.id, s]));
    const parentOf = new Map<string, string>();
    for (const parent of sorted)
        for (const childId of parent.childIds) {
            const child = byId.get(childId);
            // First parent wins; a child is always one level down or more (no cycle).
            if (child && child.level < parent.level && !parentOf.has(childId))
                parentOf.set(childId, parent.id);
        }
    const build = (parentId: string | undefined): SummaryNode[] =>
        sorted
            .filter((s) => parentOf.get(s.id) === parentId)
            .map((summary) => ({ summary, children: build(summary.id) }));
    return build(undefined);
}
