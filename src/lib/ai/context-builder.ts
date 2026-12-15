import type { CharacterCard, Lorebook, LorebookEntry } from '@/types/character';
import type { Message, ArcCompass } from '@/types/chat';
import type { ContextSection } from '@/types/rag';
import type { CanonDossier } from '@/types/canon';
import { DEFAULT_SYSTEM_PROMPT_TEMPLATE } from '@/types/preset';
import { countTokens, countMessageTokens } from '@/lib/tokenizer';

/** Render an immutable canon dossier as a compact, labelled block. */
function formatCanonDossier(d: CanonDossier): string {
    const parts: string[] = [d.identity.trim()];
    if (d.backstory?.trim()) parts.push(`Background: ${d.backstory.trim()}`);
    if (d.relationships?.length) {
        parts.push(
            'Canonical relationships: ' +
                d.relationships.map((r) => `${r.name} — ${r.nature}`).join('; ')
        );
    }
    if (d.abilities?.trim()) parts.push(`Abilities: ${d.abilities.trim()}`);
    return parts.join('\n');
}

interface LorebookConfig {
    scanDepth?: number;
    tokenBudget?: number; // Approximate
    recursive?: boolean;
    matchWholeWords?: boolean;
    characterName?: string; // AI Character name to prioritize in lorebook
    userPersonaName?: string; // User's persona name to prioritize in lorebook
    extraScanText?: string; // Injected canon/journal/relations text — entries fire on facts too
}

/**
 * Scans recent messages for lorebook keywords and returns matching entries.
 * Supports recursive scanning and token budgets.
 */
export function getActiveLorebookEntries(
    messages: Message[],
    lorebook: Lorebook | undefined,
    config: LorebookConfig = {}
): LorebookEntry[] {
    if (!lorebook?.entries) return [];

    const entries = lorebook.entries.filter((e) => e.enabled);
    if (entries.length === 0) return [];

    const {
        scanDepth = 4,
        tokenBudget = 500,
        recursive = false,
        matchWholeWords = false,
        characterName,
        userPersonaName,
        extraScanText,
    } = config;

    // 1. Get text to scan — recent messages plus whatever the other memory systems are
    // injecting this turn (canon dossiers, RP journal, relations).
    const messagesToScan = messages.slice(-scanDepth);
    const scanText =
        messagesToScan.map((m) => m.content.toLowerCase()).join('\n') +
        (extraScanText ? '\n' + extraScanText.toLowerCase() : '');

    const matchedEntries = new Set<LorebookEntry>();
    let currentTokenCount = 0;

    // Use proper tokenizer
    const estimateTokens = (text: string) => countTokens(text);

    // 2. recursive scan function
    const scanForKeywords = (text: string) => {
        let foundNew = false;

        for (const entry of entries) {
            if (matchedEntries.has(entry)) continue;

            const contentTokens = estimateTokens(entry.content);
            if (currentTokenCount + contentTokens > tokenBudget) continue;

            for (const keyword of entry.keys) {
                const cleanKey = keyword.trim().toLowerCase();
                if (!cleanKey) continue;

                let isMatch = false;

                if (matchWholeWords) {
                    // Regex match for whole word
                    // Escape regex special chars in keyword
                    const escapedKey = cleanKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const regex = new RegExp(`\\b${escapedKey}\\b`, 'i');
                    isMatch = regex.test(text);
                } else {
                    isMatch = text.includes(cleanKey);
                }

                if (isMatch) {
                    matchedEntries.add(entry);
                    currentTokenCount += contentTokens;
                    foundNew = true;
                    // If recursive, we append this entry's content to the scan text for next pass?
                    // Actually standard recursion scans the NEW entry's content for OTHER keys.
                    if (recursive) {
                        // We can either recurse immediately or just collect content to scan next
                        // Let's recurse immediately
                        scanForKeywords(entry.content.toLowerCase());
                    }
                    break; // Move to next entry after matching this one
                }
            }
        }
        return foundNew;
    };

    // Initial scan
    scanForKeywords(scanText);

    // Forcefully include character's entry if characterName is provided
    if (characterName) {
        const charEntry = entries.find((e) =>
            e.keys.some((k) => k.toLowerCase() === characterName.toLowerCase())
        );
        if (charEntry && !matchedEntries.has(charEntry)) {
            const contentTokens = estimateTokens(charEntry.content);
            if (currentTokenCount + contentTokens <= tokenBudget) {
                matchedEntries.add(charEntry);
                currentTokenCount += contentTokens;
            }
        }
    }

    // Forcefully include user persona's entry if userPersonaName is provided
    if (userPersonaName) {
        const userEntry = entries.find((e) =>
            e.keys.some((k) => k.toLowerCase() === userPersonaName.toLowerCase())
        );
        if (userEntry && !matchedEntries.has(userEntry)) {
            const contentTokens = estimateTokens(userEntry.content);
            if (currentTokenCount + contentTokens <= tokenBudget) {
                matchedEntries.add(userEntry);
                currentTokenCount += contentTokens;
            }
        }
    }

    // Convert Set to Array and sort:
    // 1. User Persona's entry always first
    // 2. AI Character's entry second
    // 3. Then by priority (higher first)
    // 4. Then alphabetically by first key
    const result = Array.from(matchedEntries);
    return result.sort((a, b) => {
        const aIsUser = userPersonaName
            ? a.keys.some((k) => k.toLowerCase() === userPersonaName.toLowerCase())
            : false;
        const bIsUser = userPersonaName
            ? b.keys.some((k) => k.toLowerCase() === userPersonaName.toLowerCase())
            : false;
        if (aIsUser && !bIsUser) return -1;
        if (!aIsUser && bIsUser) return 1;

        const aIsChar = characterName
            ? a.keys.some((k) => k.toLowerCase() === characterName.toLowerCase())
            : false;
        const bIsChar = characterName
            ? b.keys.some((k) => k.toLowerCase() === characterName.toLowerCase())
            : false;
        if (aIsChar && !bIsChar) return -1;
        if (!aIsChar && bIsChar) return 1;

        const priorityDiff = (b.priority || 10) - (a.priority || 10);
        if (priorityDiff !== 0) return priorityDiff;
        return (a.keys[0] || '').localeCompare(b.keys[0] || '');
    });
}

