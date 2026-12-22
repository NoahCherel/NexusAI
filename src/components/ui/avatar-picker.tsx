'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { notifyError } from '@/components/ui/api-notification';
import { imageFileToDataUrl } from '@/lib/image-file';

/** Pick a picture from the phone's gallery, or give its web address. */
export function AvatarPicker({
    value,
    onChange,
    onCommit,
    limits,
}: {
    value: string;
    onChange: (value: string) => void;
    /** For forms without a save button: called once the choice is final. */
    onCommit?: (value: string) => void;
    limits: { max: number; maxChars?: number };
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const isPhoto = value.startsWith('data:');

    const apply = (next: string) => {
        onChange(next);
        onCommit?.(next);
    };

    return (
        <div className="space-y-2">
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                aria-label="Photo"
                onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = ''; // the same photo can be picked again
                    if (!file) return;
                    setBusy(true);
                    try {
                        apply(await imageFileToDataUrl(file, limits));
                    } catch {
                        notifyError(
                            'Photo impossible à utiliser',
                            'Essayez une autre image (JPEG ou PNG). L’avatar n’a pas changé.'
                        );
                    } finally {
                        setBusy(false);
                    }
                }}
            />
            <div className="flex flex-wrap gap-2">
                <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    disabled={busy}
                    onClick={() => inputRef.current?.click()}
                >
                    {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                        <ImagePlus className="h-4 w-4" />
                    )}
                    Choisir une photo
                </Button>
                {value && (
                    <Button type="button" variant="ghost" onClick={() => apply('')}>
                        Retirer
                    </Button>
                )}
            </div>
            <Input
                type="url"
                inputMode="url"
                aria-label="Adresse web de l’image"
                className="bg-background/50"
                value={isPhoto ? '' : value}
                onChange={(e) => onChange(e.target.value)}
                onBlur={() => onCommit?.(value)}
                placeholder={
                    isPhoto
                        ? 'Photo enregistrée — ou collez une adresse'
                        : 'ou collez une adresse https://…'
                }
            />
        </div>
    );
}
