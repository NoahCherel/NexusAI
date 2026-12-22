/**
 * Compare a form snapshot taken when an editor opened against the current field values.
 */
export function isFormDirty<T extends Record<string, string>>(initial: T, current: T): boolean {
    const keys = new Set([...Object.keys(initial), ...Object.keys(current)]);
    for (const key of keys) {
        if (initial[key] !== current[key]) return true;
    }
    return false;
}
