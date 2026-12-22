import type { MemorySummary } from '@/types/rag';

export interface SummaryDeleteCopy {
    title: string;
    description: string;
}

/**
 * Build the confirmation dialog title and warning copy for deleting a Chronicle summary.
 */
export function describeSummaryDelete(
    summary: MemorySummary,
    allSummaries: readonly MemorySummary[]
): SummaryDeleteCopy {
    let title: string;
    if (summary.level === 0) title = 'Supprimer ce fragment ?';
    else if (summary.level === 1) title = 'Supprimer cette section ?';
    else if (summary.level === 2) title = 'Supprimer cet arc ?';
    else title = 'Supprimer ce résumé ?';

    let description: string;
    if (summary.level === 0) {
        const coveredBySection = allSummaries.some(
            (candidate) => candidate.level > 0 && candidate.childIds.includes(summary.id)
        );
        description = coveredBySection
            ? 'La section qui le contient est conservée.'
            : "Ce passage ne sera probablement pas résumé à nouveau : l'IA pourrait l'oublier.";
    } else {
        description =
            'Les résumés plus détaillés sont conservés ; celui-ci pourra être recréé automatiquement.';
    }

    if (summary.isManuallyEdited) {
        description +=
            '\n\nVous avez modifié ce résumé à la main : vos modifications seront perdues.';
    }

    return { title, description };
}
