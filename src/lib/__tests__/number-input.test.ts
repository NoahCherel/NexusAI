import { describe, expect, it } from 'vitest';
import { parseNumberInput } from '@/lib/number-input';

describe('parseNumberInput', () => {
    it('returns null for empty, whitespace, partial sign, or non-numeric strings', () => {
        expect(parseNumberInput('')).toBeNull();
        expect(parseNumberInput('   ')).toBeNull();
        expect(parseNumberInput('abc')).toBeNull();
        expect(parseNumberInput('-')).toBeNull();
        expect(parseNumberInput('+')).toBeNull();
        expect(parseNumberInput('.')).toBeNull();
        expect(parseNumberInput('12px')).toBeNull();
        expect(parseNumberInput('1,2,3')).toBeNull();
    });

    it('accepts comma and dot decimal separators', () => {
        expect(parseNumberInput('0,8')).toBe(0.8);
        expect(parseNumberInput('0.8')).toBe(0.8);
        expect(parseNumberInput(' 1,25 ')).toBe(1.25);
        expect(parseNumberInput('-0,5')).toBe(-0.5);
    });

    it('enforces min and max bounds inclusively', () => {
        expect(parseNumberInput('5', { max: 2 })).toBeNull();
        expect(parseNumberInput('2', { max: 2 })).toBe(2);
        expect(parseNumberInput('-1', { min: 0 })).toBeNull();
        expect(parseNumberInput('0', { min: 0 })).toBe(0);
        expect(parseNumberInput('-25', { min: -100, max: 100, integer: true })).toBe(-25);
        expect(parseNumberInput('-100', { min: -100, max: 100, integer: true })).toBe(-100);
        expect(parseNumberInput('-101', { min: -100, max: 100, integer: true })).toBeNull();
        expect(parseNumberInput('100', { min: -100, max: 100, integer: true })).toBe(100);
    });

    it('rejects decimals when integer is required', () => {
        expect(parseNumberInput('12.7', { integer: true })).toBeNull();
        expect(parseNumberInput('12,7', { integer: true })).toBeNull();
        expect(parseNumberInput('12.', { integer: true })).toBeNull();
        expect(parseNumberInput('12', { integer: true })).toBe(12);
    });

    it('normalizes negative zero to 0', () => {
        expect(Object.is(parseNumberInput('-0'), 0)).toBe(true);
    });
});
