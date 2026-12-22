'use client';

import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, GitBranch, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EditorOverlay } from '@/components/ui/editor-overlay';
import { useCharacterStore, useChatStore, useSettingsStore } from '@/stores';
import { getActiveBranchPath } from '@/stores/chat-store';
import {
    branchRows,
    buildBranchMap,
    type BranchLine,
    type BranchRow,
    type BranchSegment,
} from '@/lib/branch-map';
import { messageExcerpt } from '@/lib/conversation-label';
import { cn } from '@/lib/utils';
import type { Message } from '@/types';

/** Width of a lane, height of a row's dot, and the deepest lane drawn apart (phone width). */
const LANE = 22;
const DOT_Y = 24;
const LANES_DRAWN = 6;
const MESSAGES_PER_PAGE = 30;

const laneX = (lane: number) => Math.min(lane, LANES_DRAWN) * LANE + LANE / 2;
const lineColor = (shown: boolean) => (shown ? 'bg-primary' : 'bg-muted-foreground/40');
const count = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Every version of the story as a vertical line with side branches, like a Git history. */
export function BranchMap({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    if (!isOpen) return null;
    return (
        <EditorOverlay open onClose={onClose} title="Branches">
            <BranchMapContent onClose={onClose} />
        </EditorOverlay>
    );
}

function BranchMapContent({ onClose }: { onClose: () => void }) {
    const { activeConversationId, messages, openBranch, navigateToMessage } = useChatStore();
    const characterName = useCharacterStore(
        (s) => s.characters.find((c) => c.id === s.activeCharacterId)?.name
    );
    const userName = useSettingsStore(
        (s) => s.personas.find((p) => p.id === s.activePersonaId)?.name
    );
    const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const { map, lastShownId } = useMemo(() => {
        const all = messages.filter((m) => m.conversationId === activeConversationId);
        const path = getActiveBranchPath(all);
        // System messages are not drawn: the last one drawn is where the reader is.
        const lastShownId = path.filter((m) => m.role !== 'system').at(-1)?.id;
        return { map: buildBranchMap(all, path), lastShownId };
    }, [messages, activeConversationId]);
    const rows = useMemo(() => branchRows(map, openKeys), [map, openKeys]);

    const toggleKey = (key: string) =>
        setOpenKeys((keys) => {
            const next = new Set(keys);
            if (!next.delete(key)) next.add(key);
            return next;
        });
    // Open where the reader is: the last fork matters more than the first.
    const scrollToHere = useCallback((element: HTMLLIElement | null) => {
        element?.scrollIntoView({ block: 'center' });
    }, []);
    const nameOf = (m: Message) =>
        m.speaker?.name || (m.role === 'user' ? userName || 'Vous' : characterName || 'Personnage');

    return (
        <div className="mobile-editor fixed inset-0 z-50 flex flex-col bg-background">
            <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
                <GitBranch className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <h2 className="font-semibold leading-tight">Branches</h2>
                    <p className="text-xs text-muted-foreground">
                        {map.forks
                            ? `${count(map.forks, 'embranchement')} · en violet, l’histoire affichée`
                            : 'Une seule version pour l’instant'}
                    </p>
                </div>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11"
                    aria-label="Fermer"
                    onClick={onClose}
                >
                    <X className="h-5 w-5" />
                </Button>
            </header>
            <div className="flex-1 overflow-y-auto overscroll-contain">
                <ol className="mx-auto w-full max-w-3xl px-2 py-3 sm:px-4">
                    {rows.map((row) => {
                        const isHere =
                            row.kind === 'segment' &&
                            row.segment.shown &&
                            row.segment.messages.at(-1)?.id === lastShownId;
                        return (
                            <li
                                key={row.key}
                                ref={isHere ? scrollToHere : undefined}
                                className="relative py-1"
                                style={{ paddingLeft: laneX(row.lane) + LANE / 2 + 2 }}
                            >
                                <Lines row={row} isHere={isHere} />
                                {row.kind === 'dead-ends' ? (
                                    <button
                                        type="button"
                                        onClick={() => toggleKey(row.key)}
                                        className="flex min-h-12 w-full items-center gap-1 px-2 text-left text-sm text-muted-foreground hover:text-foreground"
                                    >
                                        {row.count} autres versions sans suite
                                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                ) : (
                                    <SegmentCard
                                        segment={row.segment}
                                        folded={row.folded}
                                        unfolded={openKeys.has(row.key)}
                                        isHere={isHere}
                                        selected={selectedId === row.key}
                                        onSelect={() =>
                                            setSelectedId((id) => (id === row.key ? null : row.key))
                                        }
                                        onToggleFold={() => toggleKey(row.key)}
                                        onOpen={() => {
                                            openBranch(row.segment.id);
                                            onClose();
                                        }}
                                        onStopAt={(id) => {
                                            navigateToMessage(id);
                                            onClose();
                                        }}
                                        nameOf={nameOf}
                                        userName={userName}
                                    />
                                )}
                            </li>
                        );
                    })}
                </ol>
                {map.forks === 0 && (
                    <p className="px-6 pb-10 text-center text-sm text-muted-foreground">
                        Utilisez « Régénérer » sous une réponse pour créer une autre version : elle
                        apparaîtra ici.
                    </p>
                )}
            </div>
        </div>
    );
}

/** The drawing: plain boxes, so each line stretches with the height of its row. */
function Lines({ row, isHere }: { row: BranchRow; isHere: boolean }) {
    const x = laneX(row.lane);
    const shown = row.kind === 'segment' && row.segment.shown;
    const vertical = (line: BranchLine, style: CSSProperties) => (
        <span
            key={`${line.lane}-${style.top}`}
            className={cn('absolute w-0.5 -translate-x-1/2', lineColor(line.shown))}
            style={{ left: laneX(line.lane), ...style }}
        />
    );
    return (
        <span aria-hidden="true" className="pointer-events-none">
            {row.from === 'above' && vertical({ lane: row.lane, shown }, { top: 0, height: DOT_Y })}
            {row.below && vertical(row.below, { top: DOT_Y, bottom: 0 })}
            {row.from === 'side' && (
                <span
                    className="absolute rounded-bl-xl border-b-2 border-l-2 border-muted-foreground/40"
                    style={{
                        left: laneX(row.lane - 1) - 1,
                        top: 0,
                        width: Math.max(x - laneX(row.lane - 1), 0),
                        height: DOT_Y + 1,
                    }}
                />
            )}
            {/* Over the curve: the story's own line stays unbroken. */}
            {row.through.map((line) => vertical(line, { top: 0, bottom: 0 }))}
            <span
                className={cn(
                    'absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2',
                    shown
                        ? 'border-primary bg-primary'
                        : 'border-muted-foreground/70 bg-background',
                    isHere && 'ring-4 ring-primary/30'
                )}
                style={{ left: x, top: DOT_Y }}
            />
        </span>
    );
}

function SegmentCard({
    segment,
    folded,
    unfolded,
    isHere,
    selected,
    onSelect,
    onToggleFold,
    onOpen,
    onStopAt,
    nameOf,
    userName,
}: {
    segment: BranchSegment;
    folded: boolean;
    /** A side branch the reader has opened. */
    unfolded: boolean;
    isHere: boolean;
    selected: boolean;
    onSelect: () => void;
    onToggleFold: () => void;
    onOpen: () => void;
    onStopAt: (messageId: string) => void;
    nameOf: (message: Message) => string;
    userName?: string;
}) {
    const [first] = segment.messages;
    const after = segment.messages.length - 1 + (folded ? segment.laterMessages : 0);
    const excerpt = (m: Message, max: number) =>
        messageExcerpt(m.content, max, userName) || 'Réponse vide';

    return (
        <div
            className={cn(
                'rounded-lg border',
                selected ? 'border-border bg-card' : 'border-transparent'
            )}
        >
            <button
                type="button"
                aria-expanded={selected}
                onClick={onSelect}
                className="block w-full rounded-lg px-2 py-2 text-left hover:bg-muted/40"
            >
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{nameOf(first)}</span>
                    {segment.versions > 1 && (
                        <span className={cn(segment.shown && 'text-primary')}>
                            version {segment.version} sur {segment.versions}
                        </span>
                    )}
                    {segment.versions === 1 && !segment.shown && <span>suite masquée</span>}
                </span>
                <span
                    className={cn(
                        'break-words text-sm',
                        selected ? 'block' : 'line-clamp-2',
                        !segment.shown && !selected && 'text-foreground/75'
                    )}
                >
                    {excerpt(first, selected ? 600 : 160)}
                </span>
                {(after > 0 || isHere) && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                        {after > 0 && `puis ${count(after, 'message')}`}
                        {after > 0 && isHere && ' · '}
                        {isHere && <span className="text-primary">vous êtes ici</span>}
                    </span>
                )}
            </button>
            {selected && (
                <div className="space-y-2 px-2 pb-2">
                    {!segment.shown && (
                        <Button className="min-h-11 w-full sm:w-auto" onClick={onOpen}>
                            Afficher cette version
                        </Button>
                    )}
                    {(folded || unfolded) && (
                        <Button
                            variant="outline"
                            className="min-h-11 w-full sm:ml-2 sm:w-auto"
                            onClick={onToggleFold}
                        >
                            {folded ? 'Déplier cette branche' : 'Replier cette branche'}
                        </Button>
                    )}
                    <MessageList
                        messages={segment.messages}
                        isHere={isHere}
                        line={(m) => `${nameOf(m)} : ${excerpt(m, 90)}`}
                        onStopAt={onStopAt}
                    />
                </div>
            )}
        </div>
    );
}

