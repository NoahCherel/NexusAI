import { describe, expect, it } from 'vitest';
import {
    clampReasoningEffort,
    effortOptions,
    legacyReasoningSetting,
    normalizeNanoGptReasoning,
    normalizeOpenRouterReasoning,
    parseReasoningSetting,
    REASONING_EFFORTS,
} from '@/lib/ai/reasoning-effort';

describe('clampReasoningEffort', () => {
    it('returns undefined for auto regardless of model metadata', () => {
        expect(clampReasoningEffort('auto', undefined)).toBeUndefined();
        expect(clampReasoningEffort('auto', null)).toBeUndefined();
        expect(clampReasoningEffort('auto', { efforts: ['low', 'high'] })).toBeUndefined();
    });

    it('returns undefined when the model is known not to reason (null)', () => {
        for (const effort of REASONING_EFFORTS) {
            expect(clampReasoningEffort(effort, null)).toBeUndefined();
        }
    });

    it('returns exact matches when the model lists supported efforts', () => {
        const info = { efforts: ['none', 'low', 'medium', 'high'] as const };
        expect(clampReasoningEffort('none', { efforts: [...info.efforts] })).toBe('none');
        expect(clampReasoningEffort('medium', { efforts: [...info.efforts] })).toBe('medium');
        expect(clampReasoningEffort('high', { efforts: [...info.efforts] })).toBe('high');
    });

    it('clamps GLM [max, high, low] with ties going to the higher level', () => {
        const glm = { efforts: ['max', 'high', 'low'] as ('max' | 'high' | 'low')[] };
        expect(clampReasoningEffort('medium', glm)).toBe('high');
        expect(clampReasoningEffort('none', glm)).toBe('low');
        expect(clampReasoningEffort('minimal', glm)).toBe('low');
        expect(clampReasoningEffort('xhigh', glm)).toBe('max');
    });

    it('clamps Gemini [high, medium, low] at both ends', () => {
        const gemini = { efforts: ['high', 'medium', 'low'] as ('high' | 'medium' | 'low')[] };
        expect(clampReasoningEffort('none', gemini)).toBe('low');
        expect(clampReasoningEffort('max', gemini)).toBe('high');
        expect(clampReasoningEffort('xhigh', gemini)).toBe('high');
    });

    it('handles unknown metadata (undefined): passes levels through except none', () => {
        expect(clampReasoningEffort('high', undefined)).toBe('high');
        expect(clampReasoningEffort('low', undefined)).toBe('low');
        expect(clampReasoningEffort('none', undefined)).toBeUndefined();
    });

    it('handles no effort list with mandatory flag', () => {
        expect(clampReasoningEffort('none', { mandatory: false })).toBe('none');
        expect(clampReasoningEffort('high', { mandatory: false })).toBe('high');
        expect(clampReasoningEffort('none', { mandatory: true })).toBeUndefined();
        expect(clampReasoningEffort('high', { mandatory: true })).toBe('high');
        expect(clampReasoningEffort('none', {})).toBeUndefined();
    });
});

describe('parseReasoningSetting', () => {
    it('accepts auto and all seven reasoning efforts', () => {
        expect(parseReasoningSetting('auto')).toBe('auto');
        for (const effort of REASONING_EFFORTS) {
            expect(parseReasoningSetting(effort)).toBe(effort);
        }
    });

    it('maps SillyTavern "min" to "minimal"', () => {
        expect(parseReasoningSetting('min')).toBe('minimal');
    });

    it('returns undefined for garbage or non-string values', () => {
        for (const bad of ['', 'turbo', 'HIGH', 'off', null, undefined, 42, true, false, {}]) {
            expect(parseReasoningSetting(bad)).toBeUndefined();
        }
    });
});

describe('legacyReasoningSetting', () => {
    it('maps legacy booleans and ignores everything else', () => {
        expect(legacyReasoningSetting(true)).toBe('medium');
        expect(legacyReasoningSetting(false)).toBe('auto');
        expect(legacyReasoningSetting(undefined)).toBeUndefined();
        expect(legacyReasoningSetting(null)).toBeUndefined();
        expect(legacyReasoningSetting('true')).toBeUndefined();
        expect(legacyReasoningSetting(1)).toBeUndefined();
    });
});

