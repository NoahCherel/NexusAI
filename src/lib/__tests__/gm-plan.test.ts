import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ai/background-ai', () => ({
    backgroundAICall: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
    saveConversation: vi.fn(async () => undefined),
    getCanonDossiersByWork: vi.fn(async () => []),
    getArcOutline: vi.fn(async () => undefined),
    getSummariesByConversation: vi.fn(async () => []),
}));

import { backgroundAICall } from '@/lib/ai/background-ai';
import { getSummariesByConversation } from '@/lib/db';
import {
    buildGmPlannerContract,
    freshPlan,
    GM_PLAN_MAX_AGENDAS,
    GM_PLAN_MAX_STRING,
    GM_PLAN_MAX_THREADS,
    parseGmPlan,
    planNextBeat,
    planToEnsemble,
    resolveUnifiedDecision,
    type GmPlan,
} from '@/lib/ai/gm-plan';
import { applySceneChange, type DirectorDecision } from '@/lib/ai/scene-orchestrator';
import { useChatStore } from '@/stores/chat-store';
import { useSettingsStore } from '@/stores/settings-store';
import type { CharacterCard } from '@/types/character';
import type { Conversation, Message } from '@/types/chat';

describe('gm-plan (Task M1)', () => {
    it('parseGmPlan returns null on garbage', () => {
        expect(parseGmPlan('', 'm1', ['Rukia'])).toBeNull();
        expect(parseGmPlan('not json at all', 'm1', ['Rukia'])).toBeNull();
        expect(parseGmPlan('["array"]', 'm1', ['Rukia'])).toBeNull();
        expect(parseGmPlan('{broken json', 'm1', ['Rukia'])).toBeNull();
        expect(parseGmPlan('{}', 'm1', ['Rukia'])).toBeNull();
    });

    it('drops agendas for unknown names', () => {
        const raw = JSON.stringify({
            sceneGoal: 'Sharpen the distrust at the gate.',
            agendas: [
                { name: 'rukia', intent: 'Wants to inspect the seal before dusk.' },
                { name: 'Stranger', intent: 'Should be dropped because not on stage.' },
                { name: 'Renji', intent: 'Ready to confront the guards if nobody speaks up.' },
            ],
            pressure: 'A patrol horn sounds from the eastern wall.',
        });

        const plan = parseGmPlan(raw, 'm-42', ['Rukia', 'Renji']);
        expect(plan).not.toBeNull();
        expect(plan!.forMessageId).toBe('m-42');
        expect(plan!.agendas).toEqual([
            { name: 'Rukia', intent: 'Wants to inspect the seal before dusk.' },
            { name: 'Renji', intent: 'Ready to confront the guards if nobody speaks up.' },
        ]);
    });

    it('caps agendas 5 / threads 4 / strings 300 chars', () => {
        const longText = 'A'.repeat(450);
        const roster = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];
        const raw = JSON.stringify({
            sceneGoal: longText,
            pressure: longText,
            agendas: roster.map((name, i) => ({ name, intent: `${i}-${longText}` })),
            threads: ['t1', 't2', 't3', 't4', 't5', 't6'].map((t) => `${t}-${longText}`),
        });

        const plan = parseGmPlan(raw, 'm-cap', roster);
        expect(plan).not.toBeNull();
        expect(plan!.agendas).toHaveLength(GM_PLAN_MAX_AGENDAS);
        expect(plan!.threads).toHaveLength(GM_PLAN_MAX_THREADS);
        expect(plan!.sceneGoal!.length).toBeLessThanOrEqual(GM_PLAN_MAX_STRING);
        expect(plan!.pressure!.length).toBeLessThanOrEqual(GM_PLAN_MAX_STRING);
        for (const a of plan!.agendas) {
            expect(a.intent.length).toBeLessThanOrEqual(GM_PLAN_MAX_STRING);
        }
        for (const t of plan!.threads) {
            expect(t.length).toBeLessThanOrEqual(GM_PLAN_MAX_STRING);
        }
    });

    it('restricts introduce to dueToAppear when supplied', () => {
        const raw = JSON.stringify({
            sceneGoal: 'Arrival',
            introduce: 'Byakuya',
            agendas: [{ name: 'Rukia', intent: 'Waits tensely.' }],
        });

        const rejected = parseGmPlan(raw, 'm1', ['Rukia'], { dueToAppear: ['Urahara'] });
        expect(rejected?.introduce).toBeUndefined();

        const accepted = parseGmPlan(raw, 'm1', ['Rukia'], { dueToAppear: ['Byakuya'] });
        expect(accepted?.introduce).toBe('Byakuya');
    });

    it('freshPlan null when the last assistant id differs', () => {
        const plan: GmPlan = {
            forMessageId: 'msg-10',
            createdAt: 1,
            agendas: [{ name: 'Rukia', intent: 'Watches the door.' }],
            threads: [],
        };

        expect(freshPlan(plan, 'msg-10')).toBe(plan);
        expect(freshPlan(plan, 'msg-11')).toBeNull();
        expect(freshPlan(plan, undefined)).toBeNull();
        expect(freshPlan(undefined, 'msg-10')).toBeNull();
    });

    it('planToEnsemble maps agendas to directions', () => {
        const plan: GmPlan = {
            forMessageId: 'msg-1',
            createdAt: 1,
            sceneGoal: 'Force a choice at the harbor.',
            agendas: [
                { name: 'Rukia', intent: 'Wants to slip away before the captain arrives.' },
                { name: 'Renji', intent: 'Will block the pier if left unchallenged.' },
            ],
            pressure: 'Lanterns bob closer along the fogged pier.',
            threads: ['Find the missing key', 'Pay the smuggler'],
            introduce: 'Urahara',
        };

        expect(planToEnsemble(plan)).toEqual({
            sceneGoal: 'Force a choice at the harbor.',
            directions: [
                { name: 'Rukia', direction: 'Wants to slip away before the captain arrives.' },
                { name: 'Renji', direction: 'Will block the pier if left unchallenged.' },
            ],
            pressure: 'Lanterns bob closer along the fogged pier.',
            threads: ['Find the missing key', 'Pay the smuggler'],
            introduce: 'Urahara',
        });
    });

    it('buildGmPlannerContract passes dated open threads verbatim and enforces player autonomy', () => {
        const dated =
            'Open threads (as of messages 51-100; some may have been resolved since): Find the seal; Pay the debt';
        const contract = buildGmPlannerContract({
            roster: ['Rukia', 'Renji'],
            userName: 'Noah',
            dueToAppear: ['Urahara'],
            openThreadsLine: dated,
            arcNextBeat: 'Soul Society infiltration',
        });

        expect(contract).toContain('BEFORE the player acts');
        expect(contract).toContain('if the player does nothing');
        expect(contract).toContain("if the player's action leaves room");
        expect(contract).toContain("Never decide Noah's");
        expect(contract).toContain(dated);
        expect(contract).toContain('Urahara');
    });
});

