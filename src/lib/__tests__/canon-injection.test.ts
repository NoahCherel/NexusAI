import { describe, it, expect } from 'vitest';
import { buildSystemPrompt, buildDynamicContextBlock } from '@/lib/ai/context-builder';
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

describe('buildSystemPrompt & dynamic canon injection', () => {
    it('canon renders in the dynamic block with one shared header', () => {
        const secondDossier: CanonDossier = {
            work: 'Bleach',
            character: 'Ichigo Kurosaki',
            timelineCap: 'S1E20',
            identity: 'Blunt, protective Substitute Soul Reaper.',
            backstory: 'Gained powers from Rukia.',
            relationships: [{ name: 'Rukia', nature: 'mentor' }],
            abilities: 'Zangetsu',
            fetchedAt: 0,
        };
        const block = buildDynamicContextBlock({
            canonDossiers: [dossier, secondDossier],
            rpJournal: { 'Rukia Kuchiki': ['Lost her powers to Ichigo'] },
            activeCastNames: ['Rukia Kuchiki'],
        });

        expect(block.match(/\[CANON — ground truth for the characters below/g)).toHaveLength(1);
        expect(block).toContain('### Rukia Kuchiki (as of S1E20)');
        expect(block).toContain('### Ichigo Kurosaki (as of S1E20)');
        expect(block).toContain('Sode no Shirayuki');
        // Canon opens the dynamic block, BEFORE the RP journal.
        expect(block.indexOf('[CANON —')).toBeLessThan(block.indexOf('[IN THIS RP —'));
    });

    it('canon budget counts headers', () => {
        const bigDossier: CanonDossier = {
            ...dossier,
            character: 'Aizen Sosuke',
            identity: 'Calculated captain of Squad 5. '.repeat(12),
            backstory: 'Orchestrated events in Soul Society for decades. '.repeat(12),
        };
        const bodyOnlyTokens = countTokens(
            `${bigDossier.identity.trim()}\nBackground: ${bigDossier.backstory.trim()}\nCanonical relationships: Ichigo — reluctant ally\nAbilities: Kido, Sode no Shirayuki`
        );
        // Budget fits the raw body, but NOT the shared header + heading + body.
        const tooTight = buildDynamicContextBlock({
            canonDossiers: [bigDossier],
            canonTokenBudget: bodyOnlyTokens,
        });
        expect(tooTight).not.toContain('Aizen Sosuke');

        // Extract just the canon section when budget is tight and confirm it never exceeds budget.
        const tightBudget = 160;
        const small = buildDynamicContextBlock({
            canonDossiers: [dossier, bigDossier],
            canonTokenBudget: tightBudget,
        });
        expect(small).toContain('### Rukia Kuchiki (as of S1E20)');
        expect(small).not.toContain('Aizen Sosuke');
        const canonStart = small.indexOf('[CANON —');
        const canonSection = small.slice(canonStart);
        expect(countTokens(canonSection)).toBeLessThanOrEqual(tightBudget);
    });

    it('most recently seen dossier wins when over budget', () => {
        // Callers pass dossiers sorted most-recently-seen first (via buildCanonOptions).
        // Even though "Zoro" sorts alphabetically after "Alice", Zoro is first in input order
        // (most recently seen) and must win the budget over Alice.
        const sharedBody = 'Skilled fighter traveling across the grand sea in search of destiny. '.repeat(
            6
        );
        const recent: CanonDossier = {
            work: 'One Piece',
            character: 'Zoro',
            timelineCap: 'Ch 50',
            identity: sharedBody,
            backstory: 'Swore a promise to Kuina in East Blue. '.repeat(4),
            relationships: [],
            fetchedAt: 0,
        };
        const older: CanonDossier = {
            work: 'One Piece',
            character: 'Alice',
            timelineCap: 'Ch 10',
            identity: sharedBody,
            backstory: 'Met the crew at an early island port. '.repeat(4),
            relationships: [],
            fetchedAt: 0,
        };

        const block = buildDynamicContextBlock({
            canonDossiers: [recent, older],
            canonTokenBudget: 220,
        });

        expect(block).toContain('### Zoro (as of Ch 50)');
        expect(block).not.toContain('### Alice');
    });

    it('layers the RP journal under a separate "IN THIS RP" block (dynamic zone)', () => {
        const block = buildDynamicContextBlock({
            rpJournal: { 'Rukia Kuchiki': ['Lost her powers to Ichigo'] },
            activeCastNames: ['Rukia Kuchiki'],
        });
        expect(block).toContain('IN THIS RP — Rukia Kuchiki');
        expect(block).toContain('Lost her powers to Ichigo');
    });

    it('does not inject canon when no dossiers are active', () => {
        const prompt = buildSystemPrompt(card, [], { template: '{{scenario}}' });
        const dynamic = buildDynamicContextBlock({});
        expect(prompt).not.toContain('CANON —');
        expect(dynamic).not.toContain('CANON —');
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
});
