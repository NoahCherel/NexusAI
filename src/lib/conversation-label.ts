import type { Conversation } from '@/types';
import { normalizeCoT } from '@/lib/ai/cot-middleware';

// Recognised by its start: the character may have been renamed since.
const AUTOMATIC_TITLE = /^(?:Discussion avec|Chat with) /;

/** The chosen title, or the creation date when every discussion would share the same name. */
export function conversationLabel(conversation: Conversation): string {
    const title = conversation.title?.trim();
    if (title && (conversation.titleEdited || !AUTOMATIC_TITLE.test(title))) return title;
    const created = new Date(conversation.createdAt);
    const day = created.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
    // With the time: several discussions can start on the same day.
    const time = created.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `${day} à ${time}`;
}

/** One readable line taken from a message, for lists. */
export function messageExcerpt(content: string, max = 120, userName = 'vous'): string {
    const text = normalizeCoT(content)
        .content.replace(/{{user}}/gi, userName)
        .replaceAll('*', '')
        .replace(/\s+/g, ' ')
        .trim();
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
