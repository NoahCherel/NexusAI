'use client';

import { motion, AnimatePresence, Variants } from 'framer-motion';
import {
    ChevronDown,
    RefreshCw,
    Edit2,
    Trash2,
    ChevronLeft,
    ChevronRight,
    Eye,
    EyeOff,
    AlertTriangle,
    ArrowRight,
    BookPlus,
} from 'lucide-react';
import { useState, useRef, useEffect, useLayoutEffect, useCallback, memo, useMemo } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ActionTooltip } from '@/components/ui/action-tooltip';
import { ChatFormatter } from '@/components/chat/ChatFormatter';
import { BatchWaitLine } from '@/components/chat/BatchWaitLine';
import { ThinkingIndicator } from '@/components/chat/ThinkingIndicator';
import { describeApiError } from '@/lib/api-error';
import type { Message } from '@/types/chat';
import { normalizeCoT } from '@/lib/ai/cot-middleware';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

// Animation variants for premium feel
const bubbleVariants: Variants = {
    hidden: {
        opacity: 0,
    },
    visible: {
        opacity: 1,
        transition: {
            duration: 0.3,
            ease: 'easeOut',
        },
    },
    exit: {
        opacity: 0,
        transition: { duration: 0.2 },
    },
};

const contentVariants = {
    rest: {
        y: 0,
    },
    hover: {
        y: 0,
    },
};

const buttonVariants = {
    rest: { scale: 1 },
    hover: { scale: 1.05 },
    tap: { scale: 0.9 },
};

interface UsageInfo {
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
    cost?: number;
    estimated?: boolean;
    requestedFlex?: boolean;
    serviceTier?: string | null;
}

