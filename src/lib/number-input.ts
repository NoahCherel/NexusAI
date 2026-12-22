export interface NumberInputOptions {
    min?: number;
    max?: number;
    integer?: boolean;
}

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Parse a user-typed numeric string, accepting both '.' and ',' decimal separators.
 * Returns null if empty, incomplete (e.g. '-'), non-numeric, non-integer when required,
 * or outside the inclusive [min, max] bounds.
 */
export function parseNumberInput(raw: string, options: NumberInputOptions = {}): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const normalized = trimmed.replace(',', '.');
    if (!NUMBER_PATTERN.test(normalized)) return null;
    if (options.integer && normalized.includes('.')) return null;

    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return null;
    if (options.integer && !Number.isInteger(parsed)) return null;
    if (options.min !== undefined && parsed < options.min) return null;
    if (options.max !== undefined && parsed > options.max) return null;

    return Object.is(parsed, -0) ? 0 : parsed;
}
