import { describe, expect, it } from 'vitest';
import { conversationLabel, messageExcerpt } from '@/lib/conversation-label';
import type { Conversation } from '@/types';

const conversation = (title: string, extra: Partial<Conversation> = {}): Conversation => ({
    id: 'c',
    characterId: 'char',
    title,
    createdAt: new Date(2026, 11, 22, 18, 25),
    updatedAt: new Date(2026, 11, 23),
    ...extra,
});

describe('conversationLabel', () => {
    it.each(['Discussion avec Hana', 'Chat with Hana', ''])(
        'replaces the automatic title « %s » by its creation date',
        (title) => {
            expect(conversationLabel(conversation(title))).toBe('22 déc. 2026 à 18:25');
        }
    );

    it('keeps a chosen title, even one that looks automatic', () => {
        expect(conversationLabel(conversation('Le voyage'))).toBe('Le voyage');
        expect(
            conversationLabel(conversation('Discussion avec le roi', { titleEdited: true }))
        ).toBe('Discussion avec le roi');
    });
});

describe('messageExcerpt', () => {
    it('keeps only readable prose on one line', () => {
        expect(messageExcerpt('<think>plan</think>*Elle sourit.*\n\n"Viens, {{user}}."')).toBe(
            'Elle sourit. "Viens, vous."'
        );
        expect(messageExcerpt('Bonjour', undefined, 'Akira')).toBe('Bonjour');
        expect(messageExcerpt('Viens, {{User}}.', undefined, 'Akira')).toBe('Viens, Akira.');
    });

    it('cuts long text', () => {
        const cut = messageExcerpt('a'.repeat(300));
        expect(cut).toHaveLength(120);
        expect(cut.endsWith('…')).toBe(true);
    });

    it('returns nothing for an empty reply', () => {
        expect(messageExcerpt('  \n ')).toBe('');
    });
});
