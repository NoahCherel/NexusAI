'use client';

import { useState } from 'react';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Book, Brain, Clapperboard, Eye, GitBranch, Heart as HeartIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PersonaSelector, ModelSelector } from '@/components/chat';
import { AiSheet } from '@/components/chat/AiSheet';
import { useAllModels } from '@/hooks/useAllModels';
import { REASONING_LABELS, useReasoningEffort } from '@/hooks/useReasoningEffort';
import { modelLabel } from '@/lib/model-list';
import { useSettingsStore } from '@/stores/settings-store';
import { NanoGPTUsageBadge } from '@/components/layout/NanoGPTUsage';
import { OpenRouterBudgetBadge } from '@/components/layout/OpenRouterBudget';

interface ChatToolbarProps {
    onOpenScene: () => void;
    onOpenLorebook: () => void;
    /** Relations panel — the page decides dialog (desktop) vs sheet (mobile). */
    onOpenRelations: () => void;
    onOpenTree: () => void;
    onOpenMemory: () => void;
    onOpenCanon: () => void;
    onContextPreview: () => void;
}

/** Phone shortcut: names the active model and effort, and opens the panel to change them. */
function AiButton({ onClick }: { onClick: () => void }) {
    const provider = useSettingsStore((s) => s.activeProvider);
    const modelId = useSettingsStore((s) => s.activeModel);
    const label = modelLabel({ provider, modelId }, useAllModels());
    const { value, resolved, loaded } = useReasoningEffort({ lookupAuto: false });
    // Once the model is known, show the level really sent (it can be adjusted or ignored).
    const effort = loaded ? resolved : value;
    return (
        <Button
            variant="ghost"
            className="min-w-0 gap-1 px-2 text-xs"
            aria-label={`Modèle et effort : ${label}${
                effort && effort !== 'auto' ? `, ${REASONING_LABELS[effort]}` : ''
            }`}
            onClick={onClick}
        >
            <span className="truncate">{label}</span>
            {effort && effort !== 'auto' && (
                <span className="shrink-0 text-primary">· {REASONING_LABELS[effort]}</span>
            )}
        </Button>
    );
}

/** Row of quick-access tools above the chat input (hidden in immersive mode). */
export function ChatToolbar({
    onOpenScene,
    onOpenLorebook,
    onOpenRelations,
    onOpenTree,
    onOpenMemory,
    onOpenCanon,
    onContextPreview,
}: ChatToolbarProps) {
    const [aiOpen, setAiOpen] = useState(false);
    const [modelsOpen, setModelsOpen] = useState(false);
    return (
        <>
            <div className="sm:hidden flex items-center gap-1 min-w-0">
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] items-center gap-1 min-w-0 flex-1">
                    <PersonaSelector />
                    <AiButton onClick={() => setAiOpen(true)} />
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" className="px-2">
                                Outils
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            {[
                                ['Mémoire', onOpenMemory],
                                ['Lorebook', onOpenLorebook],
                                ['Relations', onOpenRelations],
                                ['Contrôles de scène', onOpenScene],
                                ['Scène et univers', onOpenCanon],
                                ['Branches', onOpenTree],
                                ['Aperçu du contexte', onContextPreview],
                            ].map(([label, action]) => (
                                <DropdownMenuItem
                                    key={label as string}
                                    onClick={action as () => void}
                                >
                                    {label as string}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
                <NanoGPTUsageBadge />
                <OpenRouterBudgetBadge />
            </div>
            <AiSheet
                open={aiOpen}
                onOpenChange={setAiOpen}
                onOpenAllModels={() => {
                    setAiOpen(false);
                    setModelsOpen(true);
                }}
            />
            <ModelSelector open={modelsOpen} onOpenChange={setModelsOpen} trigger={false} />
            <div className="hidden sm:flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar pb-1">
                <PersonaSelector />
                <ModelSelector />
                <NanoGPTUsageBadge />
                <OpenRouterBudgetBadge />

                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onOpenLorebook}
                    title="Lorebook"
                >
                    <Book className="h-4 w-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onOpenRelations}
                    title="Relations"
                >
                    <HeartIcon className="h-4 w-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onOpenTree}
                    title="Arbre des branches"
                >
                    <GitBranch className="h-4 w-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onOpenMemory}
                    title="Mémoire long terme"
                >
                    <Brain className="h-4 w-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onOpenCanon}
                    title="Canon Codex (Arc + Casting + Directeur)"
                >
                    <Clapperboard className="h-4 w-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 p-0 text-muted-foreground hover:text-foreground shrink-0"
                    onClick={onContextPreview}
                    title="Aperçu du contexte"
                >
                    <Eye className="h-4 w-4" />
                </Button>
            </div>
        </>
    );
}