describe('resolveUnifiedDecision & roster safety', () => {
    const samplePlan: GmPlan = {
        forMessageId: 'm-1',
        createdAt: 1,
        sceneGoal: 'Tension at the shrine.',
        agendas: [
            { name: 'Rukia', intent: 'Probes the seal.' },
            { name: 'Renji', intent: 'Keeps watch.' },
            { name: 'Ichigo', intent: 'Steps forward.' },
        ],
        pressure: 'Footsteps echo up the stone stairs.',
        threads: ['Missing key'],
        introduce: 'Urahara',
        sceneChange: {
            enter: ['Chad'],
            exit: ['Renji'], // Must NEVER remove Renji from a pre-computed plan!
        },
    };

    it('resolveUnifiedDecision does not call the fallback with a fresh plan', async () => {
        const fallback = vi.fn(async (): Promise<DirectorDecision> => ({ speakers: [] }));
        const decision = await resolveUnifiedDecision(samplePlan, fallback, 2);

        expect(fallback).not.toHaveBeenCalled();
        expect(decision.sceneGoal).toBe('Tension at the shrine.');
        // Respects maxSceneSpeakers = 2
        expect(decision.speakers).toEqual([
            { name: 'Rukia', direction: 'Probes the seal.' },
            { name: 'Renji', direction: 'Keeps watch.' },
        ]);
        expect(decision.sceneChange?.enter).toEqual(['Chad', 'Urahara']);
        expect(decision.sceneChange?.exit).toBeUndefined();
    });

    it('calls it without one', async () => {
        const fallbackDecision: DirectorDecision = {
            speakers: [{ name: 'Rukia', direction: 'Fallback direction.' }],
            sceneGoal: 'Fallback goal.',
        };
        const fallback = vi.fn(async () => fallbackDecision);

        const decision = await resolveUnifiedDecision(null, fallback);
        expect(fallback).toHaveBeenCalledTimes(1);
        expect(decision).toBe(fallbackDecision);
    });

    it('fresh plan never removes a character from the roster', async () => {
        // Even if the model emitted an `exit` array in raw JSON, neither parseGmPlan nor
        // resolveUnifiedDecision allows a pre-computed plan to drop an on-stage character.
        const rawWithExit = JSON.stringify({
            sceneGoal: 'Move along.',
            agendas: [{ name: 'Rukia', intent: 'Watches quietly.' }],
            introduce: 'Urahara',
            sceneChange: {
                enter: ['Chad'],
                exit: ['Renji'],
            },
        });
        const parsed = parseGmPlan(rawWithExit, 'm-1', ['Rukia', 'Renji'], {
            dueToAppear: ['Urahara'],
        });
        expect(parsed?.sceneChange?.exit).toBeUndefined();

        const decision = await resolveUnifiedDecision(samplePlan, async () => ({ speakers: [] }));
        const nextRoster = applySceneChange(['Rukia', 'Renji'], decision.sceneChange);
        expect(nextRoster).toEqual(['Rukia', 'Renji', 'Chad', 'Urahara']);
    });
});

