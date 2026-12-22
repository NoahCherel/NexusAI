/** Character pictures live in IndexedDB: enough for a full-screen portrait. */
export const CHARACTER_AVATAR = { max: 768 };
/**
 * Persona pictures live in the settings (localStorage, ~5 MB), and `settings-storage.ts` keeps
 * up to 5 past copies: each one counts six times. A full storage stops ALL settings from being
 * saved, hence the hard limit.
 */
export const PERSONA_AVATAR = { max: 128, maxChars: 12_000 };

export function fitWithin(
    width: number,
    height: number,
    max: number
): { width: number; height: number } {
    const scale = Math.min(1, max / Math.max(width, height));
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}

function loadImage(file: File): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Image illisible'));
        };
        image.src = url;
    });
}

/** Shrink a photo to a JPEG data URL, lowering quality then size until it fits `maxChars`. */
export async function imageFileToDataUrl(
    file: File,
    { max, maxChars = Infinity }: { max: number; maxChars?: number }
): Promise<string> {
    const image = await loadImage(file);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context || !image.naturalWidth) throw new Error('Image illisible');
    for (let side = max; side >= 32; side = Math.round(side * 0.75)) {
        const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, side);
        canvas.width = width;
        canvas.height = height;
        // JPEG has no transparency: without this, a cut-out picture turns black.
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        for (const quality of [0.8, 0.65, 0.5]) {
            const url = canvas.toDataURL('image/jpeg', quality);
            if (url.length <= maxChars) return url;
        }
    }
    throw new Error('Image trop lourde');
}
