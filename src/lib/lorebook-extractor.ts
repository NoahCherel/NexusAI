'use client';

import { backgroundAICall } from '@/lib/ai/background-ai';
import { foldText, textHasKey } from '@/lib/ai/lexical-match';
import { LorebookCategory, type LorebookEntry } from '@/types/character';

export interface WorldUpsert {
    title: string;
    keys: string[];
    content: string;
    category?: LorebookCategory;
}

export interface StoryDevelopments {
    characterNotes: { character: string; note: string }[];
    world: WorldUpsert[];
}

export interface ExtractStoryDevelopmentsContext {
    roster: string[];
    userName: string;
    existing: LorebookEntry[];
    cardKnown: string[];
}

/** Trigger journal consolidation once a character exceeds this many notes. */
export const JOURNAL_CONSOLIDATE_THRESHOLD = 20;
/** Newest notes preserved verbatim on each consolidation pass. */
export const JOURNAL_RECENT_VERBATIM = 4;
/** Maximum durable facts produced from older notes; with 4 verbatim, a journal restarts at 12 and grows to 20. */
export const JOURNAL_MAX_DURABLE_FACTS = 8;

const MAX_EXISTING_TITLES_CONTEXT = 40;
const MAX_KEYS_PER_UPSERT = 5;

const EMPTY_DEVELOPMENTS: StoryDevelopments = {
    characterNotes: [],
    world: [],
};

function stripFencesAndThoughts(raw: string): string {
    return raw
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/g, '')
        .trim();
}

function normalizeCategory(raw: unknown): LorebookCategory | undefined {
    if (
        raw === LorebookCategory.CHARACTER ||
        raw === LorebookCategory.LOCATION ||
        raw === LorebookCategory.NOTION
    ) {
        return raw;
    }
    return undefined;
}

function dedupeKeys(keys: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of keys) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const folded = foldText(trimmed);
        if (!folded || seen.has(folded)) continue;
        seen.add(folded);
        out.push(trimmed);
    }
    return out;
}

/**
 * Single background extractor for both in-RP character developments (`characterNotes`) and
 * conversation-scoped world lorebook upserts (`world`). Runs via `backgroundAICall` (NanoGPT
 * first, OpenRouter fallback — never touches the character card's own lorebook).
 */
