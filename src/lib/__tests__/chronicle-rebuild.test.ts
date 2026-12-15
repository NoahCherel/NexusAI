import { describe, expect, it, vi } from 'vitest';
import type { Message } from '@/types';
import {
    buildChronicleReplacement,
    planChronicleRebuild,
    type SummaryRequester,
} from '@/lib/ai/chronicle-rebuild';

const messages = (count: number): Message[] =>
    Array.from({ length: count }, (_, i) => ({
        id: `m${i}`,
        conversationId: 'conv-1',
        parentId: i === 0 ? null : `m${i - 1}`,
        role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: `Message ${i} — la troupe avança prudemment vers la salle scellée du sanctuaire.`,
        isActiveBranch: true,
        createdAt: new Date(i * 1000),
        messageOrder: i + 1,
        regenerationIndex: 0,
    }));

const answering = (summary: string): SummaryRequester =>
    vi.fn(async () => ({
        status: 'ok' as const,
        summary,
        keyFacts: ['fait'],
        openThreads: [],
    }));

describe('planChronicleRebuild', () => {
    it('refuses a conversation too short to produce a single fragment', () => {
        const plan = planChronicleRebuild(messages(4));
        expect(plan.canRun).toBe(false);
        // The refusal must be knowable BEFORE anything is deleted — this is the whole point.
        if (!plan.canRun) expect(plan.reason).toContain('Pas assez de messages');
    });

    it('refuses an empty conversation', () => {
        expect(planChronicleRebuild([]).canRun).toBe(false);
    });

    it('accepts a conversation long enough and reports the chunking it will use', () => {
        const plan = planChronicleRebuild(messages(60));
        expect(plan.canRun).toBe(true);
        if (plan.canRun) {
            expect(plan.chunkSize).toBeGreaterThan(0);
            expect(plan.totalChunks).toBe(Math.floor(60 / plan.chunkSize));
        }
    });
});

describe('buildChronicleReplacement', () => {
    const base = {
        conversationId: 'conv-1',
        characterName: 'Yuki',
        userName: 'Noah',
    };

    it('rolls fragments up into sections and arcs entirely in memory', async () => {
        const msgs = messages(30);
        const result = await buildChronicleReplacement({
            ...base,
            messages: msgs,
            plan: { chunkSize: 2, totalChunks: 15 },
            summarize: answering('résumé'),
        });

        const byLevel = (level: number) => result.summaries.filter((s) => s.level === level);
        expect(byLevel(0)).toHaveLength(15);
        expect(byLevel(1)).toHaveLength(3); // 5 fragments per section
        expect(byLevel(2)).toHaveLength(1); // 3 sections per arc
        expect(result.failedChunks).toBe(0);

        // Sections must point at the fragments actually built here, not at stored ids.
        const l0Ids = new Set(byLevel(0).map((s) => s.id));
        for (const section of byLevel(1)) {
            expect(section.childIds).toHaveLength(5);
            expect(section.childIds.every((id) => l0Ids.has(id))).toBe(true);
        }
        // Every summary carries a single anchor (last covered message; L1/L2 inherit their last child's anchor) and no legacy branchPath.
        expect(result.summaries.every((s) => s.branchPath === undefined)).toBe(true);
        for (const frag of byLevel(0)) {
            expect(frag.anchorMessageId).toBe(msgs[frag.messageRange[1] - 1].id);
        }
        const byId = new Map(result.summaries.map((s) => [s.id, s]));
        for (const rollup of [...byLevel(1), ...byLevel(2)]) {
            const lastChild = rollup.childIds
                .map((id) => byId.get(id)!)
                .sort((a, b) => a.messageRange[1] - b.messageRange[1])
                .at(-1);
            expect(rollup.anchorMessageId).toBe(lastChild?.anchorMessageId);
            expect(rollup.anchorMessageId).toBe(msgs[rollup.messageRange[1] - 1].id);
        }
    });

    it('reports the chunks the provider could not summarize instead of failing the rebuild', async () => {
        let call = 0;
        const result = await buildChronicleReplacement({
            ...base,
            messages: messages(8),
            plan: { chunkSize: 2, totalChunks: 4 },
            summarize: async () =>
                ++call === 2
                    ? { status: 'unparseable' }
                    : { status: 'ok', summary: 'ok', keyFacts: [], openThreads: [] },
        });

        expect(result.summaries.filter((s) => s.level === 0)).toHaveLength(3);
        expect(result.failedChunks).toBe(1);
    });

    it('returns nothing when every provider call fails, so the caller can keep the old Chronicle', async () => {
        const result = await buildChronicleReplacement({
            ...base,
            messages: messages(8),
            plan: { chunkSize: 2, totalChunks: 4 },
            summarize: async () => ({ status: 'unavailable' }),
        });

        expect(result.summaries).toEqual([]);
        expect(result.failedChunks).toBe(4);
    });

    it('stops on abort without leaving a half-built replacement behind', async () => {
        const controller = new AbortController();
        let call = 0;
        const build = buildChronicleReplacement({
            ...base,
            messages: messages(20),
            plan: { chunkSize: 2, totalChunks: 10 },
            signal: controller.signal,
            summarize: async () => {
                if (++call === 3) controller.abort();
                return { status: 'ok', summary: 'ok', keyFacts: [], openThreads: [] };
            },
        });

        await expect(build).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('passes the previous L0 fragment for continuity and preserves openThreads on L1/L2', async () => {
        const prompts: { level: number; userPrompt: string }[] = [];
        let l0Index = 0;
        const result = await buildChronicleReplacement({
            ...base,
            messages: messages(10),
            plan: { chunkSize: 2, totalChunks: 5 },
            summarize: async (level, userPrompt) => {
                prompts.push({ level, userPrompt });
                if (level === 0) {
                    l0Index++;
                    return {
                        status: 'ok',
                        summary: `Fragment number ${l0Index}`,
                        keyFacts: [],
                        openThreads: [],
                    };
                }
                return {
                    status: 'ok',
                    summary: 'Section summary',
                    keyFacts: ['key'],
                    openThreads: ['Unresolved oath'],
                };
            },
        });

        const l0Prompts = prompts.filter((p) => p.level === 0);
        expect(l0Prompts[0].userPrompt).not.toContain('--- Previous fragment (context only) ---');
        expect(l0Prompts[1].userPrompt).toContain('--- Previous fragment (context only) ---');
        expect(l0Prompts[1].userPrompt).toContain('Fragment number 1');

        const l1 = result.summaries.find((s) => s.level === 1);
        expect(l1?.openThreads).toEqual(['Unresolved oath']);
    });
});
