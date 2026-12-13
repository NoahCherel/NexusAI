import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanonDossier } from '@/types/canon';
import type { CharacterCard } from '@/types/character';
import type { Conversation } from '@/types/chat';

const storedDossiers = new Map<string, CanonDossier>();

vi.mock('@/lib/db', () => ({
    canonKey: (w: string, c: string) => `${w.trim().toLowerCase()}::${c.trim().toLowerCase()}`,
    getCanonDossier: vi.fn(async (work: string, character: string) =>
        storedDossiers.get(`${work.trim().toLowerCase()}::${character.trim().toLowerCase()}`)
    ),
    saveCanonDossier: vi.fn(async (dossier: CanonDossier) => {
        const normalized = { ...dossier, work: dossier.work.trim().toLowerCase() };
        storedDossiers.set(
            `${normalized.work}::${normalized.character.trim().toLowerCase()}`,
            normalized
        );
    }),
    getCanonDossiersByWork: vi.fn(async (work: string) => {
        const key = work.trim().toLowerCase();
        return [...storedDossiers.values()].filter((d) => d.work === key);
    }),
    getArcOutline: vi.fn(async () => undefined),
    saveCharacter: vi.fn(async () => undefined),
}));

vi.mock('@/lib/crypto', () => ({
    decryptApiKey: vi.fn(async (encrypted: string) =>
        encrypted.startsWith('plain:') ? encrypted.slice(6) : 'test-key'
    ),
}));

vi.mock('@/lib/ai/background-ai', () => ({
    backgroundAICall: vi.fn(),
}));

import { backgroundAICall } from '@/lib/ai/background-ai';
import { fetchCastRoster, ROSTER_MAX_TOKENS, ROSTER_TIMEOUT_MS } from '@/lib/ai/canon-retrieval';
import { populateCanonRoster, createCanonCharacter, proposeScenes } from '@/lib/ai/director';
import { buildCanonOptions } from '@/lib/ai/canon-context';
import { useSettingsStore } from '@/stores/settings-store';
import { useCharacterStore } from '@/stores/character-store';

function makeCard(overrides: Partial<CharacterCard> = {}): CharacterCard {
    return {
        id: 'card-1',
        name: 'My RPG Card',
        description: '',
        personality: '',
        scenario: '',
        first_mes: '',
        mes_example: '',
        ...overrides,
    };
}

function makeStreamResponse(text: string): Response {
    return {
        ok: true,
        status: 200,
        body: {
            getReader: () => {
                let done = false;
                return {
                    read: async () => {
                        if (done) return { done: true, value: undefined };
                        done = true;
                        return { done: false, value: new TextEncoder().encode(text) };
                    },
                };
            },
        },
    } as unknown as Response;
}

