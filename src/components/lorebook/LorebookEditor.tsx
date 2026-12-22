'use client';

import { useState } from 'react';
import { useChatStore, useLorebookStore, useSettingsStore } from '@/stores';
import { backgroundAICall } from '@/lib/ai/background-ai';
import { useMobileViewport } from '@/hooks/useMobileViewport';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
    Plus,
    Trash2,
    X,
    Search,
    Book,
    ChevronLeft,
    ChevronDown,
    Sparkles,
    Loader2,
    Upload,
    Download,
    Globe,
    AlertTriangle,
} from 'lucide-react';
import { LorebookCategory, type LorebookEntry, type Lorebook } from '@/types/character';
import { useNotificationStore } from '@/components/ui/api-notification';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { findEntryIndex } from '@/lib/lorebook-entry-index';

type LorebookScope = 'world' | 'card';

/** In-app toast (sonner's <Toaster/> is never mounted — use the real notification system). */
function notify(message: string, status: 'success' | 'error' = 'success'): void {
    const { addNotification, updateNotification } = useNotificationStore.getState();
    const id = addNotification(message, 'world');
    updateNotification(id, status, message);
}

function entryDisplayTitle(entry: LorebookEntry): string {
    return entry.title?.trim() || entry.keys[0]?.trim() || 'Sans titre';
}