/** Go back to one precise message: what follows stays in the map, only hidden. */
function MessageList({
    messages,
    isHere,
    line,
    onStopAt,
}: {
    messages: Message[];
    isHere: boolean;
    line: (message: Message) => string;
    onStopAt: (messageId: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const [limit, setLimit] = useState(MESSAGES_PER_PAGE);
    // The end of the story shown: the reader is already there.
    const targets = isHere ? messages.slice(0, -1) : messages;
    if (!targets.length) return null;
    return (
        <div>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
                <ChevronDown
                    className={cn('h-4 w-4 transition-transform', !open && '-rotate-90')}
                    aria-hidden="true"
                />
                Revenir à un message précis
            </button>
            {open && (
                <>
                    <p className="pb-1 text-xs text-muted-foreground">
                        L’histoire s’arrêtera au message choisi. La suite reste ici, rien n’est
                        effacé.
                    </p>
                    <ul className="divide-y divide-border/40 rounded-lg border">
                        {targets.slice(0, limit).map((m) => (
                            <li key={m.id}>
                                <button
                                    type="button"
                                    onClick={() => onStopAt(m.id)}
                                    className="min-h-11 w-full truncate px-3 text-left text-sm hover:bg-muted/40"
                                >
                                    {line(m)}
                                </button>
                            </li>
                        ))}
                    </ul>
                    {targets.length > limit && (
                        <Button
                            variant="ghost"
                            className="min-h-11 w-full"
                            onClick={() => setLimit(limit + MESSAGES_PER_PAGE)}
                        >
                            Voir la suite
                        </Button>
                    )}
                </>
            )}
        </div>
    );
}
