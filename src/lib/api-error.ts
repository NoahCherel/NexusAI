export interface ApiErrorCopy {
    title: string;
    hint: string;
    /** The provider's own words, untouched. */
    detail: string;
}

/**
 * Turn a stored generation error into plain French. Applied on display only: the saved text
 * stays the provider's, so errors recorded before this existed are explained too.
 */
export function describeApiError(raw: string): ApiErrorCopy {
    const detail = raw.trim();
    // Only a leading status counts: « max 500 tokens » is not an HTTP 500.
    const status = Number(/^(?:API Error:\s*)?(\d{3})\b/i.exec(detail)?.[1] ?? 0);
    const says = (pattern: RegExp) => pattern.test(detail);
    const copy = (title: string, hint: string): ApiErrorCopy => ({ title, hint, detail });

    if (says(/^(?:failed to fetch|load failed|network ?error|connection error)/i))
        return copy('Connexion perdue', 'Vérifiez votre réseau, puis réessayez.');
    if (status === 402 || says(/insufficient (?:credits?|balance|funds)|more credits/i))
        return copy(
            'Crédits insuffisants',
            'Rechargez votre compte ou choisissez un autre modèle.'
        );
    if (status === 429 || says(/rate.?limit|too many requests/i))
        return copy('Trop de demandes', 'Attendez une minute ou choisissez un autre modèle.');
    if (
        status === 401 ||
        says(/(?:invalid|incorrect|missing) api key|api key is required|no auth credentials/i)
    )
        return copy('Clé API refusée', 'Vérifiez votre clé dans Réglages → Connexions.');
    if (says(/context (?:length|window)|maximum context|prompt is too long/i))
        return copy(
            'Discussion trop longue pour ce modèle',
            'Réduisez la taille du contexte dans le preset ou choisissez un autre modèle.'
        );
    if (says(/\bbatch\b/i))
        return copy('Réponse batch interrompue', 'Relancez la réponse pour l’obtenir.');
    if (status >= 500)
        return copy('Fournisseur indisponible', 'Réessayez dans un instant ou changez de modèle.');
    return copy('Le fournisseur a renvoyé une erreur', 'Réessayez ou choisissez un autre modèle.');
}
