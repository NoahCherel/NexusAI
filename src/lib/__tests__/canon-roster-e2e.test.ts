import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanonDossier } from '@/types/canon';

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
}));

vi.mock('@/lib/crypto', () => ({
    decryptApiKey: vi.fn(async (encrypted: string) =>
        encrypted.startsWith('plain:') ? encrypted.slice(6) : 'test-key'
    ),
}));

import { fetchCastRoster } from '@/lib/ai/canon-retrieval';
import { useSettingsStore } from '@/stores/settings-store';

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

describe('fetchCastRoster -> real backgroundAICall thinking-stream integration', () => {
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
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('parses JSON after stripping <think> blocks and throws when stream exhausts budget inside <think>', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
                expect(url).toBe('/api/chat');
                return makeStreamResponse(
                    '<think>Analyzing Naruto characters...</think>\n```json\n{"characters":[{"name":"Naruto Uzumaki","appearsInArcs":["Land of Waves"]}]}\n```'
                );
            })
        );

        const entries = await fetchCastRoster('Naruto');
        expect(entries).toEqual([{ name: 'Naruto Uzumaki', appearsInArcs: ['Land of Waves'] }]);
        expect(storedDossiers.has('naruto::naruto uzumaki')).toBe(true);

        // Now simulate a thinking-only truncated response: strict-remove-blocks yields empty -> throw.
        vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
                makeStreamResponse(
                    '<think>Still thinking about {"characters":[{"name":"Draft"}]} without finishing...'
                )
            )
        );

        await expect(fetchCastRoster('Helluva Boss')).rejects.toThrow(/Échec de l’appel/);
    });
});
