import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Message } from '@/types';
import * as db from '@/lib/db';
import { __resetChatLoadFences, useChatStore } from '@/stores/chat-store';

const CREATED = new Date('2026-12-01T10:00:00Z');
const conversation = (id: string, day = 1): Conversation => ({
    id,
    characterId: 'char',
    title: 'Discussion avec Hana',
    draftText: 'brouillon',
    lastPersonaId: 'p1',
    createdAt: CREATED,
    updatedAt: new Date(`2026-12-0${day}T12:00:00Z`),
});
const message = (id: string, conversationId: string): Message => ({
    id,
    conversationId,
    parentId: null,
    role: 'assistant',
    content: id,
    isActiveBranch: true,
    createdAt: CREATED,
    messageOrder: 1,
    regenerationIndex: 0,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
    vi.restoreAllMocks();
    __resetChatLoadFences();
    for (const id of ['A', 'B']) await db.deleteConversation(id);
    await db.saveConversation(conversation('A', 3));
    await db.saveConversation(conversation('B', 2));
    await db.saveMessage(message('a1', 'A'));
    await db.saveMessage(message('b1', 'B'));
    const raw = await db.initDB();
    await raw.put('summaries', {
        id: 's1',
        conversationId: 'A',
        level: 0,
        content: 'résumé',
        createdAt: 1,
    } as never);
    await raw.put('sceneBeats', { id: 'beat1', conversationId: 'A' } as never);
    useChatStore.setState({
        conversations: [conversation('A', 3), conversation('B', 2)],
        activeConversationId: 'A',
        messages: [message('a1', 'A')],
        isLoading: false,
        loadedCharacterId: 'char',
    });
});

describe('renameConversation', () => {
    it('changes the title only: draft, persona and dates stay', async () => {
        await useChatStore.getState().renameConversation('A', '  Le voyage  ');
        const saved = await db.getConversation('A');
        expect(saved).toMatchObject({
            title: 'Le voyage',
            draftText: 'brouillon',
            lastPersonaId: 'p1',
        });
        expect(saved!.updatedAt).toEqual(conversation('A', 3).updatedAt);
        expect(useChatStore.getState().conversations[0].title).toBe('Le voyage');
    });

    it('refuses an empty title', async () => {
        await useChatStore.getState().renameConversation('A', '   ');
        expect((await db.getConversation('A'))!.title).toBe('Discussion avec Hana');
    });
});

describe('removeConversation', () => {
    it('removes everything the discussion owned and leaves the other one alone', async () => {
        await useChatStore.getState().removeConversation('A');
        await settle();
        const raw = await db.initDB();
        expect(await db.getConversation('A')).toBeUndefined();
        expect(await db.getConversationMessages('A')).toEqual([]);
        expect(await raw.get('summaries', 's1')).toBeUndefined();
        expect(await raw.get('sceneBeats', 'beat1')).toBeUndefined();
        expect(await db.getConversation('B')).toBeDefined();
        const state = useChatStore.getState();
        expect(state.conversations.map((c) => c.id)).toEqual(['B']);
        expect(state.activeConversationId).toBe('B');
        expect(state.messages.map((m) => m.id)).toEqual(['b1']);
    });

    it('ignores a reply that arrives after the deletion', async () => {
        const { removeConversation, addMessage, updateMessage } = useChatStore.getState();
        const removal = removeConversation('A');
        addMessage(message('late', 'A'));
        updateMessage('a1', { content: 'fin du flux' });
        await removal;
        addMessage(message('later', 'A'));
        updateMessage('a1', { content: 'encore' });
        await settle();
        expect(await db.getConversationMessages('A')).toEqual([]);
        expect(useChatStore.getState().messages.some((m) => m.conversationId === 'A')).toBe(false);
    });

    it('is not shown again by a list read that had already started', async () => {
        const reading = useChatStore.getState().loadConversations('char');
        await useChatStore.getState().removeConversation('A');
        await reading;
        await settle();
        const state = useChatStore.getState();
        expect(state.conversations.map((c) => c.id)).toEqual(['B']);
        expect(state.activeConversationId).toBe('B');
    });

    it('comes back, and accepts messages again, when the deletion fails', async () => {
        const raw = await db.initDB();
        vi.spyOn(raw, 'delete').mockRejectedValueOnce(new Error('disk'));
        await expect(useChatStore.getState().removeConversation('A')).rejects.toThrow('disk');
        expect(
            useChatStore
                .getState()
                .conversations.map((c) => c.id)
                .sort()
        ).toEqual(['A', 'B']);
        useChatStore.getState().addMessage(message('new', 'A'));
        await settle();
        expect((await db.getConversationMessages('A')).map((m) => m.id)).toContain('new');
    });
});

describe('setConversationExcerpt', () => {
    it('is kept by a later full save and leaves the date alone', async () => {
        await useChatStore.getState().setConversationExcerpt('A', 'Elle sourit.');
        useChatStore.getState().setSceneRoster('A', ['Hana']);
        await settle();
        const saved = await db.getConversation('A');
        expect(saved).toMatchObject({ lastExcerpt: 'Elle sourit.', sceneRoster: ['Hana'] });
        expect(saved!.updatedAt).toEqual(conversation('A', 3).updatedAt);
    });
});
