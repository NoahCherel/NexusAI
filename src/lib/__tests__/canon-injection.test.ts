import { describe, it, expect } from 'vitest';
import {
    buildSystemPrompt,
    buildDynamicContextBlock,
    RP_JOURNAL_MAX_NOTES,
    RP_JOURNAL_TOKEN_BUDGET,
} from '@/lib/ai/context-builder';
import { countTokens } from '@/lib/tokenizer';
import type { CharacterCard } from '@/types/character';

import type { CanonDossier } from '@/types/canon';

const card: CharacterCard = {
    id: 'c1',
    name: 'BleachRPG',
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    mes_example: '',
};

const dossier: CanonDossier = {
    work: 'Bleach',
    character: 'Rukia Kuchiki',
    timelineCap: 'S1E20',
    identity: 'Composed, formal Soul Reaper; speaks tersely.',
    backstory: 'Assigned to Karakura Town.',
    relationships: [{ name: 'Ichigo', nature: 'reluctant ally' }],
    abilities: 'Kido, Sode no Shirayuki',
    fetchedAt: 0,
};

describe('buildSystemPrompt canon injection', () => {
    it('injects an immutable canon block scoped to the timeline cap', () => {
        const prompt = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            canonDossiers: [dossier],
        });
        expect(prompt).toContain('CANON — Rukia Kuchiki');
        expect(prompt).toContain('S1E20');
        expect(prompt).toContain('Sode no Shirayuki');
    });

    it('layers the RP journal under a separate "IN THIS RP" block (dynamic zone)', () => {
        // The journal grows every beat, so it now lives in the dynamic context block
        // (after history), not in the cache-stable system prompt.
        const block = buildDynamicContextBlock({
            rpJournal: { 'Rukia Kuchiki': ['Lost her powers to Ichigo'] },
            activeCastNames: ['Rukia Kuchiki'],
        });
        expect(block).toContain('IN THIS RP — Rukia Kuchiki');
        expect(block).toContain('Lost her powers to Ichigo');
    });

    it('does not inject canon when no dossiers are active', () => {
        const prompt = buildSystemPrompt(card, [], { template: '{{scenario}}' });
        expect(prompt).not.toContain('CANON —');
    });

    it('injects the Director framing + arc map only when the arc is enabled (stable zone)', () => {
        const disabled = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: { enabled: false, work: 'Bleach' },
            arcOutline: '1. Agent of the Shinigami\n2. Soul Society',
        });
        expect(disabled).not.toContain('NARRATIVE DIRECTOR');

        const enabled = buildSystemPrompt(card, [], {
            template: '{{scenario}}',
            arc: { enabled: true, work: 'Bleach', nextBeat: 'the Soul Society arc' },
            arcOutline: '1. Agent of the Shinigami\n2. Soul Society',
        });
        expect(enabled).toContain('NARRATIVE DIRECTOR');
        expect(enabled).toContain('Agent of the Shinigami');
    });

    it('renders the arc cursor (position/next beat) in the dynamic zone', () => {
        // The cursor moves with the story — it must not invalidate the cached system prompt.
        const block = buildDynamicContextBlock({
            arcPosition: 'S1E20',
            arcNextBeat: 'the Soul Society arc',
        });
        expect(block).toContain('[ARC]');
        expect(block).toContain('S1E20');
        expect(block).toContain('the Soul Society arc');
    });

    it('injects the momentum nudge when present (dynamic zone)', () => {
        const block = buildDynamicContextBlock({
            momentumNudge: 'The scene is stalling — advance one step.',
        });
        expect(block).toContain('MOMENTUM');
        expect(block).toContain('advance one step');
    });

    it('journal injection keeps the 12 newest notes per character in order', () => {
        expect(RP_JOURNAL_MAX_NOTES).toBe(12);
        const notes = Array.from({ length: 30 }, (_, i) => `Development number ${i + 1}`);
        const block = buildDynamicContextBlock({
            rpJournal: { 'Rukia Kuchiki': notes },
            activeCastNames: ['Rukia Kuchiki'],
        });

        // Notes 1..18 must be dropped; notes 19..30 must appear in chronological order.
        for (let i = 1; i <= 18; i++) {
            expect(block).not.toContain(`Development number ${i}\n`);
            expect(block.endsWith(`Development number ${i}`)).toBe(false);
        }
        let prevPos = -1;
        for (let i = 19; i <= 30; i++) {
            const pos = block.indexOf(`Development number ${i}`);
            expect(pos).toBeGreaterThan(prevPos);
            prevPos = pos;
        }
    });

    it('journal injection stays under 800 tokens across characters', () => {
        expect(RP_JOURNAL_TOKEN_BUDGET).toBe(800);
        const names = ['Alice', 'Bob', 'Clara', 'Dorian', 'Elena'];
        const longText =
            'After a fierce confrontation in the eastern courtyard, the alliance shifted and an oath was sworn over the broken relic before dawn.';
        const rpJournal: Record<string, string[]> = {};
        for (const name of names) {
            rpJournal[name] = Array.from(
                { length: 12 },
                (_, i) => `${name} event ${i + 1}: ${longText}`
            );
        }

        const block = buildDynamicContextBlock({
            rpJournal,
            activeCastNames: names,
        });

        // Header overhead: [CURRENT CONTEXT ...] preamble + up to 5 character headers.
        const emptyWrapperOverhead = countTokens(
            buildDynamicContextBlock({
                rpJournal: Object.fromEntries(names.map((n) => [n, ['x']])),
                activeCastNames: names,
            })
        );
        expect(countTokens(block)).toBeLessThanOrEqual(
            RP_JOURNAL_TOKEN_BUDGET + emptyWrapperOverhead
        );
        // Should still have injected real journal content (not empty).
        expect(block).toContain('Alice event 12:');
        // Later characters must be truncated once the 800-token budget is reached.
        expect(block).not.toContain('Elena event 1:');
    });
});
