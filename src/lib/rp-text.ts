export interface RpSegment {
    text: string;
    kind: 'dialogue' | 'narration';
    strong: boolean;
    emphasis: boolean;
}

const CLOSING_QUOTE: Record<string, string> = { '"': '"', '“': '”', '«': '»' };
const SCENE_BREAK = /^\s*(?:[*_-]\s*){3,}$/;
const WORD = /[\p{L}\p{N}]/u;
const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

/**
 * Split one line of AI prose into dialogue and narration, without its `*` / `**` markers.
 * Tolerates unfinished text (streaming): an open quote or marker runs to the end of the line.
 */
export function parseRpLine(line: string): RpSegment[] {
    const narration = { kind: 'narration', strong: false, emphasis: false } as const;
    if (!line) return [];
    if (SCENE_BREAK.test(line)) return [{ text: line, ...narration }];

    const segments: RpSegment[] = [];
    // « — Viens, dit-elle. »: French dialogue has no closing mark, the whole line is speech.
    const dashLine = /^\s*—\s/.test(line);
    let closing: string | null = null;
    let strong = false;
    let outerEmphasis = false;
    // Kept apart: `*She says "come" softly.*` must not turn her words into emphasis.
    let quoteEmphasis = false;

    const push = (text: string) => {
        const kind = dashLine || closing ? 'dialogue' : 'narration';
        const emphasis = closing ? quoteEmphasis : outerEmphasis;
        const last = segments.at(-1);
        if (last && last.kind === kind && last.strong === strong && last.emphasis === emphasis)
            last.text += text;
        else segments.push({ text, kind, strong, emphasis });
    };

    let i = 0;
    while (i < line.length) {
        const char = line[i];

        if (char === '*') {
            const size = line[i + 1] === '*' ? 2 : 1;
            const before = line[i - 1];
            const after = line[i + size];
            const isOpen = size === 2 ? strong : closing ? quoteEmphasis : outerEmphasis;
            const isBullet = size === 1 && isSpace(before) && after !== undefined && isSpace(after);
            // « 2*3 », « p*tain »: glued between two characters and closing nothing.
            const isInsideWord =
                !isOpen && !!before && !!after && WORD.test(before) && WORD.test(after);
            if (isBullet || isInsideWord) push(line.slice(i, i + size));
            else if (size === 2) strong = !strong;
            else if (closing) quoteEmphasis = !quoteEmphasis;
            else outerEmphasis = !outerEmphasis;
            i += size;
            continue;
        }

        if (closing) {
            push(char);
            if (char === closing) {
                closing = null;
                quoteEmphasis = false;
            }
        } else {
            // A straight quote after a digit is a unit (« 5" »), not the start of a line.
            const isUnit = char === '"' && /\d/.test(line[i - 1] ?? '');
            if (CLOSING_QUOTE[char] && !isUnit) closing = CLOSING_QUOTE[char];
            push(char);
        }
        i++;
    }
    return segments;
}
