import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MemorySummary } from '@/types/rag';
import { countTokens } from '@/lib/tokenizer';

vi.mock('@/lib/db', () => ({
    getSummariesByConversation: vi.fn(),
    saveSummary: vi.fn(),
}));

import { getSummariesByConversation } from '@/lib/db';
import { buildChronicle, selectRecallFacts } from '@/lib/ai/hierarchical-summarizer';

const mockedGet = vi.mocked(getSummariesByConversation);

let seq = 0;
function summary(
    level: 0 | 1 | 2,
    range: [number, number],
    content: string,
    extra: Partial<MemorySummary> = {}
): MemorySummary {
    return {
        id: extra.id ?? `s${level}-${range[0]}-${++seq}`,
        conversationId: 'conv-1',
        level,
        messageRange: range,
        content,
        keyFacts: [],
        childIds: [],
        createdAt: seq,
        ...extra,
    };
}

/** Text of a believable size for the level (Arcs ~250-350 words, Sections ~150-250). */
const prose = (label: string, words: number) =>
    `${label}. ` + `récit détaillé de la scène `.repeat(words / 5);

/** Arc 1 over messages 1-150, with its three Sections and fifteen Fragments underneath. */
function fullPyramid(): MemorySummary[] {
    const arc = summary(2, [0, 150], prose('ARC-TEXT', 300), { id: 'arc-1' });
    const sections = [
        summary(1, [0, 50], prose('SECTION-A', 200), { id: 'sec-a' }),
        summary(1, [50, 100], prose('SECTION-B', 200), { id: 'sec-b' }),
        summary(1, [100, 150], prose('SECTION-C', 200), { id: 'sec-c' }),
    ];
    const fragments = Array.from({ length: 15 }, (_, i) =>
        summary(0, [i * 10, (i + 1) * 10], prose(`FRAG-${i}`, 60))
    );
    return [arc, ...sections, ...fragments];
}