describe('planNextBeat (Task M2)', () => {
    const testCard: CharacterCard = {
        id: 'card-gm',
        name: 'BleachRPG',
        description: 'Urban fantasy RPG.',
        personality: 'Vivid.',
        scenario: 'Karakura Town at night.',
        first_mes: '',
        mes_example: '',
    };

    const testHistory: Message[] = [
        {
            id: 'm1',
            conversationId: 'conv-gm',
            parentId: null,
            role: 'user',
            content: 'I step onto the bridge.',
            isActiveBranch: true,
            createdAt: new Date(0),
            messageOrder: 1,
            regenerationIndex: 0,
        },
        {
            id: 'm2',
            conversationId: 'conv-gm',
            parentId: 'm1',
            role: 'assistant',
            content: 'Rukia tightens her grip on the hilt.',
            isActiveBranch: true,
            createdAt: new Date(1),
            messageOrder: 2,
            regenerationIndex: 0,
        },
    ];

    beforeEach(() => {
        vi.mocked(backgroundAICall).mockReset();
        vi.mocked(getSummariesByConversation).mockResolvedValue([]);
        useSettingsStore.setState({
            apiKeys: [{ provider: 'nanogpt', encryptedKey: 'enc-nano', isValid: true }],
            enableHierarchicalSummaries: false,
            useCanonCodex: false,
            maxSceneSpeakers: 5,
            personas: [{ id: 'p1', name: 'Noah', bio: 'Traveler' }],
            activePersonaId: 'p1',
        });
        useChatStore.setState({
            conversations: [
                {
                    id: 'conv-gm',
                    characterId: testCard.id,
                    title: 'GM test',
                    sceneMode: true,
                    sceneStyle: 'unified',
                    sceneRoster: ['Rukia', 'Renji'],
                    createdAt: new Date(0),
                    updatedAt: new Date(0),
                } as Conversation,
            ],
            messages: testHistory,
        });
    });

    it('planNextBeat returns null and does not throw when the route fails', async () => {
        vi.mocked(backgroundAICall).mockResolvedValueOnce(null);
        await expect(
            planNextBeat({
                character: testCard,
                conversationId: 'conv-gm',
                afterMessageId: 'm2',
                history: testHistory,
            })
        ).resolves.toBeNull();

        vi.mocked(backgroundAICall).mockRejectedValueOnce(new Error('network down'));
        await expect(
            planNextBeat({
                character: testCard,
                conversationId: 'conv-gm',
                afterMessageId: 'm2',
                history: testHistory,
            })
        ).resolves.toBeNull();
    });

    it('works with only a NanoGPT key and forwards dated open threads', async () => {
        vi.mocked(getSummariesByConversation).mockResolvedValueOnce([
            {
                id: 'sec-1',
                conversationId: 'conv-gm',
                level: 1,
                messageRange: [0, 50],
                content: 'Earlier events.',
                keyFacts: [],
                childIds: [],
                createdAt: 1,
                anchorMessageId: 'm2',
                openThreads: ['Recover the stolen crest', 'Warn Captain Ukitake'],
            },
        ]);
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: JSON.stringify({
                sceneGoal: 'Raise the stakes on the bridge.',
                agendas: [
                    { name: 'Rukia', intent: 'Will reveal the ward if the player hesitates.' },
                ],
                pressure: 'The river fog thickens as a Hollow howls downstream.',
                threads: ['Recover the stolen crest'],
            }),
            usedModel: 'deepseek-v4',
            usedProvider: 'nanogpt',
        });

        const plan = await planNextBeat({
            character: testCard,
            conversationId: 'conv-gm',
            afterMessageId: 'm2',
            history: testHistory,
        });

        expect(plan).not.toBeNull();
        expect(plan!.forMessageId).toBe('m2');
        expect(plan!.agendas).toEqual([
            { name: 'Rukia', intent: 'Will reveal the ward if the player hesitates.' },
        ]);
        expect(plan!.pressure).toBe('The river fog thickens as a Hollow howls downstream.');
        expect(plan!.threads).toEqual(['Recover the stolen crest']);

        expect(vi.mocked(backgroundAICall)).toHaveBeenCalledTimes(1);
        const call = vi.mocked(backgroundAICall).mock.calls[0][0];
        expect(call.apiKey).toBeUndefined();
        expect(call.disableReasoning).toBe(true);
        expect(call.priority).toBe('background');
        const contractMsg = call.messages?.at(-1)?.content ?? '';
        expect(contractMsg).toContain(
            'Open threads (as of messages 1-50; some may have been resolved since): Recover the stolen crest; Warn Captain Ukitake'
        );
    });
});
