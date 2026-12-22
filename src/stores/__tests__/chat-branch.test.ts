import { describe, expect, it, vi } from 'vitest';
import { getActiveBranchPath, useChatStore } from '@/stores/chat-store';
import type { Message } from '@/types';

vi.mock('@/lib/db', () => ({ saveMessage: async () => {} }));

const message = (
    id: string,
    parentId: string | null,
    createdAt: string,
    isActiveBranch = true,
    messageOrder = 1
): Message => ({
    id,
    conversationId: 'conversation-1',
    parentId,
    role: id.startsWith('u') ? 'user' : 'assistant',
    content: id,
    isActiveBranch,
    createdAt: new Date(createdAt),
    messageOrder,
    regenerationIndex: 0,
});

describe('getActiveBranchPath', () => {
    it('returns one lineage when multiple regenerated siblings are marked active', () => {
        const messages = [
            message('u1', null, '2026-01-01T00:00:00.000Z', true, 1),
            message('a1', 'u1', '2026-01-01T00:01:00.000Z', true, 2),
            message('a2', 'u1', '2026-01-01T00:02:00.000Z', true, 2),
            message('u2', 'a2', '2026-01-01T00:03:00.000Z', true, 3),
        ];

        expect(getActiveBranchPath(messages).map((m) => m.id)).toEqual(['u1', 'a2', 'u2']);
    });

    it('prefers a newer regenerated sibling over stale active descendants from the old branch', () => {
        const messages = [
            message('u1', null, '2026-01-01T00:00:00.000Z', true, 1),
            message('a1', 'u1', '2026-01-01T00:01:00.000Z', false, 2),
            message('u2', 'a1', '2026-01-01T00:02:00.000Z', true, 3),
            message('a2', 'u1', '2026-01-01T00:03:00.000Z', true, 2),
        ];

        expect(getActiveBranchPath(messages).map((m) => m.id)).toEqual(['u1', 'a2']);
    });

    it('keeps legacy flat imported timelines visible', () => {
        const messages = [
            message('u1', null, '2026-01-01T00:00:00.000Z', true, 1),
            message('a1', null, '2026-01-01T00:01:00.000Z', true, 2),
            message('u2', null, '2026-01-01T00:02:00.000Z', true, 3),
        ];

        expect(getActiveBranchPath(messages).map((m) => m.id)).toEqual(['u1', 'a1', 'u2']);
    });
});

describe('openBranch', () => {
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
    const activeIds = () =>
        useChatStore
            .getState()
            .getActiveBranchMessages('conversation-1')
            .map((m) => m.id);
    const main = Array.from({ length: 10 }, (_, i) =>
        message(`m${i + 1}`, i ? `m${i}` : null, at(i), true, i + 1)
    );

    it('shows what follows the chosen version, and brings the whole story back', () => {
        useChatStore.setState({
            activeConversationId: 'conversation-1',
            messages: [
                ...main,
                message('v4', 'm3', at(20), false, 4),
                message('v5', 'v4', at(21), false, 5),
            ],
        });
        useChatStore.getState().openBranch('v4');
        expect(activeIds()).toEqual(['m1', 'm2', 'm3', 'v4', 'v5']);
        useChatStore.getState().openBranch('m4');
        expect(activeIds()).toEqual(main.map((m) => m.id));
    });

    it('changes nothing for the version already shown', () => {
        useChatStore.setState({ activeConversationId: 'conversation-1', messages: main });
        useChatStore.getState().openBranch('m4');
        expect(useChatStore.getState().messages).toBe(main);
    });

    it('opens a version that old data marks active although another one is shown', () => {
        useChatStore.setState({
            activeConversationId: 'conversation-1',
            messages: [
                message('u1', null, at(0), true, 1),
                message('a1', 'u1', at(1), true, 2),
                message('a2', 'u1', at(2), true, 2),
            ],
        });
        expect(activeIds()).toEqual(['u1', 'a2']);
        useChatStore.getState().openBranch('a1');
        expect(activeIds()).toEqual(['u1', 'a1']);
    });

    it('keeps the old messages without a parent that come before the branch', () => {
        useChatStore.setState({
            activeConversationId: 'conversation-1',
            messages: [
                message('u1', null, at(0), true, 1),
                message('a1', null, at(1), true, 2),
                message('u2', null, at(2), true, 3),
                message('a2', 'u2', at(3), false, 4),
                message('a3', 'u2', at(4), true, 4),
            ],
        });
        useChatStore.getState().openBranch('a2');
        expect(activeIds()).toEqual(['u1', 'a1', 'u2', 'a2']);
        useChatStore.getState().navigateToSibling('a2', 'next');
        expect(activeIds()).toEqual(['u1', 'a1', 'u2', 'a3']);
    });
});
