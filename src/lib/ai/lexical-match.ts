/**
 * Shared model-free lexical matching for French and English RP text.
 *
 * Used by Chronicle key-fact recall (B4) and Lorebooks v2 (Lot L). Handles accents,
 * French elisions (l', d', j', n', s', m', t', c', qu'), simple plural suffixes (-s / -x
 * on words > 3 chars), whole-word boundaries, and multi-word consecutive phrases.
 */

const ELISION_RE = /(^|[^\p{L}\p{N}])(?:qu|[ldjnsmtc])['’]/gu;
const NON_WORD_RE = /[^\p{L}\p{N}]+/gu;
const CAPITALIZED_WORD_RE = /\p{Lu}[\p{L}'’-]{2,}/gu;

/**
 * Own French + English stop list for sentence-initial capitalized words, articles, pronouns,
 * and common connectors. Intentionally independent of `momentum.ts` (which is English-only).
 * Stored already folded (lowercase, accent-stripped).
 */
const NAME_STOP = new Set<string>([
    // French articles, pronouns, determiners, prepositions & common sentence starters
    'le',
    'la',
    'les',
    'il',
    'elle',
    'ils',
    'elles',
    'un',
    'une',
    'des',
    'du',
    'au',
    'aux',
    'ce',
    'cet',
    'cette',
    'ces',
    'mon',
    'ma',
    'mes',
    'ton',
    'ta',
    'tes',
    'son',
    'sa',
    'ses',
    'notre',
    'nos',
    'votre',
    'vos',
    'leur',
    'leurs',
    'nous',
    'vous',
    'on',
    'qui',
    'que',
    'quoi',
    'dont',
    'ou',
    'et',
    'mais',
    'donc',
    'car',
    'ni',
    'or',
    'dans',
    'sur',
    'sous',
    'avec',
    'sans',
    'pour',
    'par',
    'vers',
    'chez',
    'entre',
    'apres',
    'avant',
    'pendant',
    'depuis',
    'puis',
    'alors',
    'ensuite',
    'enfin',
    'quand',
    'lorsque',
    'comme',
    'si',
    'bien',
    'tres',
    'plus',
    'tout',
    'tous',
    'toute',
    'toutes',
    'rien',
    'personne',
    'jamais',
    'toujours',
    'encore',
    'deja',
    'aussi',
    'meme',
    'autre',
    'autres',
    'chaque',
    'quelque',
    'quelques',
    'plusieurs',
    'aucun',
    'aucune',
    'oui',
    'non',
    'voici',
    'voila',
    'ici',
    'malgre',
    'cependant',
    'pourtant',
    'soudain',
    // English articles, pronouns, determiners, prepositions & common sentence starters
    'the',
    'a',
    'an',
    'he',
    'she',
    'they',
    'them',
    'their',
    'his',
    'her',
    'its',
    'we',
    'us',
    'our',
    'you',
    'your',
    'it',
    'this',
    'that',
    'these',
    'those',
    'who',
    'what',
    'when',
    'where',
    'why',
    'how',
    'which',
    'while',
    'after',
    'before',
    'during',
    'since',
    'until',
    'then',
    'next',
    'finally',
    'later',
    'soon',
    'now',
    'here',
    'there',
    'and',
    'but',
    'for',
    'nor',
    'yet',
    'so',
    'with',
    'without',
    'from',
    'into',
    'onto',
    'over',
    'under',
    'between',
    'through',
    'about',
    'against',
    'across',
    'around',
    'behind',
    'beyond',
    'near',
    'some',
    'all',
    'both',
    'each',
    'every',
    'many',
    'most',
    'other',
    'such',
    'only',
    'just',
    'also',
    'even',
    'still',
    'already',
    'never',
    'always',
    'yes',
    'no',
    'not',
    'one',
    'two',
    'three',
    'however',
    'suddenly',
    'meanwhile',
]);

function stemWord(word: string): string {
    if (word.length > 3 && (word.endsWith('s') || word.endsWith('x'))) {
        return word.slice(0, -1);
    }
    return word;
}

/**
 * Normalize text for lexical matching:
 * NFD + strip combining marks → lowercase → strip French elisions → non-alnum to space → compact.
 */
export function foldText(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(ELISION_RE, '$1 ')
        .replace(NON_WORD_RE, ' ')
        .trim();
}

/**
 * Whole-word match of `key` inside an already-folded `foldedText`.
 * Words longer than 3 characters ignore a trailing `s` or `x`.
 * Multi-word keys must appear as consecutive words.
 */
export function textHasKey(foldedText: string, key: string): boolean {
    const foldedKey = foldText(key);
    if (!foldedKey || !foldedText) return false;

    const keyWords = foldedKey.split(' ').map(stemWord);
    const textWords = foldedText.trim().split(/\s+/).filter(Boolean).map(stemWord);
    if (keyWords.length === 0 || textWords.length < keyWords.length) return false;

    const limit = textWords.length - keyWords.length;
    outer: for (let i = 0; i <= limit; i++) {
        for (let j = 0; j < keyWords.length; j++) {
            if (textWords[i + j] !== keyWords[j]) continue outer;
        }
        return true;
    }
    return false;
}

/**
 * Extract folded proper-noun-like terms (capitalized words ≥ 3 chars) from raw text,
 * dropping French/English stop words and deduplicating while preserving order.
 */
export function nameTerms(text: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];

    for (const match of text.matchAll(CAPITALIZED_WORD_RE)) {
        // Drop an English possessive so "Sasuke's" yields the bare name.
        const folded = foldText(match[0].replace(/['’]s$/iu, ''));
        if (!folded || folded.length < 2 || NAME_STOP.has(folded) || seen.has(folded)) {
            continue;
        }
        seen.add(folded);
        out.push(folded);
    }

    return out;
}
