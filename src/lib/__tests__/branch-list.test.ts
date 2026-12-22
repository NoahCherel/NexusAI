import { describe, expect, it } from 'vitest';
import { listForks } from '@/lib/branch-list';
import type { Message } from '@/types';

const message = (id: string, parentId: string | null, order: number, extra = {}): Message => ({
    id,
    conversationId: 'c',
    parentId,
    role: 'assistant',
    content: id,
    isActiveBranch: true,
    createdAt: new Date(order * 1000 + Number(id.replace(/\D/g, '') || 0)),
    messageOrder: order,
    regenerationIndex: 0,
    ...extra,
});
const chain = (n: number) =>
    Array.from({ length: n }, (_, i) => message(`m${i}`, i ? `m${i - 1}` : null, i + 1));

describe('listForks', () => {
    it('is empty for a long discussion without any variant', () => {
        expect(listForks(chain(300))).toEqual([]);
    });

    it('groups the versions of one reply, most recent step first', () => {
        const forks = listForks([
            ...chain(10),
            message('v1', 'm2', 4),
            message('v2', 'm2', 4),
            message('w1', 'm7', 9),
        ]);
        expect(forks.map((f) => [f.step, f.variants.length])).toEqual([
            [9, 2],
            [4, 3],
        ]);
    });

    it('groups several introductions, not old messages without a parent', () => {
        expect(
            listForks([message('g1', null, 1), message('g2', null, 1)]).map((f) => f.step)
        ).toEqual([1]);
        expect(
            listForks([message('u1', null, 1), message('a1', null, 2), message('u2', null, 3)])
        ).toEqual([]);
    });

    it('ignores system messages', () => {
        expect(
            listForks([message('s1', null, 1, { role: 'system' }), message('g1', null, 1)])
        ).toEqual([]);
    });
});
