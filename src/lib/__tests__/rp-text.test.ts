import { describe, expect, it } from 'vitest';
import { parseRpLine } from '@/lib/rp-text';

const brief = (line: string) =>
    parseRpLine(line).map((s) =>
        [s.kind === 'dialogue' ? 'D' : 'N', s.strong && 'B', s.emphasis && 'E', s.text]
            .filter(Boolean)
            .join('|')
    );
const text = (line: string) =>
    parseRpLine(line)
        .map((s) => s.text)
        .join('');

describe('parseRpLine', () => {
    it('separates narration from dialogue and drops the markers', () => {
        expect(brief('*Hana sourit.* "Viens."')).toEqual(['N|E|Hana sourit.', 'N| ', 'D|"Viens."']);
        expect(brief('Hana sourit. "Viens." Elle part.')).toEqual([
            'N|Hana sourit. ',
            'D|"Viens."',
            'N| Elle part.',
        ]);
    });

    it('reads French and curly quotes, and dash dialogue', () => {
        expect(brief('« Bonjour »')).toEqual(['D|« Bonjour »']);
        expect(brief('“Bonjour”')).toEqual(['D|“Bonjour”']);
        expect(brief('— Viens, dit-elle.')).toEqual(['D|— Viens, dit-elle.']);
    });

    it('keeps emphasis inside speech, not around it', () => {
        expect(brief('"C\'est *vraiment* loin"')).toEqual([
            'D|"C\'est ',
            'D|E|vraiment',
            'D| loin"',
        ]);
        expect(brief('*Elle dit "viens" tout bas.*')).toEqual([
            'N|E|Elle dit ',
            'D|"viens"',
            'N|E| tout bas.',
        ]);
    });

    it('closes speech only with the matching quote', () => {
        expect(brief('« Il a dit "oui" hier »')).toEqual(['D|« Il a dit "oui" hier »']);
    });

    it('leaves asterisks that are not markers', () => {
        for (const line of ['2 * 3', '2*3', '* item', '***', '* * *', '---', 'p*tain', 'f**k'])
            expect(text(line)).toBe(line);
    });

    it('accepts text still being written', () => {
        expect(brief('*Elle avance')).toEqual(['N|E|Elle avance']);
        expect(brief('Elle dit : "Je vou')).toEqual(['N|Elle dit : ', 'D|"Je vou']);
        expect(text('*Elle avance **vi')).toBe('Elle avance vi');
        expect(parseRpLine('*')).toEqual([]);
        expect(parseRpLine('')).toEqual([]);
    });

    it('handles bold, alone or combined', () => {
        expect(brief('**Attention**')).toEqual(['N|B|Attention']);
        expect(brief('***Stop***')).toEqual(['N|B|E|Stop']);
    });

    it('does not read a measure as the start of speech', () => {
        expect(brief('Une lame de 5" au poing.')).toEqual(['N|Une lame de 5" au poing.']);
    });

    it('loses nothing but the markers', () => {
        const line = '*Elle rit.* « Tu es **sûr** ? » demande-t-elle, *amusée*. "Oui"';
        expect(text(line)).toBe(line.replaceAll('*', ''));
    });
});
