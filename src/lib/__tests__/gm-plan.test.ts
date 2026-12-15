import { describe, expect, it, vi } from 'vitest';
import {
    buildGmPlannerContract,
    freshPlan,
    GM_PLAN_MAX_AGENDAS,
    GM_PLAN_MAX_STRING,
    GM_PLAN_MAX_THREADS,
    parseGmPlan,
    planToEnsemble,
    resolveUnifiedDecision,
    type GmPlan,
} from '@/lib/ai/gm-plan';
import { applySceneChange, type DirectorDecision } from '@/lib/ai/scene-orchestrator';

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
