import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const dark = readFileSync('src/app/globals.css', 'utf8').split('.dark {')[1].split('}')[0];
const color = (name: string) => new RegExp(`--${name}: ([^;]+);`).exec(dark)![1];

/** WCAG relative luminance of `#rrggbb` or `oklch(L C H)`. */
function luminance(value: string): number {
    let rgb: number[];
    if (value.startsWith('#')) {
        rgb = [1, 3, 5]
            .map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
            .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    } else {
        const [L, C, H] = value.match(/[\d.]+/g)!.map(Number);
        const a = C * Math.cos((H * Math.PI) / 180);
        const b = C * Math.sin((H * Math.PI) / 180);
        const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
        const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
        const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
        rgb = [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ].map((c) => Math.min(1, Math.max(0, c)));
    }
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

it.each([
    ['muted-foreground', 'background'],
    ['muted-foreground', 'muted'],
    ['primary-foreground', 'primary'],
])('%s is readable on %s (dark theme)', (text, background) => {
    const [a, b] = [luminance(color(text)), luminance(color(background))].sort((x, y) => y - x);
    expect((a + 0.05) / (b + 0.05)).toBeGreaterThanOrEqual(4.5);
});
