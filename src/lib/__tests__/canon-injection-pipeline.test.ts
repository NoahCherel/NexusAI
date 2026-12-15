/**
 * End-to-end-style tests for the casting → prompt injection pipeline.
 *
 * These tests demonstrate the contract that determines whether a casting entry actually
 * influences a message:
 *
 *   1. A character's name must appear in the last 10 messages.   → getActiveCanonNames
 *   2. Their dossier must be a FULL one (not a stub) AND enabled. → isInjectable filter
 *   3. Then buildSystemPrompt renders the [CANON — X] block.      → context-builder
 *
 * Failure at any step = no injection.
 */

import { describe, it, expect, vi } from 'vitest';
import { getActiveCanonNames, buildCanonOptions } from '@/lib/ai/canon-context';
import { buildSystemPrompt, buildDynamicContextBlock } from '@/lib/ai/context-builder';
import type { CharacterCard } from '@/types/character';
import type { Message, Conversation } from '@/types/chat';
import type { CanonDossier } from '@/types/canon';

// Stub the db so buildCanonOptions can run its REAL isInjectable filter against a mixed
// roster (full / stub / disabled) without IndexedDB.
vi.mock('@/lib/db', () => ({
    getCanonDossiersByWork: vi.fn(async () => [
        fullDossier('Naruto Uzumaki'),
        fullDossier('Sasuke Uchiha', { stub: true }),
        fullDossier('Sakura Haruno', { enabled: false }),
    ]),
    getArcOutline: vi.fn(async () => undefined),
}));

const card: CharacterCard = {
    id: 'c1',
    name: 'NarutoRPG',
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    mes_example: '',
    work: 'naruto',
    canonCast: ['Naruto Uzumaki', 'Sasuke Uchiha', 'Sakura Haruno'],
};

function msg(content: string): Message {
    return {
        id: crypto.randomUUID(),
        conversationId: 'conv1',
        parentId: null,
        role: 'user',
        content,
        isActiveBranch: true,
        createdAt: new Date(),
        messageOrder: 0,
        regenerationIndex: 0,
    };
}

function fullDossier(name: string, overrides: Partial<CanonDossier> = {}): CanonDossier {
    return {
        work: 'naruto',
        character: name,
        timelineCap: 'S1E5',
        identity: `${name} is a young shinobi of Konoha.`,
        backstory: 'Trained by Kakashi.',
        relationships: [],
        appearsInArcs: ['Kazekage Rescue Mission'],
        fetchedAt: 0,
        stub: false,
        enabled: true,
        ...overrides,
    };
}

describe('STEP 1 — getActiveCanonNames detects casting names in recent messages', () => {
    it('matches the full canonical name', () => {
        const found = getActiveCanonNames(
            card,
            undefined,
            [msg("I'll go find Naruto Uzumaki at Ichiraku.")],
            10
        );
        expect(found).toContain('Naruto Uzumaki');
    });

    it('matches the first name alone (most chat references)', () => {
        const found = getActiveCanonNames(
            card,
            undefined,
            [msg('Sasuke smirked and walked off.')],
            10
        );
        expect(found).toContain('Sasuke Uchiha');
    });

    it('returns no one if no cast member is mentioned', () => {
        const found = getActiveCanonNames(
            card,
            undefined,
            [msg('A merchant haggles in the marketplace.')],
            10
        );
        expect(found).toEqual([]);
    });

    it('only scans the last N messages (depth)', () => {
        const history: Message[] = [];
        history.push(msg('Naruto was here long ago.'));
        for (let i = 0; i < 12; i++) history.push(msg('Just a filler message.'));
        const found = getActiveCanonNames(card, undefined, history, 10);
        expect(found).not.toContain('Naruto Uzumaki');
    });
});