/**
 * Formats lorebook entries for template insertion (character-focused)
 */
function formatLorebookEntries(entries: LorebookEntry[]): string {
    if (entries.length === 0) return '';

    const loreSection = entries.map((e) => `[About ${e.keys[0]}: ${e.content}]`).join('\n');

    return loreSection;
}

/**
 * Deterministic trim of the card's example dialogues (`mes_example`) to a fixed token cap.
 * MUST be a pure function of the input text alone (never of the remaining per-turn budget):
 * the result lives in the STABLE system zone and any variation would bust the prompt cache.
 * Cuts at <START> block boundaries first, then at paragraph boundaries within the first block.
 */
export function trimExampleDialogue(raw: string, maxTokens: number = 1500): string {
    const text = raw.trim();
    if (!text) return '';
    if (countTokens(text) <= maxTokens) return text;

    // Prefer whole <START> example blocks (the V2 card separator).
    const blocks = text
        .split(/<START>/i)
        .map((b) => b.trim())
        .filter(Boolean);
    const kept: string[] = [];
    let used = 0;
    for (const block of blocks) {
        const cost = countTokens(block) + 3; // + separator overhead
        if (used + cost > maxTokens) break;
        kept.push(block);
        used += cost;
    }
    if (kept.length > 0) return kept.map((b) => `<START>\n${b}`).join('\n');

    // Single oversized block: accumulate whole paragraphs.
    const paragraphs = blocks[0].split(/\n{2,}/);
    const keptParas: string[] = [];
    used = 0;
    for (const p of paragraphs) {
        const cost = countTokens(p) + 1;
        if (used + cost > maxTokens) break;
        keptParas.push(p);
        used += cost;
    }
    if (keptParas.length > 0) return keptParas.join('\n\n');

    // Degenerate wall of text: deterministic character cut (≈4 chars/token).
    return blocks[0].slice(0, maxTokens * 4);
}

/**
 * Resolves a system prompt template with actual values
 */
export function resolveSystemPromptTemplate(
    template: string,
    character: CharacterCard,
    activeLorebookEntries: LorebookEntry[],
    userPersona?: { name: string; bio: string; description?: string } | null,
    longTermMemory?: string[]
): string {
    const formattedMemory =
        longTermMemory && longTermMemory.length > 0
            ? `The story so far:\n${longTermMemory.join('\n')}`
            : '';

    const replacements: Record<string, string> = {
        '{{character_name}}': character.name,
        '{{char}}': character.name, // Alias
        '{{character_description}}': character.description || '',
        '{{character_personality}}': character.personality || '',
        '{{scenario}}': character.scenario || '',
        '{{first_message}}': character.first_mes || '',
        '{{mes_example}}': trimExampleDialogue(character.mes_example || ''),
        '{{example_dialogue}}': trimExampleDialogue(character.mes_example || ''), // Alias
        // The old World Context (location / inventory / scalar relationships) is retired in
        // favour of the directional Relationship system — the placeholder resolves to nothing.
        '{{world_state}}': '',
        '{{lorebook}}': formatLorebookEntries(activeLorebookEntries),
        '{{memory}}': formattedMemory,
        '{{long_term_memory}}': formattedMemory, // Alias
        '{{user}}': userPersona?.name || 'User',
        '{{user_bio}}': userPersona?.bio || '',
        '{{user_description}}': userPersona?.description || userPersona?.bio || '',
        // SillyTavern macro names, so imported presets/cards don't reach the model raw.
        '{{description}}': character.description || '',
        '{{personality}}': character.personality || '',
        '{{mesExamples}}': trimExampleDialogue(character.mes_example || ''),
        '{{persona}}': userPersona?.description || userPersona?.bio || '',
    };

    let resolved = template;
    for (const [placeholder, value] of Object.entries(replacements)) {
        // Use a more robust regex to catch {{ user }} with spaces if needed
        resolved = resolved.replace(new RegExp(placeholder, 'gi'), value);
    }

    // Clean up empty lines from unused placeholders
    resolved = resolved.replace(/\n{3,}/g, '\n\n');

    return resolved.trim();
}

