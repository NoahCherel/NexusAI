import { describe, expect, it } from 'vitest';
import { getActiveLorebookEntries } from '@/lib/ai/context-builder';
import { resolveActiveLorebookEntries } from '@/lib/ai/rag-service';
import type { Lorebook } from '@/types/character';
import type { Message } from '@/types/chat';

function makeMsg(id: string, content: string): Message {
    return {
        id,
        conversationId: 'conv-1',
        parentId: null,
        role: 'user',
        content,
        isActiveBranch: true,
        createdAt: new Date(0),
        messageOrder: 1,
        regenerationIndex: 0,
    };
}

describe('lexical lorebook matching (model-free)', () => {
    it('keyword entry fires on accented plural and French elisions, rejecting substrings', async () => {
        const lorebook: Lorebook = {
            name: 'World',
            entries: [
                {
                    keys: ['épée'],
                    content: 'Une lame ancienne forgée dans les montagnes.',
                    enabled: true,
                },
                {
                    keys: ['academie'],
                    content: 'Centre de formation des jeunes mages.',
                    enabled: true,
                },
                {
                    keys: ['Naru'],
                    content: 'Ne doit pas se déclencher sur Naruto.',
                    enabled: true,
                },
            ],
        };

        const active = await resolveActiveLorebookEntries({
            messages: [
                makeMsg('m1', "Naruto observa les Épées exposées dans la cour de l'Académie."),
            ],
            lorebook,
            preset: { useLorebooks: true },
            characterName: 'Héroïne',
            tokenBudget: 2000,
        });

        const contents = active.map((e) => e.content);
        expect(contents).toContain('Une lame ancienne forgée dans les montagnes.');
        expect(contents).toContain('Centre de formation des jeunes mages.');
        expect(contents).not.toContain('Ne doit pas se déclencher sur Naruto.');
    });

    it('keeps raw includes matching for case_sensitive entries', () => {
        const lorebook: Lorebook = {
            name: 'Case',
            entries: [
                {
                    keys: ['S.H.I.E.L.D.'],
                    content: 'Agence secrète.',
                    enabled: true,
                    case_sensitive: true,
                },
            ],
        };

        const miss = getActiveLorebookEntries([makeMsg('m1', 's.h.i.e.l.d. est là')], lorebook);
        expect(miss).toHaveLength(0);

        const hit = getActiveLorebookEntries([makeMsg('m1', 'S.H.I.E.L.D. est là')], lorebook);
        expect(hit).toHaveLength(1);
    });

    it('recursive scanning still chains', () => {
        const lorebook: Lorebook = {
            name: 'Chain',
            entries: [
                {
                    keys: ['citadelle'],
                    content: "La citadelle abrite les Épées sacrées de l'Ordre.",
                    enabled: true,
                },
                {
                    keys: ['épée'],
                    content: 'Ces lames sont liées par un pacte de sang.',
                    enabled: true,
                },
            ],
        };

        const active = getActiveLorebookEntries(
            [makeMsg('m1', 'Ils approchent la Citadelle.')],
            lorebook,
            {
                recursive: true,
                tokenBudget: 2000,
            }
        );

        expect(active.map((e) => e.content)).toEqual(
            expect.arrayContaining([
                "La citadelle abrite les Épées sacrées de l'Ordre.",
                'Ces lames sont liées par un pacte de sang.',
            ])
        );
    });

    it('world entries fire like card entries', async () => {
        const active = await resolveActiveLorebookEntries({
            messages: [makeMsg('m1', "Ils pénètrent dans l'Auberge du Corbeau.")],
            lorebook: null,
            preset: { useLorebooks: true },
            characterName: 'Héroïne',
            tokenBudget: 2000,
            extraEntries: [
                {
                    title: 'Auberge du Corbeau',
                    keys: ['auberge', 'corbeau'],
                    content: 'Repaire des contrebandiers près du port sud.',
                    enabled: true,
                    source: 'auto',
                },
            ],
        });

        expect(active).toHaveLength(1);
        expect(active[0].content).toBe('Repaire des contrebandiers près du port sud.');
    });

    it('card entries keep priority over world entries under budget', async () => {
        const cardContent =
            'Description officielle écrite par le créateur de la carte sur la Tour Grise et son histoire ancienne.';
        const worldContent =
            'Note automatique ajoutée en cours de partie sur la Tour Grise et ses gardes actuels.';

        const active = await resolveActiveLorebookEntries({
            messages: [makeMsg('m1', 'Nous observons la Tour Grise depuis la colline.')],
            lorebook: {
                name: 'Card',
                entries: [
                    {
                        keys: ['Tour Grise'],
                        content: cardContent,
                        enabled: true,
                        priority: 1,
                    },
                ],
            },
            preset: { useLorebooks: true },
            characterName: 'Héroïne',
            // Tight budget: enough for ONE entry, never both.
            tokenBudget: 35,
            extraEntries: [
                {
                    title: 'Tour Grise',
                    keys: ['Tour Grise'],
                    content: worldContent,
                    enabled: true,
                    priority: 99,
                    source: 'auto',
                },
            ],
        });

        expect(active.map((e) => e.content)).toEqual([cardContent]);
    });
});
