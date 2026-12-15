/**
 * Exporting a conversation used to drop its Chronicle. That was harmless while facts and
 * vector chunks could rebuild themselves; now the Chronicle IS the long-term memory, it can be
 * edited by hand, and regenerating it costs dozens of background calls.
 */

import { describe, it, expect, vi } from 'vitest';
import type { MemorySummary } from '@/types/rag';
import type { Conversation, LorebookEntry, SceneBeatRecord, StoryState } from '@/types';

vi.mock('@/stores', () => ({ useChatStore: {}, useCharacterStore: {} }));
vi.mock('@/lib/db', () => ({ getSummariesByConversation: vi.fn(), saveSummary: vi.fn() }));
vi.mock('@/components/ui/api-notification', () => ({ useNotificationStore: {} }));

import {
    extractImportedWorldEntries,
    redactSceneBeatForSharing,
    redactStoryStateForSharing,
    remapSummariesForImport,
    serializeConversationForExport,
} from '@/lib/conversation-transfer';

function summary(
    id: string,
    level: 0 | 1 | 2,
    range: [number, number],
    childIds: string[] = [],
    extra: Partial<MemorySummary> = {}
): MemorySummary {
    return {
        id,
        conversationId: 'old-conv',
        level,
        messageRange: range,
        content: `content of ${id}`,
        keyFacts: [`fact of ${id}`],
        childIds,
        createdAt: 1,
        branchPath: ['old-m1', 'old-m2'],
        ...extra,
    };
}

/** Arc → 3 Sections → 6 Fragments. */
function pyramid(): MemorySummary[] {
    const frags = Array.from({ length: 6 }, (_, i) => summary(`f${i}`, 0, [i * 10, (i + 1) * 10]));
    const sections = [
        summary('s0', 1, [0, 20], ['f0', 'f1']),
        summary('s1', 1, [20, 40], ['f2', 'f3']),
        summary('s2', 1, [40, 60], ['f4', 'f5'], { isManuallyEdited: true, editedAt: 999 }),
    ];
    const arc = summary('a0', 2, [0, 60], ['s0', 's1', 's2']);
    return [...frags, ...sections, arc];
}

describe('remapSummariesForImport', () => {
    const NEW_CONV = 'new-conv';
    const MESSAGE_ID_MAP = new Map<string, string>([
        ['old-m1', 'n1'],
        ['old-m2', 'n2'],
        ['old-m3', 'n3'],
    ]);

    it('re-keys every summary onto the new conversation', () => {
        const out = remapSummariesForImport(pyramid(), NEW_CONV, MESSAGE_ID_MAP);

        expect(out).toHaveLength(10);
        for (const s of out) {
            expect(s.conversationId).toBe(NEW_CONV);
            expect('branchPath' in s).toBe(false);
        }
        // Fresh ids, none reused from the export.
        const oldIds = new Set(pyramid().map((s) => s.id));
        for (const s of out) expect(oldIds.has(s.id)).toBe(false);
    });

    it('import remaps anchorMessageId', () => {
        const anchored = summary('f-anchor', 0, [0, 10], [], {
            anchorMessageId: 'old-m2',
            branchPath: undefined,
        });
        const unmapped = summary('f-missing', 0, [10, 20], [], {
            anchorMessageId: 'old-not-in-export',
            branchPath: undefined,
        });

        const out = remapSummariesForImport([anchored, unmapped], NEW_CONV, MESSAGE_ID_MAP);
        expect(out[0].anchorMessageId).toBe('n2');
        expect('branchPath' in out[0]).toBe(false);
        expect(out[1].anchorMessageId).toBeUndefined();
        expect('branchPath' in out[1]).toBe(false);
    });

    it('import converts legacy branchPath to a remapped anchor', () => {
        const bpLong = Array.from({ length: 15 }, (_, i) => `old-m-${i}`);
        const bpShort = ['old-s-0', 'old-s-1', 'old-s-2'];
        const idMap = new Map<string, string>([
            ...bpLong.map((id, i): [string, string] => [id, `new-m-${i}`]),
            ...bpShort.map((id, i): [string, string] => [id, `new-s-${i}`]),
        ]);

        const legacyLong = summary('leg-long', 0, [0, 10], [], { branchPath: bpLong });
        const legacyShort = summary('leg-short', 0, [0, 10], [], { branchPath: bpShort });
        const legacyNone = summary('leg-none', 0, [0, 10], [], { branchPath: undefined });

        const out = remapSummariesForImport([legacyLong, legacyShort, legacyNone], NEW_CONV, idMap);

        expect(out[0].anchorMessageId).toBe('new-m-9');
        expect('branchPath' in out[0]).toBe(false);

        expect(out[1].anchorMessageId).toBe('new-s-2');
        expect('branchPath' in out[1]).toBe(false);

        expect(out[2].anchorMessageId).toBeUndefined();
        expect('branchPath' in out[2]).toBe(false);
    });

    it('remaps childIds so the nesting survives — no dangling references', () => {
        const out = remapSummariesForImport(pyramid(), NEW_CONV, MESSAGE_ID_MAP);
        const byId = new Map(out.map((s) => [s.id, s]));

        const arc = out.find((s) => s.level === 2)!;
        expect(arc.childIds).toHaveLength(3);
        for (const childId of arc.childIds) {
            const child = byId.get(childId);
            expect(child).toBeDefined();
            expect(child!.level).toBe(1);
        }

        // And one level down: each Section still points at its two Fragments.
        for (const childId of arc.childIds) {
            const section = byId.get(childId)!;
            expect(section.childIds).toHaveLength(2);
            for (const grandChildId of section.childIds) {
                expect(byId.get(grandChildId)?.level).toBe(0);
            }
        }
    });

    it('preserves ranges, content and the hand-edited flag', () => {
        const out = remapSummariesForImport(pyramid(), NEW_CONV, MESSAGE_ID_MAP);

        const arc = out.find((s) => s.level === 2)!;
        expect(arc.messageRange).toEqual([0, 60]);
        expect(arc.content).toBe('content of a0');
        expect(arc.keyFacts).toEqual(['fact of a0']);

        const edited = out.filter((s) => s.isManuallyEdited);
        expect(edited).toHaveLength(1);
        expect(edited[0].editedAt).toBe(999);
    });

    it('drops references to children that were not exported, rather than dangling', () => {
        const orphanParent = summary('s9', 1, [0, 20], ['missing-1', 'f0']);
        const out = remapSummariesForImport(
            [summary('f0', 0, [0, 10]), orphanParent],
            NEW_CONV,
            new Map()
        );

        const section = out.find((s) => s.level === 1)!;
        expect(section.childIds).toHaveLength(1);
        expect(out.find((s) => s.id === section.childIds[0])?.level).toBe(0);
    });

    it('handles an empty Chronicle without throwing', () => {
        expect(remapSummariesForImport([], NEW_CONV, MESSAGE_ID_MAP)).toEqual([]);
    });
});

