import { describe, expect, it } from 'vitest';
import { branchRows, buildBranchMap, type BranchSegment } from '@/lib/branch-map';
import type { Message } from '@/types';

let clock = 0;
const message = (id: string, parentId: string | null, extra: Partial<Message> = {}): Message => ({
    id,
    conversationId: 'c',
    parentId,
    role: 'assistant',
    content: id,
    isActiveBranch: true,
    createdAt: new Date(++clock * 1000),
    messageOrder: 1,
    regenerationIndex: 0,
    ...extra,
});
const chain = (prefix: string, n: number, parent: string | null = null) =>
    Array.from({ length: n }, (_, i) => message(`${prefix}${i + 1}`, i ? `${prefix}${i}` : parent));
const shape = (s: BranchSegment | undefined): unknown =>
    s && {
        id: s.id,
        run: s.messages.length,
        ...(s.branches.length ? { branches: s.branches.map(shape) } : {}),
        ...(s.next ? { next: shape(s.next) } : {}),
    };
const none = new Set<string>();

describe('buildBranchMap', () => {
    it('folds a long story without any choice into one stretch', () => {
        const story = chain('m', 20_000);
        const map = buildBranchMap(story, story);
        expect(shape(map.next)).toEqual({ id: 'm1', run: 20_000 });
        expect(map.forks).toBe(0);
    });

    it('keeps the version shown on the line and hangs the others from it', () => {
        const story = chain('m', 10);
        const map = buildBranchMap([...story, ...chain('v', 3, 'm4'), message('w1', 'm4')], story);
        expect(shape(map.next)).toEqual({
            id: 'm1',
            run: 4,
            branches: [
                { id: 'v1', run: 3 },
                { id: 'w1', run: 1 },
            ],
            next: { id: 'm5', run: 6 },
        });
        expect(map.next?.next).toMatchObject({ version: 1, versions: 3, shown: true });
        expect(map.forks).toBe(1);
    });

    it('keeps what follows the last message shown, as a side branch', () => {
        const story = chain('m', 10);
        const map = buildBranchMap(story, story.slice(0, 6));
        expect(shape(map.next)).toEqual({ id: 'm1', run: 6, branches: [{ id: 'm7', run: 4 }] });
    });

    it('loses no message, whatever the shape', () => {
        const story = chain('m', 6);
        const all = [
            ...story,
            ...chain('a', 4, 'm2'),
            ...chain('b', 2, 'a2'),
            ...chain('g', 3),
            message('orphan', 'deleted'),
        ];
        const seen: string[] = [];
        const walk = (s: BranchSegment) => {
            seen.push(...s.messages.map((m) => m.id));
            s.branches.forEach(walk);
            if (s.next) walk(s.next);
        };
        const map = buildBranchMap(all, story);
        map.branches.forEach(walk);
        walk(map.next!);
        expect(seen.sort()).toEqual(all.map((m) => m.id).sort());
        expect(map.forks).toBe(3);
    });

    it('follows the displayed order of old messages without parents, and hides system ones', () => {
        const old = [
            message('s', null, { role: 'system' }),
            message('u1', 's'),
            message('a1', null),
            message('u2', null),
        ];
        expect(shape(buildBranchMap(old, old).next)).toEqual({ id: 'u1', run: 3 });
    });
});

describe('branchRows', () => {
    const story = chain('m', 10);
    const versions = chain('v', 3, 'm4');
    const inner = [message('x1', 'v2'), message('x2', 'x1')];
    const retries = Array.from({ length: 8 }, (_, i) => message(`r${i}`, 'm7'));
    const map = buildBranchMap([...story, ...versions, ...inner, ...retries], story);
    const summary = (open: Set<string>) =>
        branchRows(map, open).map((r) =>
            r.kind === 'segment'
                ? `${r.lane}:${r.key}${r.folded ? ' folded' : ''}`
                : `${r.lane}:${r.count} dead ends`
        );

    it('shows two lanes at most until the reader opens a branch', () => {
        expect(summary(none)).toEqual(['0:m1', '1:v1 folded', '0:m5', '1:8 dead ends', '0:m8']);
    });

    it('opens a side branch, and a group of abandoned versions', () => {
        expect(summary(new Set(['v1']))).toEqual([
            '0:m1',
            '1:v1',
            '2:v3',
            '1:x1',
            '0:m5',
            '1:8 dead ends',
            '0:m8',
        ]);
        expect(summary(new Set(['dead-ends:m5'])).filter((r) => r.startsWith('1:r'))).toHaveLength(
            8
        );
    });

    it('groups the alternative introductions too', () => {
        const intros = Array.from({ length: 5 }, (_, i) => message(`g${i}`, null));
        const rows = branchRows(buildBranchMap(intros, [intros[2]]), none);
        expect(rows.map((r) => [r.kind, r.lane])).toEqual([
            ['dead-ends', 1],
            ['segment', 0],
        ]);
    });

    it('draws a continuous line for the story beside its branches', () => {
        const rows = branchRows(map, none);
        expect(rows[0]).toMatchObject({ from: null, below: { lane: 0, shown: true } });
        expect(rows[1]).toMatchObject({
            from: 'side',
            through: [{ lane: 0, shown: true }],
            below: null,
        });
        expect(rows.at(-1)).toMatchObject({ from: 'above', through: [], below: null });
    });
});
