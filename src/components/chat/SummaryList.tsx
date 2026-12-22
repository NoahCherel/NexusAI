'use client';

import { useState } from 'react';
import { ChevronRight, Edit2, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { buildSummaryTree, type SummaryNode } from '@/lib/summary-tree';
import { cn } from '@/lib/utils';
import type { MemorySummary } from '@/types/rag';

const LEVELS = [
    {
        name: 'Fragment',
        plural: 'fragments',
        color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    },
    {
        name: 'Section',
        plural: 'sections',
        color: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
    },
    { name: 'Arc', plural: 'arcs', color: 'text-purple-400 bg-purple-500/10 border-purple-500/20' },
];

interface SummaryActions {
    regeneratingId: string | null;
    /** Resolves to false when the edit could not be saved: the text stays in the field. */
    onSave: (id: string, content: string) => Promise<boolean>;
    onRegenerate: (summary: MemorySummary) => void;
    onDelete: (summary: MemorySummary) => void;
}

/** The Chronicle, folded: only the top level shows. A search lists every match flat. */
export function SummaryList({
    summaries,
    query,
    ...actions
}: SummaryActions & { summaries: MemorySummary[]; query: string }) {
    const term = query.trim().toLowerCase();
    if (!term)
        return buildSummaryTree(summaries).map((node) => (
            <SummaryCard key={node.summary.id} node={node} {...actions} />
        ));

    const matches = summaries
        .filter(
            (s) =>
                s.content.toLowerCase().includes(term) ||
                s.keyFacts.some((fact) => fact.toLowerCase().includes(term))
        )
        .sort((a, b) => b.level - a.level || b.messageRange[1] - a.messageRange[1]);
    if (matches.length === 0)
        return (
            <p className="py-8 text-center text-sm text-muted-foreground">Aucun résumé trouvé</p>
        );
    return matches.map((summary) => (
        <SummaryCard key={summary.id} node={{ summary, children: [] }} {...actions} />
    ));
}

function SummaryCard({ node, ...actions }: SummaryActions & { node: SummaryNode }) {
    const { summary, children } = node;
    const [draft, setDraft] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const [showFacts, setShowFacts] = useState(false);
    const [showChildren, setShowChildren] = useState(false);
    const level = LEVELS[summary.level] ?? LEVELS[0];
    const childLevel = LEVELS[children[0]?.summary.level ?? 0];
    const isLong = summary.content.length > 140 || summary.content.split('\n').length > 3;

    return (
        <div className="rounded-lg border border-border/30 bg-muted/30 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={cn('rounded border px-1.5 py-0.5 font-bold', level.color)}>
                    {level.name}
                </span>
                {/* Stored 0-based with an exclusive end. */}
                <span className="text-muted-foreground">
                    messages {summary.messageRange[0] + 1} à {summary.messageRange[1]}
                </span>
                {summary.isManuallyEdited && (
                    <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-400">
                        modifié à la main
                    </span>
                )}
            </div>

            {draft !== null ? (
                <div className="space-y-2">
                    <Textarea
                        autoFocus
                        aria-label="Texte du résumé"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        className="min-h-[140px] text-sm"
                    />
                    <div className="flex gap-2">
                        <Button
                            size="sm"
                            variant="ghost"
                            className="flex-1"
                            onClick={() => setDraft(null)}
                        >
                            Annuler
                        </Button>
                        <Button
                            size="sm"
                            className="flex-1"
                            disabled={!draft.trim()}
                            onClick={async () => {
                                if (await actions.onSave(summary.id, draft)) setDraft(null);
                            }}
                        >
                            Enregistrer
                        </Button>
                    </div>
                </div>
            ) : (
                <>
                    <p
                        className={cn(
                            'whitespace-pre-wrap break-words text-sm leading-relaxed',
                            isLong && !showAll && 'line-clamp-3'
                        )}
                    >
                        {summary.content}
                    </p>
                    {showFacts && (
                        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                            {summary.keyFacts.map((fact, i) => (
                                <li key={i}>{fact}</li>
                            ))}
                        </ul>
                    )}
                    <div className="flex flex-wrap items-center gap-x-1 text-xs">
                        {isLong && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className="px-2 text-xs"
                                aria-expanded={showAll}
                                onClick={() => setShowAll(!showAll)}
                            >
                                {showAll ? 'Réduire' : 'Lire la suite'}
                            </Button>
                        )}
                        {summary.keyFacts.length > 0 && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className="px-2 text-xs text-muted-foreground"
                                aria-expanded={showFacts}
                                onClick={() => setShowFacts(!showFacts)}
                            >
                                {summary.keyFacts.length > 1
                                    ? `${summary.keyFacts.length} faits clés`
                                    : '1 fait clé'}
                            </Button>
                        )}
                        <div className="ml-auto flex">
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground"
                                aria-label="Modifier ce résumé"
                                onClick={() => setDraft(summary.content)}
                            >
                                <Edit2 className="h-4 w-4" />
                            </Button>
                            {/* Fragments come from raw messages: nothing to rebuild them from here. */}
                            {summary.level > 0 && (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-muted-foreground"
                                    aria-label="Régénérer depuis les résumés plus détaillés"
                                    disabled={actions.regeneratingId !== null}
                                    onClick={() => actions.onRegenerate(summary)}
                                >
                                    {actions.regeneratingId === summary.id ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                        <Sparkles className="h-4 w-4" />
                                    )}
                                </Button>
                            )}
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 hover:bg-destructive/10"
                                aria-label="Supprimer ce résumé"
                                onClick={() => actions.onDelete(summary)}
                            >
                                <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                        </div>
                    </div>
                </>
            )}

            {children.length > 0 && (
                <>
                    <button
                        type="button"
                        aria-expanded={showChildren}
                        onClick={() => setShowChildren(!showChildren)}
                        className="flex min-h-9 w-full items-center gap-1 text-left text-xs font-medium text-primary"
                    >
                        <ChevronRight
                            className={cn(
                                'h-4 w-4 transition-transform',
                                showChildren && 'rotate-90'
                            )}
                        />
                        {showChildren ? 'Masquer' : 'Voir'}{' '}
                        {children.length > 1
                            ? `les ${children.length} ${childLevel.plural}`
                            : `le résumé détaillé`}
                    </button>
                    {showChildren && (
                        <div className="space-y-2 border-l-2 border-border/40 pl-2">
                            {children.map((child) => (
                                <SummaryCard key={child.summary.id} node={child} {...actions} />
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