export async function extractStoryDevelopments(
    aiResponse: string,
    ctx: ExtractStoryDevelopmentsContext
): Promise<StoryDevelopments> {
    if (!aiResponse.trim()) return { characterNotes: [], world: [] };

    const foldedResponse = foldText(aiResponse);
    const activeExisting: LorebookEntry[] = [];
    const otherTitles: string[] = [];

    for (const entry of ctx.existing) {
        const label = entry.title?.trim() || entry.keys[0]?.trim() || '';
        const candidates = [entry.title, ...entry.keys].filter(
            (k): k is string => typeof k === 'string' && k.trim().length > 0
        );
        const mentioned = candidates.some((k) => textHasKey(foldedResponse, k));
        if (mentioned) {
            activeExisting.push(entry);
        } else if (label) {
            otherTitles.push(label);
        }
    }

    const existingBlock =
        activeExisting.length > 0
            ? 'Existing world entries mentioned in this message (UPDATE these by reusing their exact title if new facts emerged):\n' +
              activeExisting
                  .map((e) => {
                      const title = e.title?.trim() || e.keys[0] || 'Untitled';
                      return `- ${title} [keys: ${e.keys.join(', ')}]: ${e.content}`;
                  })
                  .join('\n')
            : '';

    const otherTitlesBlock =
        otherTitles.length > 0
            ? `Other existing world entry titles (do not duplicate): ${otherTitles
                  .slice(0, MAX_EXISTING_TITLES_CONTEXT)
                  .join(', ')}`
            : '';

    const cardKnownUnique = dedupeKeys(ctx.cardKnown);
    const cardKnownBlock =
        cardKnownUnique.length > 0
            ? `Already known from the character card (do NOT recreate these): ${cardKnownUnique.join(', ')}`
            : '';

    const rosterBlock =
        ctx.roster.length > 0
            ? `Roster characters: ${ctx.roster.join(', ')}. Player: ${ctx.userName || 'the player'}.`
            : `Player: ${ctx.userName || 'the player'}.`;

    const systemPrompt = `You extract story developments from a roleplay message into two lists:
1. "characterNotes": new in-RP developments per character (actions, decisions, injuries, possessions, secrets learned, promises, relationship shifts). Never repeat canonical personality or backstory. One short factual note per development in the RP's language.
2. "world": WORLD ONLY — locations, factions, artifacts/objects, rules or magic systems, notable world events.
   - NEVER create a world entry for a roster character or the player.
   - Max 80 words per entry, present tense, in the RP's language.
   - "keys": 1 to 5 distinctive aliases/keywords.
   - UPDATE an existing world entry (reusing its exact title and merging new facts into a concise summary) rather than creating a duplicate.
   - Do NOT recreate entries already known from the character card.
   - "category": "location" or "notion".
   - If nothing notable was revealed for a list, return [].

${rosterBlock}
${cardKnownBlock}
${existingBlock}
${otherTitlesBlock}

Output ONLY a valid JSON object:
{"characterNotes":[{"character":"Name","note":"what happened in this scene"}],"world":[{"title":"Place or Object","keys":["Alias 1","Alias 2"],"content":"Concise present-tense description (<=80 words)","category":"location"}]}`;

    try {
        const result = await backgroundAICall({
            systemPrompt,
            userPrompt: `Extract story developments from this RP message:\n\n${aiResponse}`,
            temperature: 0.2,
            maxTokens: 2000,
            disableReasoning: true,
            thinkTagStrategy: 'strict-remove-blocks',
        });
        if (!result) return { ...EMPTY_DEVELOPMENTS };

        const clean = stripFencesAndThoughts(result.content);
        const first = clean.indexOf('{');
        const last = clean.lastIndexOf('}');
        if (first === -1 || last === -1 || last < first) return { ...EMPTY_DEVELOPMENTS };

        const parsed = JSON.parse(clean.substring(first, last + 1)) as {
            characterNotes?: unknown;
            world?: unknown;
        };
        if (!parsed || typeof parsed !== 'object') return { ...EMPTY_DEVELOPMENTS };

        const characterNotes: { character: string; note: string }[] = Array.isArray(
            parsed.characterNotes
        )
            ? parsed.characterNotes
                  .filter(
                      (item: unknown): item is { character: string; note: string } =>
                          typeof item === 'object' &&
                          item !== null &&
                          typeof (item as { character?: unknown }).character === 'string' &&
                          typeof (item as { note?: unknown }).note === 'string'
                  )
                  .map((item) => ({
                      character: item.character.trim(),
                      note: item.note.trim(),
                  }))
                  .filter((item) => item.character.length > 0 && item.note.length > 0)
            : [];

        const world: WorldUpsert[] = Array.isArray(parsed.world)
            ? parsed.world
                  .filter(
                      (
                          item: unknown
                      ): item is {
                          title: string;
                          keys?: unknown;
                          content: string;
                          category?: unknown;
                      } =>
                          typeof item === 'object' &&
                          item !== null &&
                          typeof (item as { title?: unknown }).title === 'string' &&
                          typeof (item as { content?: unknown }).content === 'string'
                  )
                  .map((item) => {
                      const title = item.title.trim();
                      const rawKeys = Array.isArray(item.keys)
                          ? item.keys.filter((k): k is string => typeof k === 'string')
                          : [];
                      const keys = dedupeKeys(rawKeys).slice(0, MAX_KEYS_PER_UPSERT);
                      return {
                          title,
                          keys: keys.length > 0 ? keys : title ? [title] : [],
                          content: item.content.trim(),
                          category: normalizeCategory(item.category),
                      };
                  })
                  .filter((item) => item.title.length > 0 && item.content.length > 0)
            : [];

        return { characterNotes, world };
    } catch {
        return { ...EMPTY_DEVELOPMENTS };
    }
}

/**
 * Merge extracted world upserts into the conversation's `worldEntries`.
 * - Matches an existing entry by accent-folded title or any shared folded key.
 * - NEVER overwrites entries with `source === 'manual'`.
 * - Skips any upsert whose title matches a roster or persona name in `excludeNames`.
 * - Deduplicates merged keys (accent/case-folded) and stamps `source: 'auto'` + `updatedAt`.
 */