describe('STEP 2 — buildDynamicContextBlock renders FULL ENABLED dossiers before the journal', () => {
    it('injects a full enabled dossier when active', () => {
        const dynamic = buildDynamicContextBlock({
            canonDossiers: [fullDossier('Naruto Uzumaki')],
        });
        expect(dynamic).toContain('[CANON — ground truth for the characters below');
        expect(dynamic).toContain('### Naruto Uzumaki (as of S1E5)');
        expect(dynamic).toContain('young shinobi');
        // Anti-contradiction guardrail wording
        expect(dynamic).toContain('Never contradict their personality');
    });

    it('layers the in-this-RP journal right after canon in the dynamic zone, keeping system prompt clean', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
        });
        const dynamic = buildDynamicContextBlock({
            canonDossiers: [fullDossier('Naruto Uzumaki')],
            rpJournal: { 'Naruto Uzumaki': ['Lost his headband in the river.'] },
            activeCastNames: ['Naruto Uzumaki'],
        });
        expect(prompt).not.toContain('[CANON —');
        expect(prompt).not.toContain('[IN THIS RP —');
        expect(dynamic).toContain('### Naruto Uzumaki (as of S1E5)');
        expect(dynamic).toContain('[IN THIS RP — Naruto Uzumaki');
        expect(dynamic).toContain('Lost his headband in the river');
        expect(dynamic.indexOf('[CANON —')).toBeLessThan(dynamic.indexOf('[IN THIS RP —'));
    });

    it('renders nothing when the dossier list is empty (no active casting)', () => {
        const prompt = buildSystemPrompt(card, [], { template: '{{scenario}}' });
        const dynamic = buildDynamicContextBlock({});
        expect(prompt).not.toContain('[CANON —');
        expect(dynamic).not.toContain('[CANON —');
        expect(dynamic).not.toContain('[IN THIS RP —');
    });

    it('the REAL isInjectable filter drops stubs and disabled dossiers (buildCanonOptions)', async () => {
        // All three cast members are mentioned; only Naruto has a FULL ENABLED dossier
        // (Sasuke = stub, Sakura = disabled — see the db mock at the top of the file).
        const opts = await buildCanonOptions(card, undefined, [
            msg('Naruto Uzumaki, Sasuke Uchiha and Sakura Haruno enter the clearing.'),
        ]);
        expect(opts.canonDossiers?.map((d) => d.character)).toEqual(['Naruto Uzumaki']);
        expect(opts.injectionMeta?.ignoredStubs).toEqual(['Sasuke Uchiha']);
        expect(opts.injectionMeta?.ignoredDisabled).toEqual(['Sakura Haruno']);
        // And the dynamic block renders ONLY the injectable one.
        const dynamic = buildDynamicContextBlock({
            canonDossiers: opts.canonDossiers,
        });
        expect(dynamic).toContain('### Naruto Uzumaki (as of S1E5)');
        expect(dynamic).not.toContain('Sasuke Uchiha');
        expect(dynamic).not.toContain('Sakura Haruno');
    });

    it('orders active dossiers by recency in stickyCast (most recently seen first)', async () => {
        const { getCanonDossiersByWork } = await import('@/lib/db');
        vi.mocked(getCanonDossiersByWork).mockResolvedValueOnce([
            fullDossier('Alice'),
            fullDossier('Zoro'),
            fullDossier('Mina'),
        ]);
        const multiCard: CharacterCard = {
            ...card,
            canonCast: ['Alice', 'Zoro', 'Mina'],
        };
        const conv = {
            id: 'conv1',
            characterId: multiCard.id,
            title: 'Recency',
            stickyCast: { Alice: 2, Mina: 8, Zoro: 5 },
            createdAt: new Date(0),
            updatedAt: new Date(0),
        } as Conversation;
        // 10 filler messages, with Zoro mentioned in the last one (lastSeen = 10).
        const history = [
            ...Array.from({ length: 9 }, () => msg('Quiet road.')),
            msg('Zoro draws his blade.'),
        ];
        const opts = await buildCanonOptions(multiCard, conv, history);
        // Zoro (10) > Mina (8) > Alice (2) — recency beats alphabetical order.
        expect(opts.canonDossiers?.map((d) => d.character)).toEqual(['Zoro', 'Mina', 'Alice']);
    });
});

describe('STEP 3 — Arc + due-to-appear hint reaches the prompt', () => {
    const conv: Pick<Conversation, 'arc'> = {
        arc: { enabled: true, work: 'naruto', currentPosition: 'Kazekage Rescue Mission' },
    };
    it('injects the Director framing + arc map (stable) and the cursor + due-to-appear (dynamic)', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: conv.arc,
            arcOutline: '1. Kazekage Rescue Mission\n2. Tenchi Bridge',
        });
        expect(prompt).toContain('NARRATIVE DIRECTOR');
        expect(prompt).toContain('Kazekage Rescue Mission');

        const dynamic = buildDynamicContextBlock({
            arcPosition: conv.arc?.currentPosition,
            dueToAppear: ['Gaara', 'Kankuro'],
        });
        expect(dynamic).toContain('Kazekage Rescue Mission');
        expect(dynamic).toContain('Gaara, Kankuro');
        // Specifies non-railroad + butterfly tolerance
        expect(dynamic).toContain('may diverge from canon');
    });
});

describe('STEP 4 — Arc Compass is ON by default', () => {
    it('injects the Director block when `enabled` is undefined (new conversation)', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: { work: 'naruto', currentPosition: 'S1E1' }, // no `enabled` set
            arcOutline: '1. Kazekage Rescue Mission',
        });
        expect(prompt).toContain('NARRATIVE DIRECTOR');
        expect(prompt).toContain('Kazekage Rescue Mission');
    });

    it('only an explicit `enabled: false` skips the Director block', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: { enabled: false, work: 'naruto', currentPosition: 'S1E1' },
            arcOutline: '1. Kazekage Rescue Mission',
        });
        expect(prompt).not.toContain('NARRATIVE DIRECTOR');
    });

    it('omits the block entirely when there is no arc data at all (no work, no position)', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: {}, // truly empty
        });
        expect(prompt).not.toContain('NARRATIVE DIRECTOR');
    });
});