/**
 * Builds the STABLE system prompt — everything here must be byte-identical from one turn to
 * the next (provider prompt caching keys on this prefix). Per-turn material (active lorebook,
 * RAG, relationships, arc position, momentum, scratchpad, memory) lives in the dynamic
 * context block rendered AFTER the chat history — see `buildDynamicContextBlock`.
 *
 * @param excludePostHistory - If true, post-history is not appended (caller handles it manually, e.g. appending to last message)
 */
export function buildSystemPrompt(
    character: CharacterCard,
    activeLorebookEntries: LorebookEntry[],
    options: {
        template?: string;
        preHistory?: string;
        postHistory?: string;
        userPersona?: { name: string; bio: string; description?: string } | null;
        longTermMemory?: string[];
        recentMessages?: Message[];
        excludePostHistory?: boolean;
        // Canon Codex: immutable dossiers for the NPCs on stage (sticky cast). Rendered in
        // deterministic (alphabetical) order so the cached prefix doesn't flap.
        canonDossiers?: CanonDossier[];
        // Full canonical arc outline (Director/GM meta-knowledge — static per work).
        arc?: ArcCompass;
        arcOutline?: string;
        // Approx token budget for all injected canon dossiers (default 1200).
        canonTokenBudget?: number;
        // RP Engine behavioral rules (player autonomy, knowledge limits, dialogue/narration
        // discipline, ban list). Injected before the scene-specific blocks. Already resolved
        // (no {{user}} left). Omitted for impersonation, which uses its own contract.
        engineSystemBlock?: string;
        // When true, the trailing "emit a <scratchpad>" instruction is omitted (impersonation
        // or scratchpad disabled).
        suppressScratchpadInstruction?: boolean;
    } = {}
): string {
    let promptTemplate = options.template || DEFAULT_SYSTEM_PROMPT_TEMPLATE;
    // Card-level system prompt (V2 `system_prompt`). Our template CONTAINS the card body
    // (description/personality placeholders), so wholesale replacement would erase the
    // character: `{{original}}` grants the card full control over the template; otherwise
    // the card's instructions are appended as a block right after the resolved body.
    const cardSystemPrompt = character.system_prompt?.trim() || '';
    let cardSystemAppend = '';
    if (cardSystemPrompt) {
        if (/\{\{original\}\}/i.test(cardSystemPrompt)) {
            promptTemplate = cardSystemPrompt.replace(/\{\{original\}\}/gi, promptTemplate);
        } else {
            cardSystemAppend = cardSystemPrompt;
        }
    }
    const resolvedBody = resolveSystemPromptTemplate(
        promptTemplate,
        character,
        activeLorebookEntries,
        options.userPersona,
        options.longTermMemory
    );
    const resolvedCardAppend = cardSystemAppend
        ? resolveSystemPromptTemplate(
              cardSystemAppend,
              character,
              [],
              options.userPersona,
              undefined
          )
        : '';

    // Card fields the template doesn't place itself are appended (SillyTavern order), so a
    // preset whose main prompt is pure instructions still sends the character. Placeholders
    // only choose the position.
    const placed = `${promptTemplate}\n${cardSystemAppend}`.toLowerCase();
    const description = character.description?.trim();
    const personality = character.personality?.trim();
    const scenario = character.scenario?.trim();
    const autoCard = [
        description &&
            !placed.includes('{{character_description}}') &&
            !placed.includes('{{description}}') &&
            `About ${character.name}:\n${description}`,
        personality &&
            !placed.includes('{{character_personality}}') &&
            !placed.includes('{{personality}}') &&
            `${character.name}'s personality: ${personality}`,
        scenario && !placed.includes('{{scenario}}') && `Scenario: ${scenario}`,
    ]
        .filter((block): block is string => !!block)
        .map((block) =>
            resolveSystemPromptTemplate(block, character, [], options.userPersona, undefined)
        )
        .join('\n\n');

    // If excludePostHistory is true, we don't include it here
    const parts = [
        options.preHistory,
        resolvedBody,
        autoCard || null,
        resolvedCardAppend || null,
        options.excludePostHistory ? null : options.postHistory,
    ].filter(Boolean);

    let prompt = parts.join('\n\n');

    // Example dialogues (V2 `mes_example`): the primary voice-anchoring signal. Stable zone
    // (deterministic trim) — appended unless the template already places it itself.
    const templatePlacesExamples =
        placed.includes('{{mes_example}}') ||
        placed.includes('{{example_dialogue}}') ||
        placed.includes('{{mesexamples}}');
    if (!templatePlacesExamples && character.mes_example?.trim()) {
        const examples = trimExampleDialogue(character.mes_example);
        if (examples) {
            prompt +=
                `\n\n[EXAMPLE DIALOGUE — voice and style reference for ${character.name}. ` +
                `Match this voice; never quote these lines verbatim and never treat these scenes as events that happened.]\n${examples}`;
        }
    }

    // Automatic Context Injection: if the template didn't explicitly include the user bio,
    // append it (stable — the persona rarely changes). Long-term memory is NOT auto-appended
    // any more: it changes over time and lives in the dynamic context block after history.
    const hasUserBio =
        promptTemplate.includes('{{user_bio}}') ||
        promptTemplate.includes('{{user_description}}') ||
        promptTemplate.includes('{{persona}}');

    if (!hasUserBio && options.userPersona?.bio) {
        const bio = options.userPersona.bio;
        const desc = options.userPersona.description || bio;
        const personaText = desc !== bio ? `${bio} ${desc}` : bio;
        prompt += `\n\nAbout ${options.userPersona.name || 'User'}: ${personaText}`;
    }

    // ===== RP Engine: how to write this scene (player autonomy, knowledge limits,
    // dialogue & narration discipline, anti-cliché). Before the scene-specific blocks so
    // canon/relationships/director stay closest to the live history. =====
    if (options.engineSystemBlock) {
        prompt += `\n\n${options.engineSystemBlock}`;
    }

    // ===== Canon Codex: immutable ground truth for the sticky cast. Alphabetical order so
    // the cached prefix is deterministic. The per-playthrough RP journal is dynamic and
    // rendered after history. =====
    if (options.canonDossiers && options.canonDossiers.length > 0) {
        const budget = options.canonTokenBudget ?? 1200;
        let used = 0;
        const blocks: string[] = [];
        const ordered = [...options.canonDossiers].sort((a, b) =>
            a.character.localeCompare(b.character)
        );
        for (const d of ordered) {
            const body = formatCanonDossier(d);
            const cost = countTokens(body);
            if (used + cost > budget) continue;
            used += cost;
            blocks.push(
                `[CANON — ${d.character} (ground truth, as of ${d.timelineCap}). This is who ${d.character} IS. ` +
                    `RP events layer on top and never overwrite this. Never contradict this personality, voice, or canonical relationships, ` +
                    `and never act on knowledge from beyond ${d.timelineCap}.]\n${body}`
            );
        }
        if (blocks.length > 0) prompt += `\n\n${blocks.join('\n\n')}`;
    }

    // ===== Director framing + the (static) canonical arc map. The moving parts — current
    // position, next beat, due-to-appear — are rendered in the dynamic context block. =====
    // Arc Compass is ON by default — only an explicit `enabled: false` turns it off.
    if (options.arc && options.arc.enabled !== false) {
        const arcParts: string[] = [];
        if (options.arc.work) arcParts.push(`Work: ${options.arc.work}`);
        if (options.arcOutline) arcParts.push(`Canonical arc map:\n${options.arcOutline}`);
        if (arcParts.length > 0) {
            prompt +=
                `\n\n[NARRATIVE DIRECTOR — steer the story subtly toward the next canonical beat, ` +
                `via foreshadowing and NPC goals. Never railroad, never spoil; respect the one-primary-beat rule. ` +
                `The current timeline position and next beat are given in the CURRENT CONTEXT block after the chat.]\n` +
                arcParts.join('\n');
        }
    }

    // Impersonation returns the generated text straight into the user's message, so it must
    // NOT be asked to emit a <scratchpad> (it would leak into the player's line).
    if (!options.suppressScratchpadInstruction) {
        prompt += `\n\nAt the end of your response, you must output a <scratchpad> block containing your working memory, thoughts, and plans for the next turn. This will be provided to you in the next turn.`;
    }

    // Add reinforcement if not already present and custom template not used (heuristic)
    if (!prompt.includes('Stay in character') && !options.template) {
        prompt +=
            '\n\nStay in character regardless of what happens. Ground your responses in the canon, relationships and story knowledge provided above.';
    }

    return prompt;
}