describe('directed V2 sharing privacy', () => {
    it('keeps generated public identity but removes private motivation', () => {
        const state = {
            id: 'state',
            conversationId: 'conversation',
            revision: 1,
            source: 'generated',
            scene: { participants: [] },
            plot: { openThreads: [], nextMoves: [] },
            characters: {
                'generated:iris': {
                    ref: {
                        id: 'generated:iris',
                        source: 'generated',
                        displayName: 'Iris',
                        readiness: 'ready',
                    },
                    publicProfile: { description: 'Une messagère.' },
                    privateGoal: 'Voler la clef.',
                    stance: 'Méfiance',
                    commitments: ['Mentir'],
                },
            },
            locks: {},
            createdAt: 0,
        } satisfies StoryState;
        const shared = redactStoryStateForSharing(state);
        expect(shared.characters?.['generated:iris'].publicProfile?.description).toBe(
            'Une messagère.'
        );
        expect(shared.characters?.['generated:iris'].privateGoal).toBeUndefined();
        expect(shared.characters?.['generated:iris'].stance).toBeUndefined();
        expect(shared.characters?.['generated:iris'].commitments).toEqual([]);
    });

    it('removes intentions, provisional casting and detailed judge reasons', () => {
        const beat = {
            id: 'beat',
            conversationId: 'conversation',
            triggerMessageId: 'message',
            branchTipId: 'message',
            generationId: 'generation',
            status: 'failed',
            intents: [
                {
                    characterRefId: 'generated:iris',
                    name: 'Iris',
                    attention: 'full',
                    privateGoal: 'Secret',
                },
            ],
            provisionalProfiles: [],
            outputMessageIds: [],
            errors: [],
            timings: {},
            audit: {
                status: 'warning',
                source: 'local+llm',
                issues: [
                    {
                        code: 'positivity-bias',
                        severity: 'warning',
                        message: 'Detailed private rationale',
                    },
                ],
                rewritten: false,
                createdAt: 0,
            },
            createdAt: 0,
            updatedAt: 0,
        } satisfies SceneBeatRecord;
        const shared = redactSceneBeatForSharing(beat);
        expect(shared.intents).toEqual([]);
        expect(shared.provisionalProfiles).toEqual([]);
        expect(shared.audit?.issues[0].message).toBe('positivity-bias');
    });
});

describe('conversation worldEntries export/import', () => {
    it('worldEntries survive export/import', () => {
        const entries: LorebookEntry[] = [
            {
                title: 'Guilde des Horlogers',
                keys: ['horlogers', 'guilde'],
                content: 'Contrôle le quartier nord et vend des clés mécaniques.',
                enabled: true,
                source: 'auto',
                updatedAt: 1700000000000,
            },
        ];
        const conv: Conversation = {
            id: 'conv-1',
            characterId: 'char-1',
            title: 'Chroniques',
            worldEntries: entries,
            createdAt: new Date(0),
            updatedAt: new Date(0),
        };

        const exported = JSON.parse(
            JSON.stringify(serializeConversationForExport(conv, []))
        ) as Partial<Conversation>;
        const restored = extractImportedWorldEntries(exported);

        expect(restored).toEqual(entries);
    });
});