function revealField(el: HTMLElement): void {
    requestAnimationFrame(() => {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
}

export function LorebookEditor({ onClose }: { onClose: () => void }) {
    useMobileViewport();

    const { activeLorebook, addEntry, updateEntry, updateLorebook } = useLorebookStore();
    const activeConversationId = useChatStore((s) => s.activeConversationId);
    const activeConversation = useChatStore((s) =>
        s.conversations.find((c) => c.id === s.activeConversationId)
    );
    const setWorldEntries = useChatStore((s) => s.setWorldEntries);

    const activePreset = useSettingsStore((s) => s.getActivePreset());
    const updatePreset = useSettingsStore((s) => s.updatePreset);

    const worldEntries = activeConversation?.worldEntries ?? [];
    const cardEntries = activeLorebook?.entries ?? [];

    const [scope, setScope] = useState<LorebookScope>(activeConversationId ? 'world' : 'card');
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [chipInput, setChipInput] = useState('');
    const [pendingDelete, setPendingDelete] = useState<{
        scope: LorebookScope;
        entry: LorebookEntry;
    } | null>(null);
    const [isSummarizing, setIsSummarizing] = useState(false);

    const lorebooksDisabled = activePreset?.useLorebooks === false;

    const currentList = scope === 'world' ? worldEntries : cardEntries;
    const selectedEntry =
        selectedIndex !== null && selectedIndex >= 0 && selectedIndex < currentList.length
            ? currentList[selectedIndex]
            : null;

    const switchScope = (next: LorebookScope) => {
        setScope(next);
        setSelectedIndex(null);
        setChipInput('');
    };

    const persistEntryUpdate = (index: number, patch: Partial<LorebookEntry>) => {
        const current = currentList[index];
        if (!current) return;
        const nextTitle = patch.title !== undefined ? patch.title : current.title;
        let nextKeys = patch.keys !== undefined ? patch.keys : current.keys;
        // Fallback: if keywords are empty and a title exists, use [title].
        if (nextKeys.length === 0 && nextTitle?.trim()) {
            nextKeys = [nextTitle.trim()];
        }
        const updated: LorebookEntry = {
            ...current,
            ...patch,
            keys: nextKeys,
            source: 'manual',
            // eslint-disable-next-line react-hooks/purity -- save handler, not render
            updatedAt: Date.now(),
        };

        if (scope === 'world') {
            if (!activeConversationId) return;
            const nextList = [...worldEntries];
            nextList[index] = updated;
            setWorldEntries(activeConversationId, nextList);
        } else {
            updateEntry(index, updated);
        }
    };

    const handleAddEntry = () => {
        const newEntry: LorebookEntry = {
            title: '',
            keys: [],
            content: '',
            enabled: true,
            priority: 10,
            source: 'manual',
            updatedAt: Date.now(),
        };

        if (scope === 'world' && activeConversationId) {
            const nextList = [...worldEntries, newEntry];
            setWorldEntries(activeConversationId, nextList);
            setSelectedIndex(nextList.length - 1);
            setChipInput('');
            return;
        }

        // Card tab (or fallback when no conversation is active)
        addEntry({ ...newEntry, title: 'Nouvelle entrée', keys: ['nouveau mot-clé'] });
        setSelectedIndex(cardEntries.length);
        setChipInput('');
    };

    const handleConfirmDelete = () => {
        if (!pendingDelete) return;
        const { scope: targetScope, entry: targetEntry } = pendingDelete;

        if (targetScope === 'world') {
            const chatState = useChatStore.getState();
            const convId = chatState.activeConversationId;
            const freshConv = chatState.conversations.find((c) => c.id === convId);
            const freshList = freshConv?.worldEntries ?? [];
            const idx = findEntryIndex(freshList, targetEntry);
            if (!convId || idx === -1) {
                notify('Cette entrée vient de changer. Réessayez.', 'error');
                return;
            }
            const previouslySelected = scope === 'world' ? selectedEntry : null;
            const wasSelected =
                previouslySelected !== null && findEntryIndex(freshList, previouslySelected) === idx;
            const nextList = freshList.filter((_, i) => i !== idx);
            chatState.setWorldEntries(convId, nextList);
            if (scope === 'world' && previouslySelected) {
                if (wasSelected) {
                    setSelectedIndex(null);
                } else {
                    const nextSelected = findEntryIndex(nextList, previouslySelected);
                    setSelectedIndex(nextSelected === -1 ? null : nextSelected);
                }
            }
            return;
        }

        const lorebookState = useLorebookStore.getState();
        const freshList = lorebookState.activeLorebook?.entries ?? [];
        const idx = findEntryIndex(freshList, targetEntry);
        if (idx === -1) {
            notify('Cette entrée vient de changer. Réessayez.', 'error');
            return;
        }
        const previouslySelected = scope === 'card' ? selectedEntry : null;
        const wasSelected =
            previouslySelected !== null && findEntryIndex(freshList, previouslySelected) === idx;
        const nextList = freshList.filter((_, i) => i !== idx);
        lorebookState.deleteEntry(idx);
        if (scope === 'card' && previouslySelected) {
            if (wasSelected) {
                setSelectedIndex(null);
            } else {
                const nextSelected = findEntryIndex(nextList, previouslySelected);
                setSelectedIndex(nextSelected === -1 ? null : nextSelected);
            }
        }
    };

    const handleAddChip = (rawValue: string) => {
        if (selectedIndex === null || !selectedEntry) return;
        const additions = rawValue
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);
        if (additions.length === 0) return;

        const existingLower = new Set(selectedEntry.keys.map((k) => k.toLowerCase()));
        const merged = [...selectedEntry.keys];
        for (const key of additions) {
            if (!existingLower.has(key.toLowerCase())) {
                existingLower.add(key.toLowerCase());
                merged.push(key);
            }
        }
        persistEntryUpdate(selectedIndex, { keys: merged });
        setChipInput('');
    };

    const handleRemoveChip = (chipIndex: number) => {
        if (selectedIndex === null || !selectedEntry) return;
        const nextKeys = selectedEntry.keys.filter((_, i) => i !== chipIndex);
        persistEntryUpdate(selectedIndex, { keys: nextKeys });
    };

    const handleTitleChange = (nextTitle: string) => {
        if (selectedIndex === null || !selectedEntry) return;
        const trimmed = nextTitle.trim();
        const prevTitleTrimmed = selectedEntry.title?.trim() ?? '';
        let nextKeys = selectedEntry.keys;
        // Pre-fill keywords from title when keywords are still empty or mirroring the previous title.
        if (
            trimmed &&
            (selectedEntry.keys.length === 0 ||
                (selectedEntry.keys.length === 1 &&
                    prevTitleTrimmed &&
                    selectedEntry.keys[0].toLowerCase() === prevTitleTrimmed.toLowerCase()))
        ) {
            nextKeys = [trimmed];
        }
        persistEntryUpdate(selectedIndex, { title: nextTitle, keys: nextKeys });
    };

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const json = JSON.parse(event.target?.result as string);
                if (!json || typeof json !== 'object' || !Array.isArray(json.entries)) {
                    throw new Error('Invalid lorebook format');
                }
                const newLorebook: Lorebook = {
                    ...activeLorebook,
                    ...json,
                    entries: json.entries,
                };
                updateLorebook(newLorebook);
                notify('Lorebook importé et sauvegardé');
            } catch (error) {
                console.error('Import failed:', error);
                notify('Échec de l’import du lorebook : JSON invalide', 'error');
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    };

    const handleExport = () => {
        if (!activeLorebook) return;
        const jsonString = JSON.stringify(activeLorebook, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lorebook-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        notify('Lorebook exporté');
    };

    const handleSummarize = async () => {
        if (selectedIndex === null || !selectedEntry || isSummarizing) return;
        if (!selectedEntry.content.trim()) return;

        setIsSummarizing(true);
        try {
            const result = await backgroundAICall({
                systemPrompt:
                    'You are a lorebook entry summarizer. Condense the following text while keeping ALL essential information: character traits, relationships, abilities, appearance, and key facts. Be concise but complete. Output ONLY the condensed text, nothing else.',
                userPrompt: `Summarize this lorebook entry:\n\n${selectedEntry.content}`,
                temperature: 0.3,
                maxTokens: 2000,
                disableReasoning: true,
                thinkTagStrategy: 'strict-remove-blocks',
            });

            const cleanSummary = result?.content.trim() ?? '';
            if (cleanSummary && cleanSummary.length < selectedEntry.content.length) {
                persistEntryUpdate(selectedIndex, { content: cleanSummary });
            }
        } catch (error) {
            console.error('Summarization error:', error);
        } finally {
            setIsSummarizing(false);
        }
    };

    const queryLower = searchQuery.trim().toLowerCase();
    const filteredEntries = currentList
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => {
            if (!queryLower) return true;
            return (
                (entry.title ?? '').toLowerCase().includes(queryLower) ||
                entry.keys.some((k) => k.toLowerCase().includes(queryLower)) ||
                entry.content.toLowerCase().includes(queryLower)
            );
        });

    const showingDetailOnMobile = selectedEntry !== null;

    return (
        <div className="flex flex-col h-full bg-background border sm:rounded-lg shadow-xl overflow-hidden text-foreground">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30 shrink-0 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    {showingDetailOnMobile && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className="sm:hidden h-9 w-9 shrink-0 -ml-2"
                            onClick={() => setSelectedIndex(null)}
                            aria-label="Retour à la liste"
                        >
                            <ChevronLeft className="w-5 h-5" />
                        </Button>
                    )}
                    <Book className="w-4 h-4 text-primary shrink-0 hidden sm:block" />
                    <h2 className="font-semibold text-base sm:text-lg truncate">Lorebook</h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    {scope === 'card' && (
                        <>
                            <input
                                type="file"
                                id="lorebook-import-input"
                                accept=".json"
                                className="hidden"
                                onChange={handleImport}
                            />
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-9 px-2 text-xs gap-1.5"
                                onClick={() =>
                                    document.getElementById('lorebook-import-input')?.click()
                                }
                                title="Importer un lorebook JSON"
                            >
                                <Upload className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Importer</span>
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-9 px-2 text-xs gap-1.5"
                                onClick={handleExport}
                                title="Exporter le lorebook en JSON"
                            >
                                <Download className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Exporter</span>
                            </Button>
                        </>
                    )}
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        onClick={onClose}
                        aria-label="Fermer"
                    >
                        <X className="w-4 h-4" />
                    </Button>
                </div>
            </div>

            {/* Banner when useLorebooks is disabled on the active preset */}
            {lorebooksDisabled && activePreset && (
                <div className="px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/30 flex items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-2 text-xs sm:text-sm text-amber-200 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Les lorebooks sont désactivés dans ton preset.</span>
                    </div>
                    <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 px-3 text-xs shrink-0"
                        onClick={() => {
                            updatePreset(activePreset.id, { useLorebooks: true });
                            notify('Lorebooks activés dans le preset');
                        }}
                    >
                        Activer
                    </Button>
                </div>
            )}

            {/* Main body: single-pane under 640px, split-pane on sm+ */}
            <div className="flex flex-1 min-h-0 overflow-hidden">
                {/* Sidebar / List view */}
                <div
                    className={cn(
                        'flex flex-col border-r bg-muted/10 min-h-0 w-full sm:w-72 md:w-80 shrink-0',
                        showingDetailOnMobile && 'hidden sm:flex'
                    )}
                >
                    {/* Two tabs: Ce RP (auto) & Carte */}
                    <div className="flex border-b border-border/50 shrink-0">
                        <button
                            type="button"
                            onClick={() => switchScope('world')}
                            disabled={!activeConversationId}
                            className={cn(
                                'flex-1 py-2.5 px-2 text-xs font-medium border-b-2 transition-colors flex items-center justify-center gap-1.5',
                                scope === 'world'
                                    ? 'border-primary text-primary bg-primary/5'
                                    : 'border-transparent text-muted-foreground hover:bg-muted/40',
                                !activeConversationId && 'opacity-40 cursor-not-allowed'
                            )}
                        >
                            <Globe className="w-3.5 h-3.5" />
                            <span>Ce RP (auto)</span>
                            <span className="text-[10px] opacity-75">({worldEntries.length})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => switchScope('card')}
                            className={cn(
                                'flex-1 py-2.5 px-2 text-xs font-medium border-b-2 transition-colors flex items-center justify-center gap-1.5',
                                scope === 'card'
                                    ? 'border-primary text-primary bg-primary/5'
                                    : 'border-transparent text-muted-foreground hover:bg-muted/40'
                            )}
                        >
                            <Book className="w-3.5 h-3.5" />
                            <span>Carte</span>
                            <span className="text-[10px] opacity-75">({cardEntries.length})</span>
                        </button>
                    </div>

                    {/* Search + New entry */}
                    <div className="p-3 border-b space-y-2 shrink-0">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Rechercher…"
                                className="pl-9 h-10 text-base sm:text-xs bg-background/60"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                        </div>
                        <Button
                            onClick={handleAddEntry}
                            size="sm"
                            className="w-full h-10 sm:h-9 text-sm sm:text-xs gap-2 font-semibold"
                        >
                            <Plus className="w-4 h-4" /> Nouvelle entrée
                        </Button>
                    </div>

                    {/* Entries list */}
                    <div className="flex-1 overflow-y-auto min-h-0 p-2 space-y-1.5">
                        {filteredEntries.map(({ entry, index }) => (
                            <div
                                key={index}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    setSelectedIndex(index);
                                    setChipInput('');
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setSelectedIndex(index);
                                        setChipInput('');
                                    }
                                }}
                                className={cn(
                                    'w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-center justify-between gap-2 min-h-[44px] cursor-pointer',
                                    selectedIndex === index
                                        ? 'bg-primary text-primary-foreground shadow-sm'
                                        : 'hover:bg-muted/80 text-foreground'
                                )}
                            >
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                        <span className="truncate font-medium text-sm">
                                            {entryDisplayTitle(entry)}
                                        </span>
                                        {entry.source === 'auto' && (
                                            <span
                                                className={cn(
                                                    'text-[10px] px-1.5 py-0.5 rounded-full shrink-0 font-medium',
                                                    selectedIndex === index
                                                        ? 'bg-primary-foreground/20 text-primary-foreground'
                                                        : 'bg-sky-500/15 text-sky-400'
                                                )}
                                            >
                                                auto
                                            </span>
                                        )}
                                        {entry.source === 'manual' && (
                                            <span
                                                className={cn(
                                                    'text-[10px] px-1.5 py-0.5 rounded-full shrink-0 font-medium',
                                                    selectedIndex === index
                                                        ? 'bg-primary-foreground/20 text-primary-foreground'
                                                        : 'bg-emerald-500/15 text-emerald-400'
                                                )}
                                            >
                                                modifié
                                            </span>
                                        )}
                                        {!entry.enabled && (
                                            <span className="w-2 h-2 rounded-full bg-destructive shrink-0" />
                                        )}
                                    </div>
                                    {entry.keys.length > 0 && (
                                        <p
                                            className={cn(
                                                'text-[11px] truncate mt-0.5',
                                                selectedIndex === index
                                                    ? 'text-primary-foreground/80'
                                                    : 'text-muted-foreground'
                                            )}
                                        >
                                            {entry.keys.join(', ')}
                                        </p>
                                    )}
                                </div>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 shrink-0 opacity-70 hover:opacity-100 hover:bg-destructive/15 hover:text-destructive"
                                    aria-label="Supprimer l'entrée"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setPendingDelete({ scope, entry });
                                    }}
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                            </div>
                        ))}
                        {filteredEntries.length === 0 && (
                            <div className="text-center py-10 px-4 text-xs text-muted-foreground space-y-1">
                                <p>
                                    {scope === 'world'
                                        ? 'Aucune entrée dans ce RP pour le moment.'
                                        : 'Aucune entrée sur la carte.'}
                                </p>
                                {scope === 'world' && (
                                    <p className="text-[11px] opacity-80">
                                        Les lieux, objets et factions se remplissent automatiquement
                                        au fil de la partie.
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Simple entry editor */}
                <div
                    className={cn(
                        'flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden',
                        !showingDetailOnMobile && 'hidden sm:flex'
                    )}
                >
                    {selectedEntry && selectedIndex !== null ? (
                        <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-20 space-y-4">
                            {/* Top action row */}
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="sm"
                                        variant={selectedEntry.enabled ? 'default' : 'secondary'}
                                        className="h-9 px-3 text-xs"
                                        onClick={() =>
                                            persistEntryUpdate(selectedIndex, {
                                                enabled: !selectedEntry.enabled,
                                            })
                                        }
                                    >
                                        {selectedEntry.enabled ? 'Activée' : 'Désactivée'}
                                    </Button>
                                    {selectedEntry.source === 'auto' && (
                                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400">
                                            auto
                                        </span>
                                    )}
                                    {selectedEntry.source === 'manual' && (
                                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                                            modifié
                                        </span>
                                    )}
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-9 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
                                    onClick={() =>
                                        setPendingDelete({ scope, entry: selectedEntry })
                                    }
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Supprimer
                                </Button>
                            </div>

                            {/* 1. Titre */}
                            <div className="space-y-1.5">
                                <label
                                    htmlFor="lorebook-entry-title"
                                    className="text-xs font-medium text-muted-foreground"
                                >
                                    Titre
                                </label>
                                <Input
                                    id="lorebook-entry-title"
                                    value={selectedEntry.title ?? selectedEntry.keys[0] ?? ''}
                                    onChange={(e) => handleTitleChange(e.target.value)}
                                    onFocus={(e) => revealField(e.currentTarget)}
                                    placeholder="Ex. : Auberge du Corbeau"
                                    className="h-11 sm:h-10 text-base sm:text-sm"
                                />
                            </div>

                            {/* 2. Texte */}
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <label
                                        htmlFor="lorebook-entry-content"
                                        className="text-xs font-medium text-muted-foreground"
                                    >
                                        Texte
                                    </label>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 px-2 text-xs gap-1.5 text-primary"
                                        disabled={isSummarizing || !selectedEntry.content.trim()}
                                        onClick={handleSummarize}
                                    >
                                        {isSummarizing ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                            <Sparkles className="w-3.5 h-3.5" />
                                        )}
                                        Condenser
                                    </Button>
                                </div>
                                <Textarea
                                    id="lorebook-entry-content"
                                    value={selectedEntry.content}
                                    onChange={(e) =>
                                        persistEntryUpdate(selectedIndex, {
                                            content: e.target.value,
                                        })
                                    }
                                    onFocus={(e) => revealField(e.currentTarget)}
                                    placeholder="Décrivez ce lieu, cet objet ou cette faction en quelques phrases…"
                                    className="min-h-[150px] text-base sm:text-sm leading-relaxed"
                                />
                            </div>

                            {/* 3. Mots-clés en puces */}
                            <div className="space-y-2">
                                <label
                                    htmlFor="lorebook-chip-input"
                                    className="text-xs font-medium text-muted-foreground"
                                >
                                    Mots-clés
                                </label>
                                <div className="flex flex-wrap gap-1.5">
                                    {selectedEntry.keys.map((key, chipIdx) => (
                                        <span
                                            key={`${key}-${chipIdx}`}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs bg-primary/15 text-primary font-medium"
                                        >
                                            <span>{key}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveChip(chipIdx)}
                                                className="hover:text-destructive p-0.5"
                                                aria-label={`Retirer ${key}`}
                                            >
                                                <X className="w-3 h-3" />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                                <div className="flex gap-2">
                                    <Input
                                        id="lorebook-chip-input"
                                        value={chipInput}
                                        onChange={(e) => setChipInput(e.target.value)}
                                        onFocus={(e) => revealField(e.currentTarget)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ',') {
                                                e.preventDefault();
                                                handleAddChip(chipInput);
                                            }
                                        }}
                                        placeholder="Ajouter un mot-clé (Entrée)…"
                                        className="h-10 text-base sm:text-sm flex-1"
                                    />
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        className="h-10 px-3 shrink-0"
                                        onClick={() => handleAddChip(chipInput)}
                                    >
                                        <Plus className="w-4 h-4" />
                                    </Button>
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                    Si vide, le titre sert automatiquement de mot-clé.
                                </p>
                            </div>

                            {/* 4. Avancé (replié par défaut) */}
                            <details className="border rounded-lg bg-muted/15">
                                <summary className="px-3 py-2.5 text-xs font-medium text-muted-foreground cursor-pointer flex items-center justify-between select-none">
                                    <span>Avancé</span>
                                    <ChevronDown className="w-4 h-4" />
                                </summary>
                                <div className="px-3 pb-3 pt-1 space-y-3 border-t border-border/40">
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label className="text-[11px] text-muted-foreground">
                                                Priorité
                                            </label>
                                            <Input
                                                type="number"
                                                value={selectedEntry.priority ?? 10}
                                                onChange={(e) =>
                                                    persistEntryUpdate(selectedIndex, {
                                                        priority: parseInt(e.target.value, 10) || 0,
                                                    })
                                                }
                                                onFocus={(e) => revealField(e.currentTarget)}
                                                className="h-9 text-base sm:text-xs"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[11px] text-muted-foreground">
                                                Ordre d&apos;insertion
                                            </label>
                                            <Input
                                                type="number"
                                                value={selectedEntry.insertion_order ?? 100}
                                                onChange={(e) =>
                                                    persistEntryUpdate(selectedIndex, {
                                                        insertion_order:
                                                            parseInt(e.target.value, 10) || 0,
                                                    })
                                                }
                                                onFocus={(e) => revealField(e.currentTarget)}
                                                className="h-9 text-base sm:text-xs"
                                            />
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label className="text-[11px] text-muted-foreground">
                                                Position
                                            </label>
                                            <select
                                                value={selectedEntry.position ?? 'after_char'}
                                                onChange={(e) =>
                                                    persistEntryUpdate(selectedIndex, {
                                                        position: e.target.value as
                                                            | 'before_char'
                                                            | 'after_char',
                                                    })
                                                }
                                                className="w-full h-9 rounded-md border bg-background px-2 text-base sm:text-xs"
                                            >
                                                <option value="before_char">
                                                    Avant le personnage
                                                </option>
                                                <option value="after_char">
                                                    Après le personnage
                                                </option>
                                            </select>
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[11px] text-muted-foreground">
                                                Catégorie
                                            </label>
                                            <select
                                                value={selectedEntry.category ?? ''}
                                                onChange={(e) =>
                                                    persistEntryUpdate(selectedIndex, {
                                                        category:
                                                            (e.target.value as LorebookCategory) ||
                                                            undefined,
                                                    })
                                                }
                                                className="w-full h-9 rounded-md border bg-background px-2 text-base sm:text-xs"
                                            >
                                                <option value="">Aucune</option>
                                                <option value={LorebookCategory.LOCATION}>
                                                    Lieu
                                                </option>
                                                <option value={LorebookCategory.NOTION}>
                                                    Faction / Objet / Notion
                                                </option>
                                                <option value={LorebookCategory.CHARACTER}>
                                                    Personnage
                                                </option>
                                            </select>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between pt-1">
                                        <span className="text-xs text-muted-foreground">
                                            Sensible à la casse
                                        </span>
                                        <Button
                                            size="sm"
                                            variant={
                                                selectedEntry.case_sensitive
                                                    ? 'default'
                                                    : 'secondary'
                                            }
                                            className="h-8 px-3 text-xs"
                                            onClick={() =>
                                                persistEntryUpdate(selectedIndex, {
                                                    case_sensitive: !selectedEntry.case_sensitive,
                                                })
                                            }
                                        >
                                            {selectedEntry.case_sensitive ? 'Oui' : 'Non'}
                                        </Button>
                                    </div>
                                </div>
                            </details>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground gap-3">
                            <Book className="w-10 h-10 opacity-20" />
                            <p className="text-sm">
                                Sélectionnez une entrée ou créez-en une nouvelle.
                            </p>
                            <Button onClick={handleAddEntry} size="sm" className="gap-2">
                                <Plus className="w-4 h-4" /> Nouvelle entrée
                            </Button>
                        </div>
                    )}
                </div>
            </div>

            <ConfirmDialog
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open) setPendingDelete(null);
                }}
                title={
                    pendingDelete
                        ? `Supprimer « ${entryDisplayTitle(pendingDelete.entry)} » ?`
                        : 'Supprimer cette entrée ?'
                }
                description="Cette entrée sera retirée définitivement."
                confirmLabel="Supprimer"
                destructive
                onConfirm={handleConfirmDelete}
            />
        </div>
    );
}
