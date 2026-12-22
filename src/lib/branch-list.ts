import type { Message } from '@/types';

export interface Fork {
    key: string;
    step: number;
    variants: Message[];
}

/** The places where the story has several versions, most recent step first. */
export function listForks(messages: Message[]): Fork[] {
    const groups = new Map<string, Message[]>();
    for (const message of messages) {
        if (message.role === 'system') continue;
        // Old imports have no parent at all: only messages at the same step are versions of
        // each other there (typically the alternative introductions).
        const key = message.parentId ?? `root:${message.messageOrder}`;
        const group = groups.get(key);
        if (group) group.push(message);
        else groups.set(key, [message]);
    }
    return [...groups]
        .filter(([, variants]) => variants.length > 1)
        .map(([key, variants]) => ({
            key,
            step: variants[0].messageOrder,
            variants: variants.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)),
        }))
        .sort((a, b) => b.step - a.step);
}