function formatTokens(n: number): string {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

interface ChatBubbleProps {
    primaryAction?: boolean;
    id: string;
    role: 'user' | 'assistant';
    content: string;
    thought?: string;
    /** Generation failure for this message — rendered as a banner, never part of content. */
    error?: string;
    /** This bubble is the reply being generated right now. */
    generating?: boolean;
    /** Token accounting for this generation (assistant messages, when enabled). */
    usage?: UsageInfo;
    showUsageBadge?: boolean;
    /** OpenRouter Batch mode: the deferred generation this message is waiting for. */
    batch?: Message['batch'];
    avatar?: string;
    name?: string;
    /** Scene Mode: narration by the AI director — rendered italic and slightly muted. */
    narrator?: boolean;
    showThoughts?: boolean;
    /**
     * false while a generation streams: framer-motion's `layout` FLIP measurement across
     * ~200 bubbles per chunk is the dominant streaming jank — animations resume after.
     */
    animateLayout?: boolean;
    onEdit?: (id: string, newContent: string) => void;
    onRegenerate?: (id: string) => void;
    onContinue?: (id: string) => void;
    onBranch?: (id: string) => void;
    onDelete?: (id: string) => void;
    /** Extract world lorebook entries from this single message into conversation.worldEntries. */
    onAddToLorebook?: (id: string) => void;
    /** Retry a failed generation (replaces this errored message). */
    onRetry?: (id: string) => void;

    // Branching props
    currentBranchIndex?: number; // 1-based index
    totalBranches?: number;
    onNavigateBranch?: (id: string, direction: 'prev' | 'next') => void;
}

export const ChatBubble = memo(function ChatBubble({
    id,
    primaryAction = false,
    role,
    content,
    thought,
    error,
    generating = false,
    usage,
    showUsageBadge = true,
    batch,
    avatar,
    name,
    narrator = false,
    showThoughts = true,
    animateLayout = true,
    onEdit,
    onRegenerate,
    onContinue,
    onDelete,
    onAddToLorebook,
    onRetry,
    currentBranchIndex = 0,
    totalBranches = 0,
    onNavigateBranch,
}: ChatBubbleProps) {
    const [isThoughtOpen, setIsThoughtOpen] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editContent, setEditContent] = useState(content);
    const [showPreview, setShowPreview] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
    const editFocusPendingRef = useRef(false);
    const isUser = role === 'user';
    const normalized = useMemo(
        () => (isUser ? { content, thought: null } : normalizeCoT(content)),
        [content, isUser]
    );
    const displayContent = normalized.content;
    const batchPending = batch?.status === 'pending';
    const errorCopy = error ? describeApiError(error) : null;
    const servedTier =
        usage?.serviceTier === 'default'
            ? 'standard'
            : usage?.serviceTier === 'priority'
              ? 'prioritaire'
              : usage?.serviceTier;
    const displayThought = [thought, normalized.thought].filter(Boolean).join('\n\n');
    const previewContent = isUser ? editContent : normalizeCoT(editContent).content;

    const handleStartEdit = () => {
        editFocusPendingRef.current = true;
        setEditContent(content);
        setIsEditing(true);
    };

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    /** Field + buttons, without the preview: what must stay visible while typing. */
    const editorCoreRef = useRef<HTMLDivElement>(null);

    const resizeEditor = useCallback(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const viewport = textarea.closest<HTMLElement>('.chat-message-scroll');
        // Leave room for the buttons: with the keyboard open the visible area is short, and
        // « Enregistrer » must never end up below it.
        const buttonsHeight =
            (editorCoreRef.current?.offsetHeight ?? textarea.offsetHeight) - textarea.offsetHeight;
        const maxHeight = Math.max(
            96,
            Math.min(320, (viewport?.clientHeight ?? innerHeight) - buttonsHeight - 40)
        );
        const { selectionStart, selectionEnd } = textarea;
        const previousScrollTop = textarea.scrollTop;
        textarea.style.height = 'auto';
        textarea.style.maxHeight = `${maxHeight}px`;
        textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
        textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
        textarea.setSelectionRange(selectionStart, selectionEnd);
        textarea.scrollTop =
            selectionStart === textarea.value.length ? textarea.scrollHeight : previousScrollTop;
    }, []);

    const revealEditor = useCallback(() => {
        const core = editorCoreRef.current;
        const viewport = core?.closest<HTMLElement>('.chat-message-scroll');
        if (!core || !viewport) return;
        const field = core.getBoundingClientRect();
        const visible = viewport.getBoundingClientRect();
        if (field.bottom > visible.bottom - 16)
            viewport.scrollTop += field.bottom - visible.bottom + 16;
        else if (field.top < visible.top + 8) viewport.scrollTop += field.top - visible.top - 8;
    }, []);

    useLayoutEffect(() => {
        if (!isEditing) return;
        resizeEditor();
        const textarea = textareaRef.current;
        if (textarea && editFocusPendingRef.current) {
            textarea.focus({ preventScroll: true });
            textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            textarea.scrollTop = textarea.scrollHeight;
            editFocusPendingRef.current = false;
        }
        revealEditor();
    }, [isEditing, editContent, resizeEditor, revealEditor]);

    useEffect(() => {
        if (!isEditing) return;
        let frame = 0;
        const onViewportChange = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                resizeEditor();
                revealEditor();
            });
        };
        window.visualViewport?.addEventListener('resize', onViewportChange);
        window.addEventListener('resize', onViewportChange);
        return () => {
            cancelAnimationFrame(frame);
            window.visualViewport?.removeEventListener('resize', onViewportChange);
            window.removeEventListener('resize', onViewportChange);
        };
    }, [isEditing, resizeEditor, revealEditor]);

    const handleSaveEdit = () => {
        onEdit?.(id, editContent);
        setIsEditing(false);
    };

    return (
        <motion.div
            variants={bubbleVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            layout={isEditing || !animateLayout ? false : 'position'}
            className="flex gap-3 group items-start py-4 border-b border-white/[0.03] last:border-0"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
        >
            {/* Avatar */}
            <Avatar className="w-8 h-8 shrink-0 mt-0.5">
                <AvatarImage src={avatar} alt={name} />
                <AvatarFallback
                    className={isUser ? 'bg-primary text-primary-foreground' : 'bg-secondary'}
                >
                    {name?.[0]?.toUpperCase() || (isUser ? 'U' : 'AI')}
                </AvatarFallback>
            </Avatar>

            <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                {/* Name */}
                <div className="flex items-center gap-2 px-1">
                    {name && <span className="text-sm font-bold text-foreground/90">{name}</span>}
                    {/* Thought Button */}
                    {displayThought && showThoughts && (
                        <button
                            aria-label="Afficher ou masquer la réflexion"
                            aria-expanded={isThoughtOpen}
                            className="pointer-coarse:min-h-9 pointer-coarse:px-2 inline-flex items-center gap-0.5"
                            onClick={() => setIsThoughtOpen(!isThoughtOpen)}
                        >
                            <ChevronDown
                                className={`w-3 h-3 transition-transform duration-200 ${
                                    isThoughtOpen ? 'rotate-180' : ''
                                }`}
                            />
                            Réflexion
                        </button>
                    )}
                </div>

                <AnimatePresence>
                    {isThoughtOpen && displayThought && showThoughts && (
                        <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden w-full"
                        >
                            <div className="text-sm bg-muted/30 border-l-2 border-primary/30 pl-3 py-1 italic text-muted-foreground mb-2">
                                {displayThought}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* Main Content */}
                {isEditing ? (
                    <div
                        data-message-editor
                        className="w-full sm:w-[500px] max-w-full bg-[#242525] border border-white/10 rounded-xl p-3 shadow-2xl"
                    >
                        <div ref={editorCoreRef}>
                            <textarea
                                ref={textareaRef}
                                className="w-full bg-transparent resize-none outline-none text-base text-foreground placeholder:text-muted-foreground min-h-[80px] overflow-y-auto"
                                value={editContent}
                                onChange={(e) => setEditContent(e.target.value)}
                                placeholder="Écrivez votre message…"
                            />

                            <div className="flex justify-end gap-2 mt-2 pt-2 border-t border-border/50">
                                <button
                                    onClick={() => setShowPreview(!showPreview)}
                                    className="mr-auto text-xs flex items-center gap-1.5 px-2 py-1.5 hover:bg-muted rounded-md transition-colors font-medium text-muted-foreground hover:text-foreground"
                                    title="Afficher ou masquer l’aperçu"
                                >
                                    {showPreview ? (
                                        <EyeOff className="w-3.5 h-3.5" />
                                    ) : (
                                        <Eye className="w-3.5 h-3.5" />
                                    )}
                                    {showPreview ? 'Masquer l’aperçu' : 'Aperçu'}
                                </button>

                                <button
                                    onClick={() => setIsEditing(false)}
                                    className="text-xs px-3 py-1.5 hover:bg-muted rounded-md transition-colors font-medium text-muted-foreground hover:text-foreground"
                                >
                                    Annuler
                                </button>
                                <button
                                    onClick={handleSaveEdit}
                                    className="text-xs bg-primary text-primary-foreground px-4 py-1.5 rounded-md hover:bg-primary/90 transition-colors font-medium shadow-sm"
                                >
                                    Enregistrer
                                </button>
                            </div>
                        </div>

                        {/* Live Preview */}
                        {showPreview && (
                            <div className="mt-3 pt-3 border-t border-border/40">
                                <span className="text-[10px] text-muted-foreground uppercase font-bold block mb-2 tracking-wider">
                                    Aperçu
                                </span>
                                <div className="text-sm text-foreground/90 bg-white/5 p-3 rounded-lg border border-white/5">
                                    <ChatFormatter
                                        content={previewContent || '...'}
                                        isUser={isUser}
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    <motion.div
                        variants={contentVariants}
                        initial="rest"
                        whileHover="hover"
                        className={`text-sm sm:text-base leading-relaxed whitespace-pre-wrap break-words min-h-[1.5em] ${
                            isUser ? 'text-foreground' : 'text-foreground/90 font-medium'
                        } ${narrator ? 'italic text-muted-foreground text-center' : ''}`}
                    >
                        {!displayContent && !isUser && !error ? (
                            batchPending ? null : generating ? (
                                <ThinkingIndicator hasThought={!!displayThought} />
                            ) : (
                                <span className="text-sm text-muted-foreground">Réponse vide</span>
                            )
                        ) : (
                            <ChatFormatter content={displayContent} isUser={isUser} />
                        )}
                        {/* OpenRouter Batch: the reply lands whole after a few minutes. For a
                            continue-in-place the existing text stays above this line. */}
                        {batchPending && !isUser && (
                            <BatchWaitLine
                                label="Réponse en file d'attente OpenRouter (batch)"
                                step={batch?.step}
                                submittedAt={batch!.submittedAt}
                                className={displayContent ? 'mt-2' : 'py-1'}
                            />
                        )}
                    </motion.div>
                )}

                {/* Token/cost accounting for this generation ("≈" = local estimate). */}
                {usage &&
                    !isUser &&
                    !isEditing &&
                    (showUsageBadge || usage.requestedFlex || usage.serviceTier === 'flex') && (
                        <div className="flex items-center gap-3 px-1 text-[11px] text-muted-foreground font-mono">
                            {showUsageBadge && (
                                <span>
                                    {usage.estimated ? '≈ ' : ''}
                                    {formatTokens(usage.promptTokens)} →{' '}
                                    {formatTokens(usage.completionTokens)} tok
                                </span>
                            )}
                            {showUsageBadge && !!usage.cachedTokens && usage.promptTokens > 0 && (
                                <span>
                                    cache{' '}
                                    {Math.round((usage.cachedTokens / usage.promptTokens) * 100)}%
                                </span>
                            )}
                            {showUsageBadge && typeof usage.cost === 'number' && usage.cost > 0 && (
                                <span>${usage.cost.toFixed(4)}</span>
                            )}
                            {(usage.requestedFlex || usage.serviceTier === 'flex') && (
                                <span
                                    className={
                                        usage.serviceTier === 'flex'
                                            ? 'text-green-500'
                                            : 'text-yellow-500'
                                    }
                                    title={
                                        usage.serviceTier === 'flex'
                                            ? 'OpenRouter confirme le palier Flex pour cette réponse.'
                                            : usage.serviceTier
                                              ? `Flex demandé, mais OpenRouter indique le palier ${servedTier}.`
                                              : 'Flex demandé ; OpenRouter n’a pas indiqué le palier appliqué.'
                                    }
                                >
                                    {usage.serviceTier === 'flex'
                                        ? 'Flex confirmé'
                                        : usage.serviceTier
                                          ? `Flex demandé · ${servedTier}`
                                          : 'Flex demandé · non confirmé'}
                                </span>
                            )}
                        </div>
                    )}

                {/* Generation error banner — the error lives outside `content` so it is never
                    sent back to the model; Retry replaces this failed message. */}
                {errorCopy && !isEditing && (
                    <div className="mt-1 space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
                        <div className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-destructive" />
                            <div className="min-w-0 flex-1">
                                <p className="font-semibold text-destructive">{errorCopy.title}</p>
                                <p className="text-foreground/90">{errorCopy.hint}</p>
                            </div>
                        </div>
                        <details className="text-xs text-muted-foreground">
                            <summary className="flex cursor-pointer items-center">
                                Détail technique
                            </summary>
                            <p className="break-words font-mono">{errorCopy.detail}</p>
                        </details>
                        {onRetry && (
                            <Button
                                variant="outline"
                                size="sm"
                                className="gap-2"
                                onClick={() => onRetry(id)}
                            >
                                <RefreshCw className="h-4 w-4" />
                                Réessayer
                            </Button>
                        )}
                    </div>
                )}

                {/* Action buttons (always rendered to prevent layout shift, toggled via
                    opacity). Touch devices have no hover: on coarse pointers the row stays
                    visible at reduced opacity with ≥40px targets. */}
                <div
                    className={`flex gap-1 mt-1 transition-opacity duration-200 ${
                        isEditing
                            ? 'opacity-0 pointer-events-none'
                            : isHovered
                              ? 'opacity-100 pointer-events-auto'
                              : 'opacity-0 pointer-events-none max-sm:opacity-100 max-sm:pointer-events-auto pointer-coarse:opacity-70 pointer-coarse:pointer-events-auto'
                    }`}
                >
                    {!isEditing && (
                        <div className="sm:hidden flex flex-wrap items-center gap-2 w-full">
                            {primaryAction && (
                                <Button
                                    variant="ghost"
                                    onClick={isUser ? handleStartEdit : () => onRegenerate?.(id)}
                                >
                                    {isUser ? (
                                        <Edit2 className="h-4 w-4 mr-2" />
                                    ) : (
                                        <RefreshCw className="h-4 w-4 mr-2" />
                                    )}
                                    {isUser ? 'Modifier' : 'Régénérer'}
                                </Button>
                            )}
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" aria-label="Actions du message">
                                        …
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={handleStartEdit}>
                                        Modifier
                                    </DropdownMenuItem>
                                    {!isUser && (
                                        <>
                                            <DropdownMenuItem onClick={() => onRegenerate?.(id)}>
                                                Régénérer
                                            </DropdownMenuItem>
                                            <DropdownMenuItem onClick={() => onContinue?.(id)}>
                                                Continuer
                                            </DropdownMenuItem>
                                        </>
                                    )}
                                    {onAddToLorebook && (
                                        <DropdownMenuItem onClick={() => onAddToLorebook(id)}>
                                            Ajouter au lorebook
                                        </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onClick={() => setIsDeleteDialogOpen(true)}>
                                        Supprimer
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    )}
                    <div className="hidden sm:flex items-center">
                        <ActionTooltip label="Modifier">
                            <motion.div
                                variants={buttonVariants}
                                initial="rest"
                                whileHover="hover"
                                whileTap="tap"
                            >
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 pointer-coarse:h-10 pointer-coarse:w-10 text-muted-foreground hover:text-foreground"
                                    onClick={handleStartEdit}
                                >
                                    <Edit2 className="h-3.5 w-3.5" />
                                </Button>
                            </motion.div>
                        </ActionTooltip>

                        {!isUser && (
                            <>
                                <ActionTooltip label="Régénérer">
                                    <motion.div
                                        variants={buttonVariants}
                                        initial="rest"
                                        whileHover="hover"
                                        whileTap="tap"
                                    >
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 pointer-coarse:h-10 pointer-coarse:w-10 text-muted-foreground hover:text-foreground"
                                            onClick={() => onRegenerate?.(id)}
                                        >
                                            <RefreshCw className="h-3.5 w-3.5" />
                                        </Button>
                                    </motion.div>
                                </ActionTooltip>
                                <ActionTooltip label="Continuer">
                                    <motion.div
                                        variants={buttonVariants}
                                        initial="rest"
                                        whileHover="hover"
                                        whileTap="tap"
                                    >
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 pointer-coarse:h-10 pointer-coarse:w-10 text-muted-foreground hover:text-foreground"
                                            onClick={() => onContinue?.(id)}
                                        >
                                            <ArrowRight className="h-3.5 w-3.5" />
                                        </Button>
                                    </motion.div>
                                </ActionTooltip>
                            </>
                        )}

                        {onAddToLorebook && (
                            <ActionTooltip label="Ajouter au lorebook">
                                <motion.div
                                    variants={buttonVariants}
                                    initial="rest"
                                    whileHover="hover"
                                    whileTap="tap"
                                >
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 pointer-coarse:h-10 pointer-coarse:w-10 text-muted-foreground hover:text-foreground"
                                        onClick={() => onAddToLorebook(id)}
                                    >
                                        <BookPlus className="h-3.5 w-3.5" />
                                    </Button>
                                </motion.div>
                            </ActionTooltip>
                        )}

                        <ActionTooltip label="Supprimer">
                            <motion.div
                                variants={buttonVariants}
                                initial="rest"
                                whileHover="hover"
                                whileTap="tap"
                            >
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 pointer-coarse:h-10 pointer-coarse:w-10 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                    onClick={() => setIsDeleteDialogOpen(true)}
                                >
                                    <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                            </motion.div>
                        </ActionTooltip>
                    </div>
                    <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
                        <DialogContent className="sm:max-w-[425px]">
                            <DialogHeader>
                                <DialogTitle className="flex items-center gap-2 text-destructive">
                                    <AlertTriangle className="h-5 w-5" />
                                    Supprimer ce message ?
                                </DialogTitle>
                                <DialogDescription>
                                    Ce message et les messages suivants de cette branche seront
                                    supprimés. Cette action est irréversible.
                                </DialogDescription>
                            </DialogHeader>
                            <DialogFooter className="gap-2 sm:gap-0">
                                <Button
                                    variant="ghost"
                                    onClick={() => setIsDeleteDialogOpen(false)}
                                >
                                    Annuler
                                </Button>
                                <Button
                                    variant="destructive"
                                    onClick={() => {
                                        onDelete?.(id);
                                        setIsDeleteDialogOpen(false);
                                    }}
                                >
                                    Supprimer définitivement
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    {/* Branch Navigation */}
                    {totalBranches > 1 && (
                        <div className="flex items-center gap-1 ml-auto bg-muted/50 rounded-md px-1 h-7 pointer-coarse:h-10">
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-5 w-5 pointer-coarse:h-9 pointer-coarse:w-9"
                                disabled={currentBranchIndex <= 1}
                                onClick={() => onNavigateBranch?.(id, 'prev')}
                            >
                                <ChevronLeft className="h-3 w-3" />
                            </Button>
                            <span className="text-[10px] text-muted-foreground font-mono px-1">
                                {currentBranchIndex}/{totalBranches}
                            </span>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-5 w-5 pointer-coarse:h-9 pointer-coarse:w-9"
                                disabled={currentBranchIndex >= totalBranches}
                                onClick={() => onNavigateBranch?.(id, 'next')}
                            >
                                <ChevronRight className="h-3 w-3" />
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </motion.div>
    );
});
