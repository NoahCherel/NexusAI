import type { Message } from '@/types';

/** A stretch of the story without any choice: one message and all that follows it alone. */
export interface BranchSegment {
    id: string;
    messages: Message[];
    /** On the path the reader sees. */
    shown: boolean;
    /** Position among the versions of the same message (1-based). */
    version: number;
    versions: number;
    /** Messages after this stretch, every branch included. */
    laterMessages: number;
    /** The other versions of what comes next. */
    branches: BranchSegment[];
    /** Where the line goes on: the version shown, else the most recent one. */
    next?: BranchSegment;
}

export interface BranchMap {
    /** Several when the story has alternative introductions. */
    branches: BranchSegment[];
    next?: BranchSegment;
    /** Places where the story has several versions. */
    forks: number;
}

interface Node {
    message: Message;
    children: Node[];
    shown: boolean;
    size: number;
    latest: number;
}

/**
 * Fold a conversation into its choices: 300 messages with two forks are five stretches.
 * No recursion along the story: a long roleplay is thousands of messages deep.
 */
export function buildBranchMap(messages: Message[], shownPath: Message[]): BranchMap {
    const nodes = new Map<string, Node>();
    for (const message of messages)
        nodes.set(message.id, {
            message,
            children: [],
            shown: false,
            size: 1,
            latest: +new Date(message.createdAt),
        });

    const parentIds = new Map(messages.map((m) => [m.id, m.parentId]));
    const visiblePath = shownPath.filter((m) => m.role !== 'system');
    visiblePath.forEach((message, i) => {
        const node = nodes.get(message.id);
        if (node) node.shown = true;
        // Old imports have no parent links: the displayed order is the only one there is.
        if (i && !message.parentId) parentIds.set(message.id, visiblePath[i - 1].id);
    });

    const roots: Node[] = [];
    for (const node of nodes.values()) {
        if (node.message.role === 'system') continue;
        let parentId = parentIds.get(node.message.id);
        while (parentId && nodes.get(parentId)?.message.role === 'system')
            parentId = parentIds.get(parentId);
        const parent = parentId ? nodes.get(parentId) : undefined;
        (parent?.children ?? roots).push(node);
    }

    // Parents before children, then totals from the ends of the branches up.
    const order = [...roots];
    for (let i = 0; i < order.length; i++) order.push(...order[i].children);
    let forks = roots.length > 1 ? 1 : 0;
    for (const node of order.reverse()) {
        if (node.children.length > 1) forks++;
        for (const child of node.children) {
            node.size += child.size;
            node.latest = Math.max(node.latest, child.latest);
        }
    }

    const top: BranchMap = { branches: [], forks };
    const pending: { from: Node[]; to: Pick<BranchSegment, 'branches' | 'next'>; stop: boolean }[] =
        [{ from: roots, to: top, stop: false }];
    for (let item = pending.pop(); item; item = pending.pop()) {
        const { from, to, stop } = item;
        const versions = [...from].sort(
            (a, b) => +new Date(a.message.createdAt) - +new Date(b.message.createdAt)
        );
        const main =
            versions.find((n) => n.shown) ??
            (stop ? undefined : versions.reduce((a, b) => (b.latest > a.latest ? b : a), from[0]));
        versions.forEach((start, i) => {
            let end = start;
            const run = [start.message];
            while (end.children.length === 1 && end.children[0].shown === end.shown) {
                end = end.children[0];
                run.push(end.message);
            }
            const segment: BranchSegment = {
                id: start.message.id,
                messages: run,
                shown: start.shown,
                version: i + 1,
                versions: versions.length,
                laterMessages: end.size - 1,
                branches: [],
            };
            if (start === main) to.next = segment;
            else to.branches.push(segment);
            // The story shown may stop before its last message: what follows is then a side
            // branch, not the continuation.
            if (end.children.length)
                pending.push({ from: end.children, to: segment, stop: start.shown });
        });
    }
    return top;
}

export interface BranchLine {
    lane: number;
    shown: boolean;
}

interface RowLines {
    lane: number;
    /** Lines of the outer lanes passing beside this row. */
    through: BranchLine[];
    /** How the row is reached: from above in its own lane, from the lane before, or not at all. */
    from: 'above' | 'side' | null;
    /** Its own line goes on below. */
    below: BranchLine | null;
}

export type BranchRow = RowLines &
    (
        | { kind: 'segment'; key: string; segment: BranchSegment; folded: boolean }
        /** Versions nobody continued, grouped when there are many. */
        | { kind: 'dead-ends'; key: string; count: number }
    );

/** Up to this many abandoned versions are listed one by one. */
const DEAD_ENDS_LISTED = 2;

/**
 * The rows to draw, top to bottom. The story shown is always open; side branches and groups of
 * abandoned versions are open only when their key is in `openKeys`.
 */
export function branchRows(map: BranchMap, openKeys: ReadonlySet<string>): BranchRow[] {
    const rows: BranchRow[] = [];

    const sideBranches = (
        owner: Pick<BranchSegment, 'branches' | 'next'>,
        ownerKey: string,
        lane: number,
        through: BranchLine[]
    ) => {
        const isDeadEnd = (s: BranchSegment) => s.messages.length === 1 && !s.laterMessages;
        const deadEnds = owner.branches.filter(isDeadEnd);
        const groupKey = `dead-ends:${ownerKey}`;
        const grouped = deadEnds.length > DEAD_ENDS_LISTED && !openKeys.has(groupKey);
        const listed = grouped ? owner.branches.filter((s) => !isDeadEnd(s)) : owner.branches;
        const total = listed.length + (grouped ? 1 : 0);
        const beside = (index: number): BranchLine[] =>
            owner.next || index < total - 1
                ? [...through, { lane, shown: !!owner.next?.shown }]
                : through;
        if (grouped)
            rows.push({
                kind: 'dead-ends',
                key: groupKey,
                count: deadEnds.length,
                lane: lane + 1,
                through: beside(0),
                from: 'side',
                below: null,
            });
        listed.forEach((s, i) => follow(s, lane + 1, beside(i + (grouped ? 1 : 0)), 'side'));
    };

    const follow = (
        first: BranchSegment,
        lane: number,
        through: BranchLine[],
        entry: BranchRow['from']
    ) => {
        let from = entry;
        for (let segment: BranchSegment | undefined = first; segment; segment = segment.next) {
            const continues = segment.branches.length > 0 || !!segment.next;
            // One key opens a whole side branch: its own forks stay foldable inside.
            const folded = continues && !first.shown && !openKeys.has(first.id);
            rows.push({
                kind: 'segment',
                key: segment.id,
                segment,
                folded,
                lane,
                through,
                from,
                below:
                    continues && !folded
                        ? { lane, shown: segment.shown && !!segment.next?.shown }
                        : null,
            });
            if (folded) return;
            sideBranches(segment, segment.id, lane, through);
            from = 'above';
        }
    };

    // Alternative introductions leave the line before its first message.
    sideBranches(map, 'start', 0, []);
    if (map.next) follow(map.next, 0, [], map.branches.length ? 'above' : null);
    return rows;
}