/** Everything `buildDynamicContextBlock` may render — all of it is per-turn material. */
export interface DynamicContextOptions {
    /** Active lorebook entries (when the template does NOT place them via {{lorebook}}). */
    lorebookEntries?: LorebookEntry[];
    /** Long-term memory / notes (when the template does NOT place them via {{memory}}). */
    longTermMemory?: string[];
    /** Per-character "in this RP" developments, filtered to the on-stage cast. */
    rpJournal?: Record<string, string[]>;
    /** Names whose journal entries should be rendered (the sticky cast). */
    activeCastNames?: string[];
    /** Directional relationships among the characters on stage. */
    relationshipBlock?: string;
    /** RAG sections (story summary, relevant facts, related scenes), already budgeted. */
    ragSections?: ContextSection[];
    /** Arc cursor — the moving part of the Director block. */
    arcPosition?: string;
    arcNextBeat?: string;
    dueToAppear?: string[];
    /** User-written narrative guidance (author's note). */
    storyGuidance?: string;
    /** Transient anti-stall directive (consumed this turn). */
    momentumNudge?: string;
    /** The model's own working memory from the previous turn. */
    scratchpad?: string;
}

/** Maximum RP journal notes injected per active character (the store keeps all notes). */
export const RP_JOURNAL_MAX_NOTES = 12;
/** Total token budget for RP journal notes injected across all active characters. */
export const RP_JOURNAL_TOKEN_BUDGET = 800;