describe('normalizeOpenRouterReasoning', () => {
    it('returns null when absent or not an object', () => {
        expect(normalizeOpenRouterReasoning(undefined)).toBeNull();
        expect(normalizeOpenRouterReasoning(null)).toBeNull();
        expect(normalizeOpenRouterReasoning(false)).toBeNull();
        expect(normalizeOpenRouterReasoning('high')).toBeNull();
        expect(normalizeOpenRouterReasoning(['low'])).toBeNull();
    });

    it('keeps known efforts and drops unknown ones', () => {
        expect(
            normalizeOpenRouterReasoning({
                supported_efforts: ['low', 'turbo', 'high', 123, 'high'],
                mandatory: true,
            })
        ).toEqual({ efforts: ['low', 'high'], mandatory: true });
    });

    it('omits efforts when absent or emptied after filtering', () => {
        expect(normalizeOpenRouterReasoning({ supported_efforts: ['unknown'] })).toEqual({});
        expect(normalizeOpenRouterReasoning({ mandatory: false })).toEqual({ mandatory: false });
        expect(normalizeOpenRouterReasoning({})).toEqual({});
    });
});

describe('normalizeNanoGptReasoning', () => {
    it('returns null when capabilities.reasoning is false and no reasoning object exists', () => {
        expect(normalizeNanoGptReasoning({ capabilities: { reasoning: false } })).toBeNull();
        expect(normalizeNanoGptReasoning({})).toBeNull();
    });

    it('maps reasoning.toggleable to mandatory', () => {
        expect(
            normalizeNanoGptReasoning({
                capabilities: { reasoning: true },
                reasoning: { supported_efforts: ['low', 'high'], toggleable: false },
            })
        ).toEqual({ efforts: ['low', 'high'], mandatory: true });

        expect(
            normalizeNanoGptReasoning({
                capabilities: { reasoning: true },
                reasoning: { supported_efforts: ['none', 'medium'], toggleable: true },
            })
        ).toEqual({ efforts: ['none', 'medium'], mandatory: false });

        expect(
            normalizeNanoGptReasoning({
                capabilities: { reasoning: true },
                reasoning: { supported_efforts: ['low'] },
            })
        ).toEqual({ efforts: ['low'] });
    });

    it('falls back to top-level reasoning_efforts and drops unknown values', () => {
        expect(
            normalizeNanoGptReasoning({
                capabilities: { reasoning: true },
                reasoning_efforts: ['low', 'bogus', 'max'],
            })
        ).toEqual({ efforts: ['low', 'max'] });

        expect(
            normalizeNanoGptReasoning({
                capabilities: { reasoning: true },
                reasoning_efforts: ['bogus'],
            })
        ).toEqual({});
    });
});

describe('effortOptions', () => {
    it('offers every level but none when the model is unknown', () => {
        expect(effortOptions(undefined, 'auto')).toEqual([
            'auto',
            ...REASONING_EFFORTS.filter((e) => e !== 'none'),
        ]);
    });

    it('offers only auto for a model that does not reason', () => {
        expect(effortOptions(null, 'auto')).toEqual(['auto']);
    });

    it('follows the levels listed by the model', () => {
        expect(effortOptions({ efforts: ['low', 'high'] }, 'auto')).toEqual([
            'auto',
            'low',
            'high',
        ]);
    });

    it('offers none only when thinking can really be turned off', () => {
        expect(effortOptions({ mandatory: false }, 'auto')).toContain('none');
        expect(effortOptions({ mandatory: true }, 'auto')).not.toContain('none');
        expect(effortOptions({}, 'auto')).not.toContain('none');
    });

    it('keeps the current setting even when the model refuses it', () => {
        expect(effortOptions({ efforts: ['low', 'high'] }, 'max')).toEqual([
            'auto',
            'low',
            'high',
            'max',
        ]);
    });
});
