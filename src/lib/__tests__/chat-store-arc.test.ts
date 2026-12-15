import { describe, expect, it, vi } from 'vitest';
import type { Conversation } from '@/types';

vi.mock('@/lib/db', () => ({
    saveConversation: vi.fn(async () => undefined),
    saveMessage: vi.fn(async () => undefined),
    deleteMessage: vi.fn(async () => undefined),
    getConversationMessages: vi.fn(async () => []),
    getAllConversations: vi.fn(async () => []),
    deleteConversation: vi.fn(async () => undefined),
}));

import { useChatStore } from '@/stores/chat-store';

const conversation: Conversation = {
    id: 'conv',
    characterId: 'card',
    title: 't',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    arc: { currentPosition: 'édition utilisateur' },
    arcRevision: 2,
};

describe('Arc Compass revisions', () => {
    it('a user arc edit bumps the arc revision', () => {
        useChatStore.setState({ conversations: [conversation], messages: [] });
        useChatStore.getState().updateArc('conv', { currentPosition: 'Chapitre 12' });
        const updated = useChatStore.getState().conversations[0];
        expect(updated.arc?.currentPosition).toBe('Chapitre 12');
        expect(updated.arcRevision).toBe(3);
    });
});
