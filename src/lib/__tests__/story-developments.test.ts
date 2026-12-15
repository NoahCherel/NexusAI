import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundAICall } from '@/lib/ai/background-ai';
import {
    applyWorldUpserts,
    consolidateJournal,
    extractStoryDevelopments,
    JOURNAL_MAX_DURABLE_FACTS,
} from '@/lib/lorebook-extractor';
import {
    buildDynamicContextBlock,
    RP_JOURNAL_MAX_NOTES,
    RP_JOURNAL_TOKEN_BUDGET,
} from '@/lib/ai/context-builder';
import { countTokens } from '@/lib/tokenizer';
import { useSettingsStore } from '@/stores';
import { LorebookCategory, type LorebookEntry } from '@/types/character';

vi.mock('@/lib/ai/background-ai', () => ({
    backgroundAICall: vi.fn(),
}));

describe('applyWorldUpserts', () => {
    it('upsert merges by accent-folded title', () => {
        const existing: LorebookEntry[] = [
            {
                title: 'Académie de Konoha',
                keys: ['académie'],
                content: 'Ancien bâtiment de formation.',
                enabled: true,
                source: 'auto',
            },
        ];

        const updated = applyWorldUpserts(
            existing,
            [
                {
                    title: 'academie de konoha',
                    keys: ['école ninja'],
                    content: 'Reconstruite après la tempête avec un nouveau terrain.',
                    category: LorebookCategory.LOCATION,
                },
            ],
            []
        );

        expect(updated).toHaveLength(1);
        expect(updated[0].content).toBe('Reconstruite après la tempête avec un nouveau terrain.');
        expect(updated[0].source).toBe('auto');
        expect(updated[0].updatedAt).toBeTypeOf('number');
    });

    it('upsert never overwrites manual entries', () => {
        const existing: LorebookEntry[] = [
            {
                title: 'Tour Grise',
                keys: ['tour grise', 'bastion'],
                content: 'Texte écrit à la main par le joueur.',
                enabled: true,
                source: 'manual',
                updatedAt: 123,
            },
        ];

        const updated = applyWorldUpserts(
            existing,
            [
                {
                    title: 'Tour Grise',
                    keys: ['tour grise'],
                    content: 'Texte généré qui ne doit pas écraser le manuel.',
                },
            ],
            []
        );

        expect(updated).toHaveLength(1);
        expect(updated[0].content).toBe('Texte écrit à la main par le joueur.');
        expect(updated[0].source).toBe('manual');
        expect(updated[0].updatedAt).toBe(123);
    });

    it('upsert skips roster names', () => {
        const updated = applyWorldUpserts(
            [],
            [
                {
                    title: 'Éléna',
                    keys: ['Elena'],
                    content: 'Un personnage du roster.',
                },
                {
                    title: 'Noah',
                    keys: ['Noah'],
                    content: 'Le persona joueur.',
                },
                {
                    title: 'Forge des Brumes',
                    keys: ['forge'],
                    content: 'Atelier caché sous la cascade.',
                    category: LorebookCategory.LOCATION,
                },
            ],
            ['Elena', 'Noah']
        );

        expect(updated).toHaveLength(1);
        expect(updated[0].title).toBe('Forge des Brumes');
    });

    it('keys are merged without duplicates', () => {
        const existing: LorebookEntry[] = [
            {
                title: 'Épée Solaire',
                keys: ['Épée Solaire', 'Lame'],
                content: 'Arme ancienne.',
                enabled: true,
                source: 'auto',
            },
        ];

        const updated = applyWorldUpserts(
            existing,
            [
                {
                    title: 'Épée Solaire',
                    keys: ['epee solaire', 'Relique', 'lame', 'Soleil'],
                    content: 'Arme ancienne capable de briser les sceaux.',
                },
            ],
            []
        );

        expect(updated[0].keys).toEqual(['Épée Solaire', 'Lame', 'Relique', 'Soleil']);
    });
});

describe('extractStoryDevelopments', () => {
    beforeEach(() => {
        vi.mocked(backgroundAICall).mockReset();
    });

    it('malformed model JSON yields empty developments', async () => {
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: 'Sorry, I cannot output JSON right now {broken',
            usedModel: 'mock',
            usedProvider: 'nanogpt',
        });

        const result = await extractStoryDevelopments('Un événement survient.', {
            roster: ['Rukia'],
            userName: 'Noah',
            existing: [],
            cardKnown: [],
        });

        expect(result).toEqual({ characterNotes: [], world: [] });
    });

    it('extractor runs with only a NanoGPT key', async () => {
        useSettingsStore.setState({
            apiKeys: [
                {
                    provider: 'nanogpt',
                    encryptedKey: 'enc-nanogpt-only',
                    isValid: true,
                },
            ],
        });
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify({
                characterNotes: [
                    { character: 'Rukia', note: 'A perdu son sabre dans la rivière.' },
                ],
                world: [
                    {
                        title: 'Pont de Cendre',
                        keys: ['Pont de Cendre', 'pont'],
                        content: 'Pont de pierre gardé par la milice nocturne.',
                        category: 'location',
                    },
                ],
            }),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const result = await extractStoryDevelopments(
            'Sur le Pont de Cendre, Rukia laisse échapper son sabre.',
            {
                roster: ['Rukia'],
                userName: 'Noah',
                existing: [],
                cardKnown: ['Soul Society'],
            }
        );

        expect(result.characterNotes).toEqual([
            { character: 'Rukia', note: 'A perdu son sabre dans la rivière.' },
        ]);
        expect(result.world).toHaveLength(1);
        expect(result.world[0].title).toBe('Pont de Cendre');
        expect(vi.mocked(backgroundAICall)).toHaveBeenCalledTimes(1);
        const callArgs = vi.mocked(backgroundAICall).mock.calls[0][0];
        expect(callArgs.apiKey).toBeUndefined();
        expect(callArgs.disableReasoning).toBe(true);
    });
});

