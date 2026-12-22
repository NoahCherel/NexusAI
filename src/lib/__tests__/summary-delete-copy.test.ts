import { describe, expect, it } from 'vitest';
import { describeSummaryDelete } from '@/lib/summary-delete-copy';
import type { MemorySummary } from '@/types/rag';

function makeSummary(overrides: Partial<MemorySummary>): MemorySummary {
    return {
        id: 's1',
        conversationId: 'c1',
        level: 0,
        messageRange: [0, 10],
        content: 'Résumé',
        keyFacts: [],
        childIds: [],
        createdAt: 1000,
        ...overrides,
    };
}

describe('describeSummaryDelete', () => {
    it('warns that a standalone fragment will likely not be re-summarized', () => {
        const fragment = makeSummary({ id: 'f1', level: 0 });
        const copy = describeSummaryDelete(fragment, [fragment]);

        expect(copy.title).toContain('fragment');
        expect(copy.description).toContain(
            "Ce passage ne sera probablement pas résumé à nouveau : l'IA pourrait l'oublier."
        );
        expect(copy.description).not.toContain('à la main');
    });

    it('reassures when a fragment is already covered by a section childIds', () => {
        const fragment = makeSummary({ id: 'f1', level: 0 });
        const section = makeSummary({ id: 'sec1', level: 1, childIds: ['f1'] });
        const copy = describeSummaryDelete(fragment, [fragment, section]);

        expect(copy.description).toContain('La section qui le contient est conservée.');
    });

    it('explains that sections and arcs keep detailed summaries and can be recreated', () => {
        const section = makeSummary({ id: 'sec1', level: 1, childIds: ['f1'] });
        const arc = makeSummary({ id: 'arc1', level: 2, childIds: ['sec1'] });

        const secCopy = describeSummaryDelete(section, [section, arc]);
        const arcCopy = describeSummaryDelete(arc, [section, arc]);

        expect(secCopy.title).toContain('section');
        expect(secCopy.description).toContain(
            'Les résumés plus détaillés sont conservés ; celui-ci pourra être recréé automatiquement.'
        );
        expect(arcCopy.title).toContain('arc');
        expect(arcCopy.description).toContain(
            'Les résumés plus détaillés sont conservés ; celui-ci pourra être recréé automatiquement.'
        );
    });

    it('adds a manual edit warning when isManuallyEdited is true', () => {
        const edited = makeSummary({ id: 'f2', level: 0, isManuallyEdited: true });
        const copy = describeSummaryDelete(edited, [edited]);

        expect(copy.description).toContain(
            "Ce passage ne sera probablement pas résumé à nouveau : l'IA pourrait l'oublier."
        );
        expect(copy.description).toMatch(/modifié.*à la main/i);
    });
});
