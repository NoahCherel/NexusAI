import { describe, expect, it } from 'vitest';
import { foldText, textHasKey, nameTerms } from '@/lib/ai/lexical-match';

describe('lexical-match', () => {
    it('folds accents, case, French elisions, and punctuation', () => {
        expect(foldText("L'Académie d'Été — « c'est l’heure ! »")).toBe('academie ete est heure');
        expect(foldText("Aujourd'hui, qu'il vienne.")).toBe('aujourd hui il vienne');
    });

    it('matches accented plural (épée ↔ les Épées)', () => {
        expect(textHasKey(foldText('Il brandit les Épées anciennes.'), 'épée')).toBe(true);
        expect(textHasKey(foldText('Les châteaux du nord'), 'château')).toBe(true);
    });

    it("matches across French elisions (academie ↔ l'Académie)", () => {
        expect(textHasKey(foldText("Nous retournons à l'Académie demain."), 'academie')).toBe(true);
        expect(textHasKey(foldText('Nous retournons à l’Académie demain.'), 'academie')).toBe(true);
    });

    it('enforces whole-word boundaries (chat ↮ château, Konoha ↮ Konohamaru)', () => {
        expect(textHasKey(foldText('Le vieux château surplombe la vallée.'), 'chat')).toBe(false);
        expect(textHasKey(foldText('Konohamaru court dans la rue.'), 'Konoha')).toBe(false);
        expect(textHasKey(foldText('Konoha est en alerte.'), 'Konoha')).toBe(true);
    });

    it('matches multi-word keys consecutively (Grand Prêtre ↔ le grand pretre)', () => {
        expect(textHasKey(foldText('Devant le grand pretre silencieux'), 'Grand Prêtre')).toBe(
            true
        );
        expect(textHasKey(foldText('Le grand sage et le pretre'), 'Grand Prêtre')).toBe(false);
    });

    it('extracts proper name terms without French or English stop words', () => {
        expect(nameTerms("Elle confia l'épée à Sasuke")).toEqual(['sasuke']);
        expect(nameTerms('After the battle, Then Kakashi met Jiraiya and Kakashi left.')).toEqual([
            'kakashi',
            'jiraiya',
        ]);
        expect(nameTerms("Pendant la nuit, L'Académie brûla.")).toEqual(['academie']);
        expect(nameTerms("Sasuke's blade broke")).toEqual(['sasuke']);
    });
});
