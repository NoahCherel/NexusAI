'use client';

import { useState } from 'react';
import { MoreVertical, Pencil, Trash2 } from 'lucide-react';
import type { Conversation } from '@/types/chat';
import type { Persona } from '@/stores/settings-store';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { conversationLabel } from '@/lib/conversation-label';

interface ConversationPickerProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    characterName: string;
    conversations: Conversation[];
    personas: Persona[];
    activeId: string | null;
    onSelect: (id: string) => void;
    onNew: () => void;
    onRename: (id: string, title: string) => void;
    onDelete: (id: string) => void;
}

const personaLabel = (conversation: Conversation, personas: Persona[]) => {
    const persona = personas.find((p) => p.id === conversation.lastPersonaId);
    if (persona) return persona.displayName || persona.name;
    if (conversation.lastPersonaId) return 'Persona indisponible';
    return conversation.lastPersonaId === null
        ? 'Aucun persona'
        : 'Persona à retrouver à l’ouverture';
};

export function ConversationPicker({
    open,
    onOpenChange,
    characterName,
    conversations,
    personas,
    activeId,
    onSelect,
    onNew,
    onRename,
    onDelete,
}: ConversationPickerProps) {
    const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
    // The discussion itself, not its id: its name must stay readable while the dialog closes.
    const [deleting, setDeleting] = useState<Conversation | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const sorted = [...conversations].sort(
        (a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)
    );

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) setRenaming(null);
                onOpenChange(next);
            }}
        >
            <DialogContent className="mobile-picker max-sm:translate-x-0 max-sm:translate-y-0 flex max-h-[80vh] w-[min(30rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden p-0">
                <div className="shrink-0 border-b p-4 pr-12">
                    <DialogTitle className="text-base">Discussions</DialogTitle>
                    <DialogDescription className="truncate">{characterName}</DialogDescription>
                </div>
                <div className="shrink-0 p-3">
                    <Button className="w-full" onClick={onNew}>
                        Nouvelle discussion
                    </Button>
                </div>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4">
                    {sorted.map((conversation) => {
                        const label = conversationLabel(conversation);
                        if (renaming?.id === conversation.id)
                            return (
                                <form
                                    key={conversation.id}
                                    className="space-y-2 rounded-lg border border-primary bg-card/50 p-3"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        if (!renaming.title.trim()) return;
                                        onRename(conversation.id, renaming.title);
                                        setRenaming(null);
                                    }}
                                >
                                    <Input
                                        autoFocus
                                        aria-label="Nom de la discussion"
                                        placeholder="ex. : Le voyage à Kyoto"
                                        maxLength={80}
                                        value={renaming.title}
                                        onChange={(e) =>
                                            setRenaming({
                                                id: conversation.id,
                                                title: e.target.value,
                                            })
                                        }
                                    />
                                    <div className="flex justify-end gap-2">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            onClick={() => setRenaming(null)}
                                        >
                                            Annuler
                                        </Button>
                                        <Button type="submit" disabled={!renaming.title.trim()}>
                                            Enregistrer
                                        </Button>
                                    </div>
                                </form>
                            );
                        return (
                            <div
                                key={conversation.id}
                                className={`flex items-start rounded-lg border bg-card/50 hover:bg-muted/60 ${
                                    conversation.id === activeId
                                        ? 'border-primary'
                                        : 'border-border/50'
                                }`}
                            >
                                <button
                                    type="button"
                                    aria-current={conversation.id === activeId ? 'true' : undefined}
                                    onClick={() => onSelect(conversation.id)}
                                    className="min-w-0 flex-1 p-3 text-left"
                                >
                                    <span className="block break-words font-medium">{label}</span>
                                    {conversation.lastExcerpt && (
                                        <span className="line-clamp-2 break-words text-sm text-foreground/80">
                                            {conversation.lastExcerpt}
                                        </span>
                                    )}
                                    <span className="block text-xs text-muted-foreground">
                                        {personaLabel(conversation, personas)} ·{' '}
                                        {new Date(conversation.updatedAt).toLocaleDateString(
                                            'fr-FR',
                                            { day: 'numeric', month: 'short', year: 'numeric' }
                                        )}
                                    </span>
                                </button>
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-11 w-11 shrink-0"
                                            aria-label={`Actions pour ${label}`}
                                        >
                                            <MoreVertical className="h-4 w-4" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                        align="end"
                                        // Leave the focus to the rename field.
                                        onCloseAutoFocus={(e) => e.preventDefault()}
                                    >
                                        <DropdownMenuItem
                                            onSelect={() =>
                                                setRenaming({
                                                    id: conversation.id,
                                                    // Nothing to erase when the name was only a date.
                                                    title:
                                                        label === conversation.title ? label : '',
                                                })
                                            }
                                        >
                                            <Pencil className="h-4 w-4" />
                                            Renommer
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            variant="destructive"
                                            onSelect={() => {
                                                setDeleting(conversation);
                                                setConfirmOpen(true);
                                            }}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                            Supprimer
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                        );
                    })}
                </div>
                <ConfirmDialog
                    open={confirmOpen}
                    onOpenChange={setConfirmOpen}
                    title="Supprimer cette discussion ?"
                    description={
                        deleting
                            ? `« ${conversationLabel(deleting)} » : ses messages, ses résumés et sa mémoire seront effacés. Cette action est irréversible.`
                            : ''
                    }
                    confirmLabel="Supprimer"
                    destructive
                    onConfirm={() => deleting && onDelete(deleting.id)}
                />
            </DialogContent>
        </Dialog>
    );
}