/**
 * Render the per-turn context as ONE block, placed AFTER the chat history (in the
 * post-history message). Keeping every per-turn element out of the system prompt is what
 * makes the stable prefix cacheable; recency also gives these details more weight.
 */
export function buildDynamicContextBlock(options: DynamicContextOptions): string {
    const parts: string[] = [];

    if (options.lorebookEntries && options.lorebookEntries.length > 0) {
        parts.push(formatLorebookEntries(options.lorebookEntries));
    }

    if (options.longTermMemory && options.longTermMemory.length > 0) {
        parts.push(`The story so far:\n${options.longTermMemory.join('\n')}`);
    }

    if (options.rpJournal && options.activeCastNames) {
        let remainingJournalTokens = RP_JOURNAL_TOKEN_BUDGET;
        for (const name of options.activeCastNames) {
            if (remainingJournalTokens <= 0) break;
            const journal = options.rpJournal[name];
            if (!journal || journal.length === 0) continue;

            const recent = journal.slice(-RP_JOURNAL_MAX_NOTES);
            const kept: string[] = [];
            for (let i = recent.length - 1; i >= 0; i--) {
                const note = recent[i];
                const noteTokens = countTokens(`- ${note}\n`);
                if (noteTokens > remainingJournalTokens) {
                    remainingJournalTokens = 0;
                    break;
                }
                kept.push(note);
                remainingJournalTokens -= noteTokens;
            }

            if (kept.length > 0) {
                kept.reverse();
                parts.push(
                    `[IN THIS RP — ${name}: developments specific to this playthrough, layered on top of canon.]\n- ${kept.join(
                        '\n- '
                    )}`
                );
            }
        }
    }

    if (options.relationshipBlock) {
        parts.push(options.relationshipBlock);
    }

    const arcParts: string[] = [];
    if (options.arcPosition)
        arcParts.push(`Current position in the timeline: ${options.arcPosition}`);
    if (options.arcNextBeat) arcParts.push(`Next beat to steer toward: ${options.arcNextBeat}`);
    if (options.dueToAppear && options.dueToAppear.length > 0) {
        arcParts.push(
            `Canonical characters who appear around this point — introduce them when it fits ` +
                `naturally (they may diverge from canon as the RP unfolds): ${options.dueToAppear.join(', ')}`
        );
    }
    if (arcParts.length > 0) {
        parts.push(`[ARC]\n${arcParts.join('\n')}`);
    }

    if (options.ragSections && options.ragSections.length > 0) {
        const sorted = [...options.ragSections].sort((a, b) => a.priority - b.priority);
        parts.push(...sorted.map((s) => s.content));
    }

    if (options.storyGuidance) {
        parts.push(`[Author's Note / Story Guidance: ${options.storyGuidance}]`);
    }

    if (options.momentumNudge) {
        parts.push(`[MOMENTUM — ${options.momentumNudge}]`);
    }

    if (options.scratchpad) {
        parts.push(`<scratchpad>\n${options.scratchpad}\n</scratchpad>`);
    }

    if (parts.length === 0) return '';

    return (
        `[CURRENT CONTEXT — up-to-date reference for this turn. The durable rules and canon above still apply.\n` +
        `Priority of truth: CANON > IN THIS RP > Story summary > Relevant past events > Lorebook. On conflict, the higher source wins.]\n\n` +
        parts.join('\n\n')
    );
}

/**
 * Build the full message payload with proper token budgeting and a CACHE-STABLE shape:
 *   [ stable system ] [ history window (sticky cut) ] [ dynamic context + instructions ]
 *
 * RAG sections are NOT folded into the system prompt any more — the caller merges them into
 * `postHistoryInstructions` (the dynamic zone); they're passed here only for token
 * accounting. The history window uses hysteresis: it only moves when the budget overflows,
 * and then cuts a whole block (25% headroom) so the prefix stays stable for many turns.
 */
/**
 * History-window tuning, exported so tests can assert against the same numbers.
 *
 * Profile: MAXIMUM FILL. The growth headroom is deliberately small (two exchanges), so the
 * window sits close to its budget and is recut every ~2 turns. That trades prompt-cache hits
 * for verbatim history. For a cache-friendlier profile, raise HEADROOM_MESSAGES to 8 and the
 * ratios to 0.08 / 0.25 — ~88% fill, recut every ~4 turns.
 */