export function applyWorldUpserts(
    existing: LorebookEntry[],
    upserts: WorldUpsert[],
    excludeNames: string[]
): LorebookEntry[] {
    const excludeFolded = new Set(excludeNames.map(foldText).filter(Boolean));
    const result: LorebookEntry[] = existing.map((e) => ({ ...e, keys: [...e.keys] }));
    const now = Date.now();

    for (const upsert of upserts) {
        const title = upsert.title.trim();
        const content = upsert.content.trim();
        if (!title || !content) continue;

        const foldedTitle = foldText(title);
        if (!foldedTitle || excludeFolded.has(foldedTitle)) continue;

        const incomingKeys = dedupeKeys(upsert.keys.length > 0 ? upsert.keys : [title]);
        const incomingFoldedKeys = new Set(incomingKeys.map(foldText).filter(Boolean));

        const matchIndex = result.findIndex((entry) => {
            const entryFoldedTitle = entry.title ? foldText(entry.title) : '';
            if (entryFoldedTitle && entryFoldedTitle === foldedTitle) return true;
            for (const k of entry.keys) {
                const fk = foldText(k);
                if (!fk) continue;
                if (fk === foldedTitle || incomingFoldedKeys.has(fk)) return true;
            }
            return false;
        });

        if (matchIndex !== -1) {
            const current = result[matchIndex];
            // User-edited entries are sacred — automatic extraction never overwrites them.
            if (current.source === 'manual') continue;

            result[matchIndex] = {
                ...current,
                title: current.title?.trim() || title,
                keys: dedupeKeys([...current.keys, ...incomingKeys]),
                content,
                category: upsert.category ?? current.category,
                source: 'auto',
                updatedAt: now,
            };
        } else {
            result.push({
                title,
                keys: incomingKeys,
                content,
                enabled: true,
                priority: 10,
                source: 'auto',
                updatedAt: now,
                ...(upsert.category ? { category: upsert.category } : {}),
            });
        }
    }

    return result;
}

/**
 * Journal to write once a consolidation of `snapshot` returns: keeps notes appended while it
 * ran, and returns null (skip the write) if the user edited the journal in the meantime.
 */
export function mergeConsolidatedJournal(
    snapshot: string[],
    current: string[],
    consolidated: string[]
): string[] | null {
    if (snapshot.some((note, i) => current[i] !== note)) return null;
    return [...consolidated, ...current.slice(snapshot.length)];
}

/**
 * Consolidate a character's RP journal when it grows past 12 notes:
 * - Keeps the 4 most recent notes verbatim.
 * - Rewrites all older notes (including any previously consolidated durable facts) into at
 *   most 8 durable facts that remain true right now.
 * - Returns `[...durableFacts, ...recent4]` on success, or `null` on failure (leaving the
 *   journal unchanged).
 */
export async function consolidateJournal(
    character: string,
    notes: string[]
): Promise<string[] | null> {
    if (notes.length <= JOURNAL_RECENT_VERBATIM) return [...notes];

    const older = notes.slice(0, -JOURNAL_RECENT_VERBATIM);
    const recent = notes.slice(-JOURNAL_RECENT_VERBATIM);

    const systemPrompt = `You consolidate a character's roleplay journal so long-term facts are never lost while keeping the journal compact.

Rewrite the OLDER NOTES for ${character} (which may already include previously consolidated durable facts) into AT MOST ${JOURNAL_MAX_DURABLE_FACTS} concise durable facts.

CRITICAL RULES:
- Keep EVERY fact that is still true right now: injuries, physical state, relationships, status, possessions, what the character knows or learned, ongoing promises, debts, or oaths.
- Merge duplicates and superseded updates into one clear current fact.
- Remove ONLY resolved or transient episodes that no longer affect the present.
- Write in the SAME LANGUAGE as the notes.
- WHEN IN DOUBT, KEEP THE FACT — never drop a durable fact.
- Do NOT duplicate items already stated in the RECENT NOTES (those are kept verbatim automatically); only use them as context to see if an older fact was resolved or superseded.

Output ONLY a JSON array of at most ${JOURNAL_MAX_DURABLE_FACTS} strings:
["durable fact 1", "durable fact 2"]`;

    const userPrompt = [
        `OLDER NOTES to consolidate for ${character}:`,
        ...older.map((n, i) => `${i + 1}. ${n}`),
        '',
        'RECENT NOTES (kept verbatim, context only — do not repeat):',
        ...recent.map((n, i) => `${i + 1}. ${n}`),
    ].join('\n');

    try {
        const result = await backgroundAICall({
            systemPrompt,
            userPrompt,
            temperature: 0.2,
            maxTokens: 1200,
            disableReasoning: true,
            thinkTagStrategy: 'strict-remove-blocks',
        });
        if (!result) return null;

        const clean = stripFencesAndThoughts(result.content);
        const first = clean.indexOf('[');
        const last = clean.lastIndexOf(']');
        if (first === -1 || last === -1 || last < first) return null;

        const parsed: unknown = JSON.parse(clean.substring(first, last + 1));
        if (!Array.isArray(parsed)) return null;

        let durable = parsed
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter(Boolean);

        // An empty answer would wipe every older fact: treat it as a failure.
        if (durable.length === 0) return null;

        if (durable.length > JOURNAL_MAX_DURABLE_FACTS) {
            console.warn(
                `[JournalConsolidation] Model returned ${durable.length} facts for ${character}; keeping first ${JOURNAL_MAX_DURABLE_FACTS}.`
            );
            durable = durable.slice(0, JOURNAL_MAX_DURABLE_FACTS);
        }

        return [...durable, ...recent];
    } catch {
        return null;
    }
}
