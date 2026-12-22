import { describe, expect, it } from 'vitest';
import { describeApiError } from '@/lib/api-error';

describe('describeApiError', () => {
    it.each([
        ['401 No auth credentials found', 'Clé API refusée'],
        ['Invalid API key', 'Clé API refusée'],
        ['402 This request requires more credits', 'Crédits insuffisants'],
        ['Insufficient balance', 'Crédits insuffisants'],
        ['429 Provider returned error', 'Trop de demandes'],
        ['Rate limit exceeded: free-models-per-min', 'Trop de demandes'],
        ['API Error: 429 Too Many Requests', 'Trop de demandes'],
        ['Failed to fetch', 'Connexion perdue'],
        ['Load failed', 'Connexion perdue'],
        [
            '400 This endpoint’s maximum context length is 32768 tokens',
            'Discussion trop longue pour ce modèle',
        ],
        ['502 Bad gateway', 'Fournisseur indisponible'],
        ['API Error: 504 Gateway Timeout', 'Fournisseur indisponible'],
        ['Attente batch interrompue.', 'Réponse batch interrompue'],
        ['400 max 500 tokens allowed for this field', 'Le fournisseur a renvoyé une erreur'],
        ['Quelque chose d’autre', 'Le fournisseur a renvoyé une erreur'],
    ])('%s → %s', (raw, title) => {
        const copy = describeApiError(raw);
        expect(copy.title).toBe(title);
        expect(copy.hint).not.toBe('');
        expect(copy.detail).toBe(raw);
    });
});