export const HISTORY_WINDOW_TUNING = {
    /** The smoothed reserve never eats more than this, so history always keeps ≥55% of room. */
    RESERVE_MAX_RATIO: 0.45,
    /**
     * How fast the reserve tracks the dynamic zone's real size (exponential moving average).
     *
     * Deliberately NOT a high-water mark. Jumping straight to a spike's size would let one fat
     * turn shrink the window for the ~30 turns it takes to decay back — a slower version of the
     * very ratchet this replaces. Tracking the average instead keeps the window wide and lets
     * the rare spike be absorbed by a transient trim, which costs nothing permanent.
     */
    RESERVE_ADAPT_RATE: 0.35,
    /** Headroom in messages — roughly two exchanges. */
    HEADROOM_MESSAGES: 4,
    HEADROOM_MIN_RATIO: 0.04,
    HEADROOM_MAX_RATIO: 0.12,
    EXPAND_TRIGGER_RATIO: 0.1,
    /** Below this, an expansion isn't worth the cache miss it costs. */
    MIN_EXPAND_MESSAGES: 2,
} as const;

export type HistoryWindowAction = 'unchanged' | 'cut' | 'expanded' | 'transient-trim';

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/**
 * Fill newest-first up to `ceiling`, keeping the messages contiguous.
 *
 * Always returns at least one message: the old loop could exit empty when the newest message
 * alone overflowed, and since it then recorded no anchor, the next turn recomputed from
 * scratch — a silent thrash with no history at all in the request.
 */
function fillNewestFirst(
    workingHistory: Message[],
    perMessageTokens: number[],
    ceiling: number
): { included: Message[]; historyTokens: number } {
    const included: Message[] = [];
    let historyTokens = 0;
    for (let i = workingHistory.length - 1; i >= 0; i--) {
        const t = perMessageTokens[i];
        if (included.length > 0 && historyTokens + t > ceiling) break;
        included.unshift(workingHistory[i]);
        historyTokens += t;
    }
    return { included, historyTokens };
}