describe('buildChronicle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        seq = 0;
    });

    it('returns nothing while the verbatim window still holds everything', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        const r = await buildChronicle('conv-1', 5000, 0, undefined);
        expect(r.text).toBe('');
        expect(r.stats.arcs).toBe(0);
    });

    it('renders the pyramid AS a pyramid: preamble, nesting, 1-based inclusive ranges', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        const r = await buildChronicle('conv-1', 20_000, 200, undefined);

        // The preamble is what tells the model the levels are the same events at two zooms.
        expect(r.text).toContain('[CHRONICLE');
        expect(r.text).toContain('OVERLAP');
        expect(r.text).toContain('NEVER treat an Arc and');

        // Stored range [0,150] is 0-based, end-exclusive → "messages 1-150" for the model.
        expect(r.text).toContain('■ ARC 1 — messages 1-150');
        expect(r.text).toContain('▸ Section 1 — messages 1-50');
        expect(r.text).toContain('▸ Section 2 — messages 51-100');
        expect(r.text).toContain('▸ Section 3 — messages 101-150');

        // Sections are nested under their Arc, i.e. they come after it in the text.
        expect(r.text.indexOf('■ ARC 1')).toBeLessThan(r.text.indexOf('▸ Section 1'));
        expect(r.stats.arcs).toBe(1);
        expect(r.stats.sections).toBe(3);
    });

    it('never re-injects Fragments already covered by a Section', async () => {
        // The old two-hop childIds lookup reported "uncovered" whenever the intermediate
        // Section was filtered out, and emitted the Arc PLUS its own Fragments.
        mockedGet.mockResolvedValue(fullPyramid());
        const r = await buildChronicle('conv-1', 20_000, 200, undefined);

        expect(r.stats.fragments).toBe(0);
        expect(r.text).not.toContain('FRAG-0');
        expect(r.text).not.toContain('Recent fragments');
    });

    it('bridges the gap between the last Section and the verbatim window', async () => {
        // Sections stop at 150; messages 150-180 are only covered by Fragments.
        const pyramid = fullPyramid();
        const trailing = [
            summary(0, [150, 160], prose('BRIDGE-A', 60)),
            summary(0, [160, 170], prose('BRIDGE-B', 60)),
        ];
        mockedGet.mockResolvedValue([...pyramid, ...trailing]);

        const r = await buildChronicle('conv-1', 20_000, 175, undefined);

        expect(r.stats.fragments).toBe(2);
        expect(r.text).toContain('▸ Recent fragments — messages 151-170');
        expect(r.text).toContain('BRIDGE-A');
        expect(r.text).toContain('BRIDGE-B');
    });

    it('drops the OLDEST Sections first and says so, rather than leaving a hole', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        // Enough for the Arc and roughly one Section.
        const r = await buildChronicle('conv-1', 900, 200, undefined);

        expect(r.stats.omittedSections).toBeGreaterThan(0);
        expect(r.text).toContain('(this period is covered by the Arc above)');
        // The Arc survives — it is the spine.
        expect(r.text).toContain('■ ARC 1');
        // The most recent Section is the one kept.
        if (r.stats.sections > 0) expect(r.text).toContain('SECTION-C');
    });

    it('marks a Section that still overlaps the live window', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        // Cut at 120: Section 3 ([100,150]) straddles the boundary.
        const r = await buildChronicle('conv-1', 20_000, 120, undefined);
        expect(r.text).toContain('also appears in full above');
    });

    it('never exceeds its budget, at any budget', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        for (const budget of [80, 200, 500, 900, 1500, 3000, 8000]) {
            const r = await buildChronicle('conv-1', budget, 200, undefined);
            expect(countTokens(r.text)).toBeLessThanOrEqual(budget);
        }
    });

    it('reports messages evicted without ever being summarized', async () => {
        // Fragments only reach message 150, but 190 messages have left the window.
        mockedGet.mockResolvedValue(fullPyramid());
        const r = await buildChronicle('conv-1', 20_000, 190, undefined);
        expect(r.stats.uncoveredEvictedMessages).toBe(40);
    });

    it('reports no gap when the summaries have kept up', async () => {
        mockedGet.mockResolvedValue(fullPyramid());
        const r = await buildChronicle('conv-1', 20_000, 120, undefined);
        expect(r.stats.uncoveredEvictedMessages).toBe(0);
    });

    it('drops summaries from abandoned branches, keeping legacy ones', async () => {
        const mine = summary(1, [0, 50], prose('MINE', 100), { branchPath: ['m1', 'm2'] });
        const other = summary(1, [50, 100], prose('OTHER', 100), { branchPath: ['x9'] });
        const legacy = summary(1, [100, 150], prose('LEGACY', 100));
        mockedGet.mockResolvedValue([mine, other, legacy]);

        const r = await buildChronicle('conv-1', 20_000, 200, ['m1', 'm2', 'm3']);

        expect(r.text).toContain('MINE');
        expect(r.text).not.toContain('OTHER');
        expect(r.text).toContain('LEGACY');
    });

    it('buildChronicle drops other-branch summaries', async () => {
        // Both branches share root messages m1, m2 before forking into a3/a4 vs b3/b4.
        const activeAnchored = summary(1, [0, 4], prose('ACTIVE-B', 100), {
            anchorMessageId: 'b4',
        });
        const otherAnchored = summary(1, [0, 4], prose('SIBLING-A-ANCHOR', 100), {
            anchorMessageId: 'a4',
        });
        const otherLegacySharedRoot = summary(1, [0, 4], prose('SIBLING-A-LEGACY', 100), {
            branchPath: ['m1', 'm2', 'a3', 'a4'],
        });
        mockedGet.mockResolvedValue([activeAnchored, otherAnchored, otherLegacySharedRoot]);

        const r = await buildChronicle('conv-1', 20_000, 10, ['m1', 'm2', 'b3', 'b4']);

        expect(r.text).toContain('ACTIVE-B');
        expect(r.text).not.toContain('SIBLING-A-ANCHOR');
        expect(r.text).not.toContain('SIBLING-A-LEGACY');
    });

    it('lists the Arcs it had to omit instead of renumbering silently', async () => {
        const arcs = [
            summary(2, [0, 150], prose('ARC-ONE', 300), { id: 'a1' }),
            summary(2, [150, 300], prose('ARC-TWO', 300), { id: 'a2' }),
            summary(2, [300, 450], prose('ARC-THREE', 300), { id: 'a3' }),
        ];
        mockedGet.mockResolvedValue(arcs);

        const r = await buildChronicle('conv-1', 500, 500, undefined);

        expect(r.stats.omittedArcs).toBeGreaterThan(0);
        expect(r.text).toContain('omitted for space');
    });

    it('chronicle ends with the latest open threads within budget', async () => {
        const olderArc = summary(2, [0, 150], prose('ARC-OLD', 100), {
            id: 'arc-1',
            openThreads: ['Old resolved promise'],
        });
        const latestSection = summary(1, [150, 200], prose('SEC-NEW', 100), {
            id: 'sec-new',
            openThreads: ['Find the missing key', 'Pay back the smuggler'],
        });
        mockedGet.mockResolvedValue([olderArc, latestSection]);

        const generous = await buildChronicle('conv-1', 5000, 250, undefined);
        const lines = generous.text.trimEnd().split('\n');
        const threadLine = lines[lines.length - 1];
        expect(threadLine).toBe(
            'Open threads (as of messages 151-200; some may have been resolved since): Find the missing key; Pay back the smuggler'
        );
        expect(threadLine).toContain('messages 151-200');
        expect(threadLine).toContain('may have been resolved since');
        expect(generous.text).not.toContain('Old resolved promise');

        // Tight budget that fits the preamble + Arc, but not the Open threads line on top.
        mockedGet.mockResolvedValue([olderArc]);
        const arcWithThreads = await buildChronicle('conv-1', 5000, 250, undefined);
        expect(arcWithThreads.text).toContain(
            'Open threads (as of messages 1-150; some may have been resolved since): Old resolved promise'
        );
        const tightBudget = countTokens(arcWithThreads.text) - 2;
        const tight = await buildChronicle('conv-1', tightBudget, 250, undefined);
        expect(tight.text).toContain('ARC-OLD');
        expect(countTokens(tight.text)).toBeLessThanOrEqual(tightBudget);
        expect(tight.text).not.toContain('Open threads');
    });

    it('recall picks facts whose names appear in the scene', async () => {
        const oldL0 = summary(0, [0, 10], prose('OLD-L0', 60), {
            keyFacts: [
                'Itachi a remis la bague à Sasuke près du sanctuaire.',
                'Un marchand anonyme a vendu du pain.',
            ],
        });
        const oldL1 = summary(1, [0, 50], prose('OLD-L1', 100), {
            keyFacts: [
                // Duplicate of L0 fact (must be deduplicated)
                'Itachi a remis la bague à Sasuke près du sanctuaire.',
                'Orochimaru a scellé le parchemin à Konoha.',
            ],
        });
        const newerL0 = summary(0, [50, 60], prose('NEW-L0', 60), {
            keyFacts: ['Sasuke a juré de retrouver Itachi à Konoha.'],
        });

        const picked = selectRecallFacts([oldL0, oldL1, newerL0], {
            scanText: 'En arrivant à Konoha, elle évoqua Itachi et Sasuke.',
            excludeNames: [],
            evictedMessageCount: 100,
            budgetTokens: 300,
        });

        // Deduplicated: 3 unique matching facts, ranked by hit count (3 hits > 2 hits) then recency.
        expect(picked).toHaveLength(3);
        expect(picked[0]).toBe('Sasuke a juré de retrouver Itachi à Konoha.');
        expect(picked).toContain('Itachi a remis la bague à Sasuke près du sanctuaire.');
        expect(picked).toContain('Orochimaru a scellé le parchemin à Konoha.');

        // End-to-end through buildChronicle
        mockedGet.mockResolvedValue([oldL0, oldL1, newerL0]);
        const r = await buildChronicle('conv-1', 5000, 100, undefined, {
            scanText: 'En arrivant à Konoha, elle évoqua Itachi et Sasuke.',
            excludeNames: [],
        });
        expect(r.text).toContain('[RECALL — older facts tied to this scene]');
        expect(r.text).toContain('Sasuke a juré de retrouver Itachi à Konoha.');
        expect(r.stats.recalledFacts).toBe(3);
    });

    it('recall ignores always-present names', () => {
        const s = summary(0, [0, 10], prose('L0', 60), {
            keyFacts: ['Rukia a parlé à Noah sur le toit.', 'Byakuya a confisqué le médaillon.'],
        });

        const picked = selectRecallFacts([s], {
            scanText: 'Rukia et Noah mentionnent Byakuya.',
            excludeNames: ['Rukia Kuchiki', 'Noah'],
            evictedMessageCount: 50,
            budgetTokens: 300,
        });

        expect(picked).toEqual(['Byakuya a confisqué le médaillon.']);
    });

    it('recall skips facts still in the verbatim window', () => {
        const evicted = summary(0, [0, 10], prose('EVICTED', 60), {
            keyFacts: ['Jiraiya a laissé un indice à Tsunade.'],
        });
        const straddling = summary(1, [0, 50], prose('STRADDLING', 100), {
            keyFacts: ['Jiraiya a révélé le code secret.'],
        });
        const live = summary(0, [20, 30], prose('LIVE', 60), {
            keyFacts: ['Jiraiya arrive dans la taverne.'],
        });

        const picked = selectRecallFacts([evicted, straddling, live], {
            scanText: 'Où est passé Jiraiya ?',
            excludeNames: [],
            evictedMessageCount: 20,
            budgetTokens: 300,
        });

        // Only messageRange[1] <= 20 is eligible; straddling ([0,50]) and live ([20,30]) are skipped.
        expect(picked).toEqual(['Jiraiya a laissé un indice à Tsunade.']);
    });

    it('recall respects its budget', async () => {
        const longFact = (i: number) =>
            `Fait ${i} : Sasuke a découvert un passage souterrain secret sous le temple de Konoha où reposait l'épée ancienne scellée par les fondateurs.`;
        const summaries = Array.from({ length: 15 }, (_, i) =>
            summary(0, [i * 10, (i + 1) * 10], prose(`FRAG-${i}`, 60), {
                keyFacts: [longFact(i)],
            })
        );

        const direct = selectRecallFacts(summaries, {
            scanText: 'Nous parlons de Sasuke et Konoha.',
            excludeNames: [],
            evictedMessageCount: 200,
            budgetTokens: 80,
        });
        expect(direct.length).toBeGreaterThan(0);
        expect(direct.length).toBeLessThan(15);
        expect(countTokens(direct.map((f) => `- ${f}`).join('\n'))).toBeLessThanOrEqual(80);

        // End-to-end: recall takes at most min(300, floor(budget * 0.15)), total stays <= budget.
        mockedGet.mockResolvedValue([
            summary(2, [0, 150], prose('ARC-1', 250), { id: 'arc-1' }),
            ...summaries,
        ]);
        const budget = 1000;
        const r = await buildChronicle('conv-1', budget, 200, undefined, {
            scanText: 'Nous parlons de Sasuke et Konoha.',
            excludeNames: [],
        });
        expect(countTokens(r.text)).toBeLessThanOrEqual(budget);
        expect(r.stats.recalledFacts).toBeGreaterThan(0);
        const recallIdx = r.text.indexOf('[RECALL — older facts tied to this scene]');
        expect(recallIdx).toBeGreaterThan(-1);
        expect(countTokens(r.text.slice(recallIdx))).toBeLessThanOrEqual(
            Math.min(300, Math.floor(budget * 0.15))
        );
    });
});