describe('consolidateJournal & injection caps', () => {
    beforeEach(() => {
        vi.mocked(backgroundAICall).mockReset();
    });

    it('consolidation keeps the 4 newest notes verbatim', async () => {
        const notes = Array.from({ length: 14 }, (_, i) => `Note ${i + 1}`);
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify([
                'A perdu son bras gauche au combat.',
                'Possède la clé en argent du sanctuaire.',
            ]),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const consolidated = await consolidateJournal('Kael', notes);

        expect(consolidated).toEqual([
            'A perdu son bras gauche au combat.',
            'Possède la clé en argent du sanctuaire.',
            'Note 11',
            'Note 12',
            'Note 13',
            'Note 14',
        ]);
    });

    it('failure leaves the journal unchanged (returns null)', async () => {
        const notes = Array.from({ length: 13 }, (_, i) => `Note ${i + 1}`);
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: 'not valid json',
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });
        expect(await consolidateJournal('Kael', notes)).toBeNull();

        vi.mocked(backgroundAICall).mockResolvedValueOnce(null);
        expect(await consolidateJournal('Kael', notes)).toBeNull();
    });

    it('caps consolidated durable facts at 8 with a warning when model returns more', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const notes = Array.from({ length: 15 }, (_, i) => `Note ${i + 1}`);
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify(Array.from({ length: 10 }, (_, i) => `Durable ${i + 1}`)),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const consolidated = await consolidateJournal('Kael', notes);

        expect(consolidated).toHaveLength(JOURNAL_MAX_DURABLE_FACTS + 4);
        expect(consolidated?.slice(0, JOURNAL_MAX_DURABLE_FACTS)).toEqual(
            Array.from({ length: JOURNAL_MAX_DURABLE_FACTS }, (_, i) => `Durable ${i + 1}`)
        );
        expect(consolidated?.slice(-4)).toEqual(['Note 12', 'Note 13', 'Note 14', 'Note 15']);
        expect(warnSpy).toHaveBeenCalled();
        warnSpy.mockRestore();
    });

    it('consolidation input includes previous durable facts', async () => {
        // Pass 1 consolidated earlier notes into 2 durable facts + 4 recent = 6 notes.
        // Then 7 new notes arrive (total 13 > 12), triggering Pass 2.
        const pass2Notes = [
            'A perdu son bras gauche au combat.',
            'A prêté serment de protéger la princesse.',
            ...Array.from({ length: 11 }, (_, i) => `Tour récent ${i + 1}`),
        ];
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify([
                'A perdu son bras gauche au combat.',
                'A prêté serment de protéger la princesse.',
                'A découvert le repaire des rebelles.',
            ]),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const consolidated = await consolidateJournal('Kael', pass2Notes);
        expect(consolidated).not.toBeNull();

        const userPrompt = vi.mocked(backgroundAICall).mock.calls[0][0].userPrompt;
        expect(userPrompt).toContain('A perdu son bras gauche au combat.');
        expect(userPrompt).toContain('A prêté serment de protéger la princesse.');
        expect(consolidated).toContain('A perdu son bras gauche au combat.');
        expect(consolidated?.slice(-4)).toEqual([
            'Tour récent 8',
            'Tour récent 9',
            'Tour récent 10',
            'Tour récent 11',
        ]);
    });

    it('durable facts survive later injection caps (12 notes / 800 tokens)', async () => {
        expect(RP_JOURNAL_MAX_NOTES).toBe(12);
        expect(RP_JOURNAL_TOKEN_BUDGET).toBe(800);

        const rawNotes = [
            'Kael a perdu son bras gauche lors du siège.',
            ...Array.from({ length: 15 }, (_, i) => `Épisode passager ${i + 1}.`),
        ];
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify(['Kael a perdu son bras gauche lors du siège.']),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const consolidated = await consolidateJournal('Kael', rawNotes);
        expect(consolidated).not.toBeNull();
        expect(consolidated!.length).toBeLessThanOrEqual(RP_JOURNAL_MAX_NOTES);

        const block = buildDynamicContextBlock({
            rpJournal: { Kael: consolidated! },
            activeCastNames: ['Kael'],
        });
        expect(block).toContain('Kael a perdu son bras gauche lors du siège.');
        expect(block).toContain('Épisode passager 15.');

        // Also verify the 800-token cap still holds across multiple verbose characters.
        const names = ['Alice', 'Bob', 'Clara', 'Dorian', 'Elena'];
        const longNote =
            'After a fierce confrontation in the eastern courtyard, the alliance shifted and an oath was sworn over the broken relic before dawn.';
        const rpJournal: Record<string, string[]> = {};
        for (const name of names) {
            rpJournal[name] = Array.from({ length: 12 }, (_, i) => `${name} ${i + 1}: ${longNote}`);
        }
        const multiBlock = buildDynamicContextBlock({ rpJournal, activeCastNames: names });
        const overhead = countTokens(
            buildDynamicContextBlock({
                rpJournal: Object.fromEntries(names.map((n) => [n, ['x']])),
                activeCastNames: names,
            })
        );
        expect(countTokens(multiBlock)).toBeLessThanOrEqual(RP_JOURNAL_TOKEN_BUDGET + overhead);
    });
});