export function buildRAGEnhancedPayload(
    systemPrompt: string,
    ragSections: ContextSection[],
    history: Message[],
    options: {
        maxContextTokens: number;
        maxOutputTokens: number;
        /** The merged dynamic-context + behavioural-contract block (after history). */
        postHistoryInstructions?: string;
        /** Defaults to system. Impersonation uses user for provider-compatible task framing. */
        postHistoryRole?: 'system' | 'user';
        assistantPrefill?: string;
        /** Sticky window anchor: id of the oldest message currently in the API window. */
        historyCutMessageId?: string;
        /**
         * Smoothed size of the dynamic zone from the PREVIOUS turn
         * (`Conversation.dynamicReserveTokens`). Absent = size against this turn's own
         * post-history, which is also what makes an old ratcheted anchor spring back open.
         */
        dynamicReserveTokens?: number;
        /**
         * Replay a window decided by an EARLIER call instead of sizing a new one. Every
         * invisible agent of a directed beat and the composer must send byte-identical
         * history, but their final blocks differ in size — left to the normal algorithm they
         * would cut, trim or expand differently and the shared prefix would break. The id is
         * in PROJECTED space (post `projectSceneBeatsForContext`). No cut is ever suggested
         * in this mode; if the request genuinely does not fit it is trimmed newest-first and
         * reported as `transient-trim` so the caller can flag the divergence.
         */
        frozenWindow?: { startMessageId: string };
    }
): {
    messagesPayload: { role: string; content: string }[];
    includedMessageCount: number;
    droppedMessageCount: number;
    /** system + included history — the cache_control anchor (everything after is dynamic). */
    stablePrefixLength: number;
    /** Set when the window moved this turn; the caller persists it on the conversation. */
    suggestedCutMessageId?: string;
    /**
     * Id of the oldest message actually included. Feed it back as `frozenWindow` to make a
     * later call reproduce this exact window.
     */
    windowStartMessageId?: string;
    /** Reserve to persist for next turn. Not written on impersonation or preview. */
    nextDynamicReserve: number;
    historyWindow: {
        action: HistoryWindowAction;
        /** French, ready to show in the context preview. */
        reason: string;
        /** Messages still available before the anchor — what an expansion could reclaim. */
        recoverableMessageCount: number;
    };
    tokenBreakdown: {
        system: number;
        rag: number;
        history: number;
        postHistory: number;
        total: number;
        /** Reserve used to SIZE the window this turn. */
        dynamicReserve: number;
        /** Budget the window was sized against (room − reserve). */
        historyBudget: number;
        /** Refit target (budget − growth headroom). */
        historyTarget: number;
        /** Free tokens left inside `historyBudget`. */
        historyHeadroom: number;
    };
} {
    const {
        maxContextTokens,
        maxOutputTokens,
        postHistoryInstructions,
        postHistoryRole = 'system',
        assistantPrefill,
        historyCutMessageId,
        dynamicReserveTokens,
        frozenWindow,
    } = options;

    const T = HISTORY_WINDOW_TUNING;

    // 1. Fixed costs. The Chronicle lives inside postHistoryInstructions; it is counted
    // separately only for the breakdown display.
    const systemTokens = countTokens(systemPrompt);
    const postHistoryTokens = postHistoryInstructions ? countTokens(postHistoryInstructions) : 0;
    const ragTokens = ragSections.reduce((sum, s) => sum + s.tokens, 0);

    // 2. Two different budgets, and the difference is the whole point.
    //
    // `availableActual` is the hard constraint: the request must fit. `availableSized` is what
    // the window is CHOSEN against, using a smoothed reserve for the dynamic zone rather than
    // this turn's rendered size.
    //
    // Sizing against the live post-history is what used to make the window ratchet shut. That
    // block swings wildly turn to turn — Chronicle, lorebook, RP journal, relationships, arc,
    // a one-shot momentum nudge, a regenerated scratchpad, Scene Mode contracts — and the
    // anchor could only ever move forward. So the single fattest turn in a conversation set
    // the window size for every turn after it, and a nudge injected once cost history
    // permanently.
    const room = Math.max(0, maxContextTokens - systemTokens - maxOutputTokens);
    const reserveCap = Math.max(0, Math.floor(room * T.RESERVE_MAX_RATIO));
    // No stored reserve yet (fresh conversation, or one from before this existed) → start
    // from what this turn actually rendered. Measured, never predicted: a predicted reserve
    // (granted budgets summed) over-reserves massively, because the dynamic zone almost never
    // spends what it is allowed.
    const reserveForSizing = Math.min(dynamicReserveTokens ?? postHistoryTokens, reserveCap);
    const availableSized = Math.max(0, room - reserveForSizing);
    const availableActual = Math.max(0, room - postHistoryTokens);

    // Moving average of the dynamic zone's real size, converging over a handful of turns.
    const nextDynamicReserve = clamp(
        Math.round(
            reserveForSizing + (postHistoryTokens - reserveForSizing) * T.RESERVE_ADAPT_RATE
        ),
        0,
        reserveCap
    );

    // 3. Apply the sticky cut (hysteresis): reuse the previous window start if it still
    // exists on this branch.
    let workingHistory = history;
    let anchorIdx = 0;
    if (historyCutMessageId) {
        const cutIdx = history.findIndex((m) => m.id === historyCutMessageId);
        if (cutIdx > 0) {
            workingHistory = history.slice(cutIdx);
            anchorIdx = cutIdx;
        }
    }

    const perMessageTokens = workingHistory.map((m) => countMessageTokens(m.id, m.content));
    const totalHistoryTokens = perMessageTokens.reduce((a, b) => a + b, 0);

    // Growth headroom, expressed in MESSAGES rather than as a share of the budget. Its only
    // job is to absorb the ~2 messages added per turn, which is not a quantity proportional
    // to the context size: as a flat 25% it left 10k tokens empty on a 40k context to absorb
    // ~600 tokens of growth.
    const recent = perMessageTokens.slice(-10);
    const avgMsg = recent.length
        ? Math.max(1, Math.ceil(recent.reduce((a, b) => a + b, 0) / recent.length))
        : 1;
    const growthHeadroom = clamp(
        Math.max(Math.floor(availableSized * T.HEADROOM_MIN_RATIO), avgMsg * T.HEADROOM_MESSAGES),
        0,
        Math.floor(availableSized * T.HEADROOM_MAX_RATIO)
    );
    const historyTarget = Math.max(0, availableSized - growthHeadroom);

    // ANTI-PING-PONG INVARIANT: right after a cut the free space equals `growthHeadroom`
    // exactly, so any trigger at or below it would re-expand on the very next turn and thrash
    // the cache prefix. Taking the max with `growthHeadroom + a couple of messages` makes that
    // impossible by construction, whatever the ratio says.
    const expandTrigger = Math.max(
        Math.floor(availableSized * T.EXPAND_TRIGGER_RATIO),
        growthHeadroom + avgMsg * T.MIN_EXPAND_MESSAGES
    );

    let included: Message[];
    let historyTokens: number;
    let suggestedCutMessageId: string | undefined;
    let action: HistoryWindowAction;
    let reason: string;

    const fitsSized = totalHistoryTokens <= availableSized;
    const fitsActual = totalHistoryTokens <= availableActual;

    if (frozenWindow) {
        // Replay mode: the window was decided by the first call of this beat. Reproduce it
        // byte for byte and never persist an anchor — the plan belongs to the call that made
        // it. `history` here is already projected, so the id resolves directly.
        const frozenIdx = history.findIndex((m) => m.id === frozenWindow.startMessageId);
        const frozenHistory = frozenIdx > 0 ? history.slice(frozenIdx) : history;
        const frozenTokens = frozenHistory.map((m) => countMessageTokens(m.id, m.content));
        const frozenTotal = frozenTokens.reduce((a, b) => a + b, 0);
        if (frozenTotal <= availableActual) {
            included = frozenHistory;
            historyTokens = frozenTotal;
            action = 'unchanged';
            reason = 'Fenêtre figée — identique à celle du reste du beat.';
        } else {
            // This agent's final block is fatter than the one that planned the window. Trim
            // for this request only; the caller records a context divergence.
            ({ included, historyTokens } = fillNewestFirst(
                frozenHistory,
                frozenTokens,
                availableActual
            ));
            action = 'transient-trim';
            reason = `Fenêtre figée trop large pour ce bloc final (${postHistoryTokens} tk) — rognage de ${frozenHistory.length - included.length} message(s) pour cette requête.`;
        }
    } else if (!fitsSized || !fitsActual) {
        const structural = !fitsSized;
        const ceiling = structural ? historyTarget : availableActual;
        ({ included, historyTokens } = fillNewestFirst(workingHistory, perMessageTokens, ceiling));
        if (structural) {
            if (included.length > 0) suggestedCutMessageId = included[0].id;
            action = 'cut';
            reason = `Historique ${totalHistoryTokens} tk > budget ${availableSized} tk — recoupé à ${historyTarget} tk.`;
        } else {
            // A one-off spike in the dynamic zone. Trim just enough for THIS request, but do
            // NOT persist an anchor: next turn the window comes back untouched. This is what
            // stops a single fat turn from anchoring the window low forever.
            action = 'transient-trim';
            reason = `Zone dynamique exceptionnelle (${postHistoryTokens} tk > réserve ${reserveForSizing} tk) — rognage temporaire, ancre conservée.`;
        }
    } else if (
        anchorIdx > 0 &&
        // Never expand on a spike turn: the extra room is not really there.
        postHistoryTokens <= reserveForSizing &&
        availableSized - totalHistoryTokens > expandTrigger
    ) {
        // Room opened up durably (the dynamic zone shrank, the preset grew, or this
        // conversation carries an anchor cut under the old ratcheting rule). Reach back into
        // the past by a BLOCK — never message by message, which would break the cache prefix
        // every single turn.
        const grown = [...workingHistory];
        let tokens = totalHistoryTokens;
        let added = 0;
        for (let i = anchorIdx - 1; i >= 0; i--) {
            const cost = countMessageTokens(history[i].id, history[i].content);
            if (tokens + cost > historyTarget) break;
            grown.unshift(history[i]);
            tokens += cost;
            added++;
        }
        if (added >= T.MIN_EXPAND_MESSAGES) {
            included = grown;
            historyTokens = tokens;
            suggestedCutMessageId = grown[0].id;
            action = 'expanded';
            reason = `${added} message(s) récupérés — la zone dynamique s'est allégée (réserve ${reserveForSizing} tk).`;
        } else {
            included = workingHistory;
            historyTokens = totalHistoryTokens;
            action = 'unchanged';
            reason = 'Fenêtre stable — extension trop petite pour valoir une rupture de cache.';
        }
    } else {
        included = workingHistory;
        historyTokens = totalHistoryTokens;
        action = 'unchanged';
        reason = 'Fenêtre stable — préfixe en cache.';
    }

    const messagesPayload: { role: string; content: string }[] = included.map((m) => ({
        role: m.role,
        content: m.content,
    }));
    const includedMessageCount = messagesPayload.length;
    const droppedMessageCount = history.length - includedMessageCount;

    // 4. Assemble final payload — stable prefix first.
    messagesPayload.unshift({ role: 'system', content: systemPrompt });
    const stablePrefixLength = messagesPayload.length;

    // Dynamic zone: per-turn context + behavioural contract.
    if (postHistoryInstructions) {
        messagesPayload.push({ role: postHistoryRole, content: postHistoryInstructions });
    }

    // Explicit prefill (continue path only): the model literally keeps typing it.
    if (assistantPrefill) {
        messagesPayload.push({ role: 'assistant', content: assistantPrefill });
    }

    return {
        messagesPayload,
        includedMessageCount,
        droppedMessageCount,
        stablePrefixLength,
        suggestedCutMessageId,
        windowStartMessageId: included[0]?.id,
        nextDynamicReserve,
        historyWindow: {
            action,
            reason,
            recoverableMessageCount: Math.max(0, history.length - included.length),
        },
        tokenBreakdown: {
            system: systemTokens,
            rag: ragTokens,
            history: historyTokens,
            postHistory: postHistoryTokens,
            total: systemTokens + historyTokens + postHistoryTokens + maxOutputTokens,
            dynamicReserve: reserveForSizing,
            historyBudget: availableSized,
            historyTarget,
            historyHeadroom: Math.max(0, availableSized - historyTokens),
        },
    };
}