describe('canon roster population with NanoGPT and arc.work override', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        storedDossiers.clear();
        useSettingsStore.setState({
            useCanonCodex: true,
            useCanonAutoFetch: true,
            apiKeys: [{ provider: 'nanogpt', encryptedKey: 'plain:nano-key' }],
            backgroundProvider: 'auto',
            backgroundModel: null,
            nanogptBackgroundModel: 'z-ai/glm-5.3:thinking',
            nanogptModels: [],
        } as never);
        useCharacterStore.setState({
            characters: [{ ...makeCard(), longTermMemory: [] }],
            activeCharacterId: 'card-1',
            isLoading: false,
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('fetchCastRoster succeeds with NanoGPT-only settings and saves fenced JSON stubs', async () => {
        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content:
                '```json\n{"characters":[{"name":"Naruto Uzumaki","appearsInArcs":["Land of Waves"]},{"name":"Sasuke Uchiha","appearsInArcs":["Chūnin Exams"]}]}\n```',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const entries = await fetchCastRoster('Naruto');

        expect(entries).toHaveLength(2);
        expect(entries.map((e) => e.name)).toEqual(['Naruto Uzumaki', 'Sasuke Uchiha']);
        expect(backgroundAICall).toHaveBeenCalledWith(
            expect.objectContaining({
                apiKey: undefined,
                models: undefined,
                maxTokens: ROSTER_MAX_TOKENS,
                timeoutMs: ROSTER_TIMEOUT_MS,
                thinkTagStrategy: 'strict-remove-blocks',
                disableReasoning: true,
            })
        );
        expect(storedDossiers.get('naruto::naruto uzumaki')?.stub).toBe(true);
        expect(storedDossiers.get('naruto::sasuke uchiha')?.appearsInArcs).toEqual([
            'Chūnin Exams',
        ]);
    });

    it('fetchCastRoster forwards OpenRouter fallback key and model when configured', async () => {
        useSettingsStore.setState({
            apiKeys: [
                { provider: 'nanogpt', encryptedKey: 'plain:nano-key' },
                { provider: 'openrouter', encryptedKey: 'plain:or-key' },
            ],
            backgroundModel: 'google/gemini-3-flash-preview',
        } as never);

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: '{"characters":[{"name":"Blitzo","appearsInArcs":["Pilot"]}]}',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const entries = await fetchCastRoster('Helluva Boss');

        expect(entries).toHaveLength(1);
        expect(backgroundAICall).toHaveBeenCalledWith(
            expect.objectContaining({
                apiKey: 'or-key',
                models: ['google/gemini-3-flash-preview'],
            })
        );
    });

    it('populateCanonRoster uses workOverride and counts DB-new entries even if canonCast had stale names', async () => {
        const card = makeCard({
            name: 'Generic RPG',
            canonCast: ['Blitzo', 'Stolas'],
        });
        useCharacterStore.setState({
            characters: [{ ...card, longTermMemory: [] }],
            activeCharacterId: card.id,
        });

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content:
                '{"characters":[{"name":"Blitzo","appearsInArcs":["Pilot"]},{"name":"Moxxie","appearsInArcs":["Pilot"]}]}',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const added = await populateCanonRoster(card, 'initial', 'Helluva Boss');

        // Both Blitzo (already in stale canonCast, but missing from DB) and Moxxie are new to DB.
        expect(added).toBe(2);
        expect(backgroundAICall).toHaveBeenCalledWith(
            expect.objectContaining({
                userPrompt: 'Work: Helluva Boss',
            })
        );
        expect(storedDossiers.has('helluva boss::blitzo')).toBe(true);
        expect(storedDossiers.has('helluva boss::moxxie')).toBe(true);
        const updatedCard = useCharacterStore.getState().characters.find((c) => c.id === card.id);
        expect(updatedCard?.work).toBe('Helluva Boss');
        expect(updatedCard?.canonCast).toEqual(['Blitzo', 'Stolas', 'Moxxie']);
    });

    it('deduplicates repeated names in a single model response and counts each once', async () => {
        const card = makeCard({ name: 'NarutoRPG', work: 'Naruto' });
        useCharacterStore.setState({
            characters: [{ ...card, longTermMemory: [] }],
            activeCharacterId: card.id,
        });

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content:
                '{"characters":[{"name":"Naruto Uzumaki","appearsInArcs":["Waves"]},{"name":"naruto uzumaki","appearsInArcs":["Chūnin"]},{"name":"Sasuke Uchiha","appearsInArcs":["Waves"]}]}',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const added = await populateCanonRoster(card, 'initial');
        expect(added).toBe(2);
        const updatedCard = useCharacterStore.getState().characters.find((c) => c.id === card.id);
        expect(updatedCard?.canonCast).toEqual(['Naruto Uzumaki', 'Sasuke Uchiha']);
    });

    it('populateCanonRoster in mode "more" excludes existing DB dossiers for workOverride', async () => {
        storedDossiers.set('helluva boss::blitzo', {
            work: 'helluva boss',
            character: 'Blitzo',
            timelineCap: '',
            identity: '',
            backstory: '',
            relationships: [],
            appearsInArcs: ['Pilot'],
            fetchedAt: 0,
            stub: true,
            enabled: true,
        });
        const card = makeCard({ name: 'Generic RPG', canonCast: ['Blitzo'] });
        useCharacterStore.setState({
            characters: [{ ...card, longTermMemory: [] }],
            activeCharacterId: card.id,
        });

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content:
                '{"characters":[{"name":"Blitzo","appearsInArcs":["Pilot"]},{"name":"Striker","appearsInArcs":["Harvest Moon"]}]}',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const added = await populateCanonRoster(card, 'more', 'Helluva Boss');
        expect(added).toBe(1);
        expect(backgroundAICall).toHaveBeenCalledWith(
            expect.objectContaining({
                userPrompt: expect.stringContaining('Already known: Blitzo'),
            })
        );
        expect(storedDossiers.has('helluva boss::striker')).toBe(true);
    });

    it('fetchCastRoster throws on null response or unparseable JSON, and returns [] on valid empty array', async () => {
        vi.mocked(backgroundAICall).mockResolvedValueOnce(null);
        await expect(fetchCastRoster('Naruto')).rejects.toThrow(/Échec de l’appel/);

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: 'not valid json at all',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });
        await expect(fetchCastRoster('Naruto')).rejects.toThrow(/JSON invalide/);

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: '{"characters":[]}',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });
        await expect(fetchCastRoster('Unknown Work')).resolves.toEqual([]);
    });

    it('buildCanonOptions respects conversation.arc.work override', async () => {
        storedDossiers.set('helluva boss::blitzo', {
            work: 'helluva boss',
            character: 'Blitzo',
            timelineCap: 'S1E1',
            identity: 'Imp founder of I.M.P.',
            backstory: 'Former circus performer.',
            relationships: [],
            appearsInArcs: ['Pilot'],
            fetchedAt: 0,
            stub: false,
            enabled: true,
        });

        const card = makeCard({
            name: 'Generic RPG',
            canonCast: ['Blitzo'],
        });
        const conv = {
            id: 'conv-1',
            characterId: card.id,
            title: 'Helluva',
            createdAt: new Date(0),
            updatedAt: new Date(0),
            arc: { enabled: true, work: 'Helluva Boss', currentPosition: 'Pilot' },
        } as Conversation;

        const opts = await buildCanonOptions(card, conv, [
            {
                id: 'm1',
                conversationId: 'conv-1',
                parentId: null,
                role: 'user',
                content: 'Blitzo kicks open the door.',
                isActiveBranch: true,
                createdAt: new Date(0),
                messageOrder: 1,
                regenerationIndex: 0,
            },
        ]);

        expect(opts.canonDossiers?.map((d) => d.character)).toEqual(['Blitzo']);
    });

    it('backgroundAICall lazily refreshes NanoGPT subscription models when nanogptModels is empty', async () => {
        useSettingsStore.setState({
            apiKeys: [{ provider: 'nanogpt', encryptedKey: 'plain:nano-key' }],
            backgroundProvider: 'nanogpt',
            nanogptBackgroundModel: null,
            nanogptModels: [],
        } as never);

        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
            if (url === '/api/nanogpt/models') {
                return new Response(
                    JSON.stringify({
                        models: [
                            {
                                id: 'nanogpt:z-ai/glm-5.3:thinking',
                                name: 'GLM 5.3 Thinking',
                                modelId: 'z-ai/glm-5.3:thinking',
                                provider: 'nanogpt',
                                isFree: true,
                            },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === '/api/chat') {
                const body = JSON.parse(String(init?.body)) as { model: string; provider: string };
                expect(body.provider).toBe('nanogpt');
                expect(body.model).toBe('z-ai/glm-5.3:thinking');
                return makeStreamResponse('{"characters":[]}');
            }
            throw new Error(`Unexpected fetch: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const realBg =
            await vi.importActual<typeof import('@/lib/ai/background-ai')>(
                '@/lib/ai/background-ai'
            );
        const res = await realBg.backgroundAICall({
            systemPrompt: 'sys',
            userPrompt: 'user',
        });

        expect(res?.usedProvider).toBe('nanogpt');
        expect(res?.usedModel).toBe('z-ai/glm-5.3:thinking');
        expect(fetchMock).toHaveBeenCalledWith(
            '/api/nanogpt/models',
            expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
        expect(fetchMock).toHaveBeenCalledWith('/api/chat', expect.any(Object));
    });

    it('backgroundAICall in strict nanogpt mode does NOT fall back to OpenRouter when NanoGPT fails', async () => {
        useSettingsStore.setState({
            apiKeys: [
                { provider: 'nanogpt', encryptedKey: 'plain:nano-key' },
                { provider: 'openrouter', encryptedKey: 'plain:or-key' },
            ],
            backgroundProvider: 'nanogpt',
            nanogptBackgroundModel: 'z-ai/glm-5.3:thinking',
            nanogptModels: [
                {
                    id: 'nanogpt:z-ai/glm-5.3:thinking',
                    name: 'GLM 5.3 Thinking',
                    modelId: 'z-ai/glm-5.3:thinking',
                    provider: 'nanogpt',
                    isFree: true,
                },
            ],
        } as never);

        const providersCalled: string[] = [];
        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
            if (url === '/api/chat') {
                const body = JSON.parse(String(init?.body)) as { provider: string };
                providersCalled.push(body.provider);
                return new Response(JSON.stringify({ error: 'Bad request', upstreamStatus: 400 }), {
                    status: 400,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            throw new Error(`Unexpected fetch: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const realBg =
            await vi.importActual<typeof import('@/lib/ai/background-ai')>(
                '@/lib/ai/background-ai'
            );
        const res = await realBg.backgroundAICall({
            systemPrompt: 'sys',
            userPrompt: 'user',
        });

        expect(res).toBeNull();
        expect(providersCalled).toEqual(['nanogpt']);
    });

    it('createCanonCharacter and proposeScenes honor conversation.arc.work override', async () => {
        const card = makeCard({ name: 'Generic RPG', work: 'Naruto', canonCast: ['Blitzo'] });
        const conv = {
            id: 'conv-1',
            characterId: card.id,
            title: 'Helluva',
            createdAt: new Date(0),
            updatedAt: new Date(0),
            arc: {
                enabled: true,
                work: 'Helluva Boss',
                currentPosition: 'S1E2',
                nextBeat: 'Loo Loo Land',
            },
        } as Conversation;

        useSettingsStore.setState({
            apiKeys: [{ provider: 'openrouter', encryptedKey: 'plain:or-key' }],
        } as never);

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content:
                '{"identity":"Imp founder.","backstory":"Circus.","relationships":[],"abilities":"","appearsInArcs":["Pilot"],"sources":[]}',
            usedModel: 'google/gemini-3-flash-preview',
            usedProvider: 'openrouter',
        });

        const dossier = await createCanonCharacter(card, conv, 'Blitzo');
        expect(dossier?.work).toBe('Helluva Boss');
        expect(storedDossiers.has('helluva boss::blitzo')).toBe(true);
        expect(backgroundAICall).toHaveBeenLastCalledWith(
            expect.objectContaining({
                userPrompt: expect.stringContaining('Work: Helluva Boss'),
            })
        );

        vi.mocked(backgroundAICall).mockResolvedValueOnce({
            content: '1. Scene A\n2. Scene B\n3. Scene C',
            usedModel: 'z-ai/glm-5.3:thinking',
            usedProvider: 'nanogpt',
        });

        const scenes = await proposeScenes(card, conv);
        expect(scenes).toEqual(['Scene A', 'Scene B', 'Scene C']);
        expect(backgroundAICall).toHaveBeenLastCalledWith(
            expect.objectContaining({
                userPrompt: expect.stringContaining('Work: Helluva Boss'),
            })
        );
    });

    it('backgroundAICall lazy NanoGPT refresh applies failure cooldown per key and resets on key change', async () => {
        useSettingsStore.setState({
            apiKeys: [{ provider: 'nanogpt', encryptedKey: 'plain:bad-key-1' }],
            backgroundProvider: 'nanogpt',
            nanogptBackgroundModel: null,
            nanogptModels: [],
        } as never);

        let modelsCalls = 0;
        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
            if (url === '/api/nanogpt/models') {
                modelsCalls++;
                const body = JSON.parse(String(init?.body)) as { apiKey: string };
                if (body.apiKey === 'bad-key-1') {
                    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
                }
                return new Response(
                    JSON.stringify({
                        models: [
                            {
                                id: 'nanogpt:z-ai/glm-5.3:thinking',
                                name: 'GLM 5.3 Thinking',
                                modelId: 'z-ai/glm-5.3:thinking',
                                provider: 'nanogpt',
                                isFree: true,
                            },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url === '/api/chat') {
                return makeStreamResponse('{"characters":[]}');
            }
            throw new Error(`Unexpected fetch: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const realBg =
            await vi.importActual<typeof import('@/lib/ai/background-ai')>(
                '@/lib/ai/background-ai'
            );

        expect(await realBg.backgroundAICall({ systemPrompt: 's', userPrompt: 'u' })).toBeNull();
        expect(await realBg.backgroundAICall({ systemPrompt: 's', userPrompt: 'u' })).toBeNull();
        // Second call with the same failing key hits the cooldown instead of spamming /api/nanogpt/models.
        expect(modelsCalls).toBe(1);

        // Replacing the key bypasses the cooldown immediately.
        useSettingsStore.setState({
            apiKeys: [{ provider: 'nanogpt', encryptedKey: 'plain:good-key-2' }],
        } as never);
        const res = await realBg.backgroundAICall({ systemPrompt: 's', userPrompt: 'u' });
        expect(res?.usedProvider).toBe('nanogpt');
        expect(modelsCalls).toBe(2);
    });

    it('backgroundAICall in strict nanogpt mode returns null without calling OpenRouter when NanoGPT key is missing', async () => {
        useSettingsStore.setState({
            apiKeys: [{ provider: 'openrouter', encryptedKey: 'plain:or-key' }],
            backgroundProvider: 'nanogpt',
            nanogptBackgroundModel: null,
            nanogptModels: [],
        } as never);

        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const realBg =
            await vi.importActual<typeof import('@/lib/ai/background-ai')>(
                '@/lib/ai/background-ai'
            );
        const res = await realBg.backgroundAICall({ systemPrompt: 's', userPrompt: 'u' });

        expect(res).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
