'use client';

import { useState } from 'react';
import { Check, Folder, FolderMinus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { notifyError } from '@/components/ui/api-notification';
import { useCharacterStore } from '@/stores';
import { listFolders, resolveFolderName } from '@/lib/character-folders';
import type { CharacterCard } from '@/types';

/** File a character without dragging: pick a folder, create one, or take it out. */
export function MoveToFolderDialog({
    character,
    onClose,
}: {
    character: CharacterCard | null;
    onClose: () => void;
}) {
    return (
        <Dialog open={!!character} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="mobile-picker max-sm:!h-auto max-sm:translate-x-0 max-sm:translate-y-0 flex max-h-[80vh] max-w-md flex-col overflow-y-auto">
                {character && <FolderChoices character={character} onClose={onClose} />}
            </DialogContent>
        </Dialog>
    );
}

function FolderChoices({ character, onClose }: { character: CharacterCard; onClose: () => void }) {
    const { characters, updateCharacter } = useCharacterStore();
    const [name, setName] = useState('');
    const folders = listFolders(characters);
    const current = character.folder?.trim();

    const move = async (folder: string | undefined) => {
        try {
            if (folder !== current) await updateCharacter(character.id, { folder });
            onClose();
        } catch {
            notifyError('Déplacement impossible', 'Le personnage n’a pas bougé. Réessayez.');
        }
    };

    return (
        <>
            <div className="pr-10">
                <DialogTitle className="text-base">Déplacer vers un dossier</DialogTitle>
                <DialogDescription className="truncate">
                    {character.displayName || character.name}
                </DialogDescription>
            </div>
            {folders.length > 0 && (
                <div className="divide-y divide-border/40 rounded-lg border border-border/60 bg-card/50">
                    {folders.map((folder) => (
                        <button
                            key={folder}
                            type="button"
                            aria-pressed={folder === current}
                            onClick={() => void move(folder)}
                            className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm"
                        >
                            <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 flex-1 truncate">{folder}</span>
                            {folder === current && (
                                <Check className="h-4 w-4 shrink-0 text-primary" />
                            )}
                        </button>
                    ))}
                </div>
            )}
            <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    const folder = resolveFolderName(name, folders);
                    if (folder) void move(folder);
                }}
            >
                <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">
                    <span>Nouveau dossier</span>
                    <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="ex. : École de magie"
                    />
                </label>
                <Button type="submit" disabled={!name.trim()}>
                    Créer
                </Button>
            </form>
            {current && (
                <Button variant="outline" className="gap-2" onClick={() => void move(undefined)}>
                    <FolderMinus className="h-4 w-4" />
                    Retirer du dossier
                </Button>
            )}
        </>
    );
}
