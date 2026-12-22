import { describe, expect, it } from 'vitest';
import { buildSummaryTree, type SummaryNode } from '@/lib/summary-tree';
import type { MemorySummary } from '@/types/rag';

const summary = (
    id: string,
    level: 0 | 1 | 2,
    range: [number, number],
    childIds: string[] = []
): MemorySummary => ({
    id,
    conversationId: 'c',
    level,
    messageRange: range,
    content: id,
    keyFacts: [],
    childIds,
    createdAt: range[1],
});
const fragments = Array.from({ length: 15 }, (_, i) => summary(`f${i}`, 0, [i * 10, (i + 1) * 10]));
const sections = [0, 1, 2].map((i) =>
    summary(
        `s${i}`,
        1,
        [i * 50, (i + 1) * 50],
        fragments.slice(i * 5, i * 5 + 5).map((f) => f.id)
    )
);
const arc = summary('arc', 2, [0, 150], ['s0', 's1', 's2']);
const flatten = (nodes: SummaryNode[]): string[] =>
    nodes.flatMap((n) => [n.summary.id, ...flatten(n.children)]);

describe('buildSummaryTree', () => {
    it('folds 1 arc, 3 sections and 15 fragments into one root, newest first', () => {
        const tree = buildSummaryTree([...fragments, ...sections, arc]);
        expect(tree.map((n) => n.summary.id)).toEqual(['arc']);
        expect(tree[0].children.map((n) => n.summary.id)).toEqual(['s2', 's1', 's0']);
        expect(tree[0].children[0].children[0].summary.id).toBe('f14');
    });

    it('keeps a fragment not grouped yet at the top', () => {
        const recent = summary('f15', 0, [150, 160]);
        const tree = buildSummaryTree([...fragments, ...sections, arc, recent]);
        expect(tree.map((n) => n.summary.id)).toEqual(['f15', 'arc']);
    });

    it('shows the sections again once their arc is deleted', () => {
        const tree = buildSummaryTree([...fragments, ...sections]);
        expect(tree.map((n) => n.summary.id)).toEqual(['s2', 's1', 's0']);
    });

    it('never loses nor repeats a summary, even with odd links', () => {
        const all = [
            ...fragments,
            ...sections,
            arc,
            summary('twin', 1, [0, 50], ['f0', 'missing', 'twin', 'arc']),
        ];
        expect(flatten(buildSummaryTree(all)).sort()).toEqual(all.map((s) => s.id).sort());
    });
});
