'use client';
import { useConversationPersona, getConversationPersona } from '@/hooks/useConversationPersona';

import { useRef, useEffect, useLayoutEffect, useState, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Settings2, Sparkles, Users, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Message as CAMessage } from '@/types';
import { ChatBubble, ChatInput, RelationshipPanel, ContextPreviewPanel } from '@/components/chat';
import { ConversationPicker } from '@/components/chat/ConversationPicker';
import { useMobileViewport } from '@/hooks/useMobileViewport';
import { startConversation } from '@/lib/start-conversation';
import { getConversationsByCharacter } from '@/lib/db';
import { ChatHeader } from '@/components/chat/ChatHeader';
import { ChatToolbar } from '@/components/chat/ChatToolbar';
import {
    exportConversationForCharacter,
    importConversationFromFile,
} from '@/lib/conversation-transfer';
import { SettingsPanel, CharacterPanel } from '@/components/layout';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ResponsiveSceneControls } from '@/components/chat/ResponsiveSceneControls';
import { SceneBar } from '@/components/chat/SceneBar';
import { CharacterEditor } from '@/components/character';
import { useCharacterStore, useSettingsStore, useChatStore, useLorebookStore } from '@/stores';
import { buildConversationPayload } from '@/lib/ai/payload-builder';
import { LorebookEditor } from '@/components/lorebook';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
    SheetDescription,
} from '@/components/ui/sheet';
import { TreeVisualization } from '@/components/chat/TreeVisualization';
import { MemoryPanel } from '@/components/chat/MemoryPanel';
import { CanonEditor } from '@/components/canon/CanonEditor';
import { LandingPage } from '@/components/chat/LandingPage';
import { useAppInitialization } from '@/hooks/useAppInitialization';
import { useBackgroundPipeline } from '@/hooks/useBackgroundPipeline';
import { useChatGeneration, useActiveApiKey } from '@/hooks/useChatGeneration';
import {
    APINotificationToast,
    notifyError,
    notifyWriteError,
} from '@/components/ui/api-notification';
import { resolveActiveLorebookEntries, buildContextPreview } from '@/lib/ai/rag-service';
import { buildChronicle } from '@/lib/ai/hierarchical-summarizer';
import { buildCanonOptions } from '@/lib/ai/canon-context';
import type { ContextSection } from '@/types/rag';

export default function ChatPage() {
    const { id: activePersonaId } = useConversationPersona();
    const keyboardOpen = useMobileViewport();
    const startupCharacterId = useCharacterStore((s) => s.activeCharacterId);
    const charactersLoading = useCharacterStore((s) => s.isLoading);
    const [mobileScreen, setMobileScreen] = useState<'chat' | 'characters'>('chat');
    const [conversationPickerOpen, setConversationPickerOpen] = useState(false);
    const [sceneControlsOpen, setSceneControlsOpen] = useState(false);
    const [settingsSection, setSettingsSection] = useState('api');
    const navigationToken = useRef(0);
    const openDiscussion = (conversation: import('@/types').Conversation) => {
        navigationToken.current++;
        localStorage.setItem(`nexusai_active_conv_${conversation.characterId}`, conversation.id);
        if (useCharacterStore.getState().activeCharacterId === conversation.characterId)
            useChatStore.getState().setActiveConversation(conversation.id);
        else useCharacterStore.getState().setActiveCharacterId(conversation.characterId);
        setMobileScreen('chat');
    };
    const chooseCharacter = async (id: string, forceNew = false) => {
        const token = ++navigationToken.current;
        const rows = await getConversationsByCharacter(id);
        if (token !== navigationToken.current) return;
        const latest = rows.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))[0];
        if (!forceNew && latest) {
            openDiscussion(latest);
            return;
        }
        const card = useCharacterStore.getState().characters.find((c) => c.id === id);
        if (!card) return;
        const newId = await startConversation(card);
        if (token !== navigationToken.current) return;
        useCharacterStore.getState().setActiveCharacterId(id);
        useChatStore.getState().setActiveConversation(newId);
        setMobileScreen('chat');
    };
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [isDeleteCharacterOpen, setIsDeleteCharacterOpen] = useState(false);
    const [isLorebookOpen, setIsLorebookOpen] = useState(false);
    const [isTreeOpen, setIsTreeOpen] = useState(false);
    const [isMemoryOpen, setIsMemoryOpen] = useState(false);
    const [isCanonOpen, setIsCanonOpen] = useState(false);
    const [isRelationsSheetOpen, setIsRelationsSheetOpen] = useState(false);
    const [isRelationsDialogOpen, setIsRelationsDialogOpen] = useState(false);
    const currentApiKey = useActiveApiKey();
    const [isCharacterEditorOpen, setIsCharacterEditorOpen] = useState(false);

    // Context preview state
    const [isContextPreviewOpen, setIsContextPreviewOpen] = useState(false);
    const [contextPreviewLoading, setContextPreviewLoading] = useState(false);
    const [contextPreviewError, setContextPreviewError] = useState<string | null>(null);
    const [contextPreviewData, setContextPreviewData] = useState<
        | ({
              sections: ContextSection[];
              totalTokens: number;
              maxTokens: number;
              maxOutputTokens: number;
              warnings: string[];
              includedMessages: number;
              droppedMessages: number;
          } & Pick<
              Awaited<ReturnType<typeof buildConversationPayload>>,
              'tokenBreakdown' | 'historyWindow' | 'chronicleStats'
          >)
        | null
    >(null);

    useEffect(() => {
        if (!charactersLoading && !startupCharacterId) {
            const timer = window.setTimeout(() => setMobileScreen('characters'), 0);
            return () => window.clearTimeout(timer);
        }
    }, [charactersLoading, startupCharacterId]);
    // Draft message from ChatInput (for context preview)
    const draftMessageRef = useRef('');

    // Initialize IndexedDB and load data
    useAppInitialization();

    const messageViewportRef = useRef<HTMLDivElement>(null);
    const lastOpenedAtBottomRef = useRef<string | null>(null);
    const { getActiveCharacter, removeCharacter, characters } = useCharacterStore();
    const {
        conversations,
        activeConversationId,
        createConversation,
        addMessage,
        updateMessage,
        getActiveBranchMessages,
        getActiveBranchBanList,
        navigateToSibling,
        setActiveConversation,
        deleteMessage,
        isLoading: isLoadingConversations,
        loadedCharacterId,
        messages: storeMessages, // Get raw messages for reactivity
    } = useChatStore();
    const { activeLorebook, setActiveLorebook } = useLorebookStore();

    // Get active messages from store - depends on raw messages for reactivity
    const messages = useMemo(
        () => {
            void storeMessages;
            return activeConversationId ? getActiveBranchMessages(activeConversationId) : [];
        },
        [activeConversationId, getActiveBranchMessages, storeMessages] // storeMessages triggers re-render
    );
    const activeStoryRevisionId = useMemo(
        () =>
            [...messages].reverse().find((message) => message.storyStateRevisionId)
                ?.storyStateRevisionId,
        [messages]
    );

    // Branch navigation restores the roster projected by that branch's nearest immutable
    // story-state revision. This also self-heals the denormalized conversation cache.
    useEffect(() => {
        if (!activeConversationId || !activeStoryRevisionId) return;
        let cancelled = false;
        void import('@/lib/db').then(async ({ getStoryState }) => {
            const state = await getStoryState(activeStoryRevisionId);
            if (!state || cancelled) return;
            const roster = state.scene.participants
                .filter((participant) => participant.presence !== 'offstage')
                .map((participant) => participant.character.displayName);
            const current =
                useChatStore
                    .getState()
                    .conversations.find((conversation) => conversation.id === activeConversationId)
                    ?.sceneRoster ?? [];
            if (current.join('|') !== roster.join('|')) {
                useChatStore.getState().setSceneRoster(activeConversationId, roster);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [activeConversationId, activeStoryRevisionId]);

    // Sibling info for EVERY message in one pass — the previous per-bubble
    // getMessageSiblingsInfo() call was an O(n log n) filter+sort per bubble per render
    // (≈200 × per stream chunk). Same semantics: same conversation + same parentId,
    // sorted by createdAt, 1-based index.
    const siblingsInfoById = useMemo(() => {
        const byParent = new Map<string, typeof storeMessages>();
        for (const m of storeMessages) {
            if (activeConversationId && m.conversationId !== activeConversationId) continue;
            const key = `${m.conversationId}:${m.parentId ?? 'root'}`;
            const group = byParent.get(key);
            if (group) group.push(m);
            else byParent.set(key, [m]);
        }
        const info = new Map<string, { currentIndex: number; total: number }>();
        for (const group of byParent.values()) {
            group.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
            group.forEach((m, i) => info.set(m.id, { currentIndex: i + 1, total: group.length }));
        }
        return info;
    }, [storeMessages, activeConversationId]);

    // Message pagination: only display last N messages, with "Load More" button
    const MESSAGE_PAGE_SIZE = 200;
    const [displayLimit, setDisplayLimit] = useState(MESSAGE_PAGE_SIZE);
    const displayedMessages = useMemo(() => {
        if (messages.length <= displayLimit) return messages;
        return messages.slice(messages.length - displayLimit);
    }, [messages, displayLimit]);
    const hasMoreMessages = messages.length > displayLimit;
    const hiddenMessageCount = Math.max(0, messages.length - displayLimit);

    // Reset display limit when switching conversations
    useEffect(() => {
        setDisplayLimit(MESSAGE_PAGE_SIZE);
    }, [activeConversationId]);

    const {
        activeProvider,
        activeModel,
        showThoughts,
        showUsageBadge,
        enableTroupeMode,
        personas,
        immersiveMode,
        getActivePreset,
        getActiveEngine,
        initializeDefaultPresets,
    } = useSettingsStore();
    const character = getActiveCharacter();

    // Seed/reconcile built-in presets on load so new built-ins (e.g. "Immersive RP")
    // appear without needing to open the Presets tab first.
    useEffect(() => {
        initializeDefaultPresets();
    }, [initializeDefaultPresets]);

    // Message reads finish after selection changes. Jump only once the selected history
    // has actually rendered, before paint; returning from the character library also
    // resumes at the latest message without fighting deliberate upward scrolling.
    useLayoutEffect(() => {
        if (mobileScreen !== 'chat') {
            lastOpenedAtBottomRef.current = null;
            return;
        }
        if (
            !activeConversationId ||
            messages.length === 0 ||
            lastOpenedAtBottomRef.current === activeConversationId
        )
            return;
        const viewport = messageViewportRef.current;
        if (!viewport) return;
        viewport.scrollTop = viewport.scrollHeight;
        lastOpenedAtBottomRef.current = activeConversationId;
        const frame = requestAnimationFrame(() => {
            if (useChatStore.getState().activeConversationId === activeConversationId)
                viewport.scrollTop = viewport.scrollHeight;
        });
        return () => cancelAnimationFrame(frame);
    }, [activeConversationId, messages, mobileScreen]);

    // Sync lorebook when character changes
    useEffect(() => {
        if (character) {
            if (character.character_book) {
                setActiveLorebook(character.character_book, character.id);
            } else {
                setActiveLorebook({ entries: [] }, character.id);
            }
        }
    }, [character, setActiveLorebook]);

    // Initialize conversation when character changes
    useEffect(() => {
        const initConversation = async () => {
            // Wait for store to be synced with current character
            if (!character || isLoadingConversations || loadedCharacterId !== character.id) {
                return;
            }

            // Check if we already have a valid active conversation for this character
            const currentConv = conversations.find((c) => c.id === activeConversationId);
            if (currentConv && currentConv.characterId === character.id) {
                return;
            }

            // Try to find an existing conversation for this character
            // The store's loadConversations should have already tried to set activeConversationId from localStorage
            // But if it failed or wasn't set, we pick the most recent one
            const characterConvs = conversations
                .filter((c) => c.characterId === character.id)
                .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

            if (characterConvs.length > 0) {
                setActiveConversation(characterConvs[0].id);
            } else {
                if (window.innerWidth < 640) {
                    setMobileScreen('characters');
                    return;
                }
                const newId = await createConversation(
                    character.id,
                    `Discussion avec ${character.name}`,
                    character.name
                );

                if (character.first_mes) {
                    // Seed the greeting + V2 alternate greetings as swipable ROOT siblings.
                    // addMessage activates the latest-added sibling, so the alternates go in
                    // first and first_mes last (with the earliest createdAt, so the sibling
                    // sort shows it as 1/N and it starts active).
                    const base = Date.now();
                    const alternates = (character.alternate_greetings ?? []).filter((g) =>
                        g?.trim()
                    );
                    alternates.forEach((greeting, i) => {
                        addMessage({
                            id: crypto.randomUUID(),
                            conversationId: newId,
                            parentId: null,
                            role: 'assistant',
                            content: greeting,
                            isActiveBranch: true,
                            createdAt: new Date(base + 1 + i),
                            messageOrder: 1,
                            regenerationIndex: 0,
                        });
                    });
                    addMessage({
                        id: crypto.randomUUID(),
                        conversationId: newId,
                        parentId: null,
                        role: 'assistant',
                        content: character.first_mes,
                        isActiveBranch: true,
                        createdAt: new Date(base),
                        messageOrder: 1,
                        regenerationIndex: 0,
                    });
                }
            }
        };
        initConversation();
    }, [
        character, // Added dependency
        activeConversationId,
        createConversation,
        addMessage,
        conversations,
        loadedCharacterId,
        isLoadingConversations,
        setActiveConversation,
    ]);

    // Auto-scroll: rAF-throttled (once per frame, not per stream chunk) and only while
    // the user is already near the bottom — scrolling up to reread must not be fought.
    const scrollRafPending = useRef(false);
    useEffect(() => {
        if (scrollRafPending.current) return;
        scrollRafPending.current = true;
        requestAnimationFrame(() => {
            scrollRafPending.current = false;
            const viewport = messageViewportRef.current;
            if (!viewport) return;
            if (viewport.querySelector('[data-message-editor]')) return;
            const distanceToBottom =
                viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
            if (distanceToBottom < 400) viewport.scrollTop = viewport.scrollHeight;
        });
    }, [messages]);

    // Background memory pipeline: hierarchical-summaries effect + post-beat analyses
    // (arc capture, momentum, relations, fact extraction) — extracted to a dedicated hook.
    const { runPostBeat } = useBackgroundPipeline({
        character,
        activeConversationId,
        messages,
        currentApiKey,
    });

    // Generation flow (send / stop / regenerate / continue / impersonate / retry) —
    // extracted to useChatGeneration; behaviour unchanged.
    const {
        isLoading,
        batchWait,
        isSceneRunning,
        sceneProgress,
        lastSceneBeat,
        send: handleSend,
        stop: handleStop,
        regenerate: handleRegenerate,
        continueMessage: handleContinue,
        impersonate: handleImpersonate,
        retry: handleRetry,
        retrySceneBeat,
        runSceneBeat,
    } = useChatGeneration({
        character,
        activeConversationId,
        messages,
        currentApiKey,
        runPostBeat,
    });

    // Context Preview handler - builds a preview of what would be sent
    const handleContextPreview = async () => {
        if (!character || !activeConversationId) return;
        const previewConversationId = activeConversationId;
        setContextPreviewData(null);
        setContextPreviewError(null);
        setContextPreviewLoading(true);
        setIsContextPreviewOpen(true);

        try {
            const activePreset = getActivePreset();
            const activePersona = personas.find((p) => p.id === activePersonaId);

            const activeEngine = getActiveEngine();

            // Simulate what would be sent, including any draft message in the input
            const draftText = draftMessageRef.current?.trim() || '';
            const simulatedMessages = draftText
                ? [
                      ...messages,
                      {
                          id: 'draft-preview',
                          conversationId: activeConversationId,
                          parentId: messages[messages.length - 1]?.id || null,
                          role: 'user' as const,
                          content: draftText,
                          isActiveBranch: true,
                          createdAt: new Date(),
                          messageOrder: messages.length + 1,
                          regenerationIndex: 0,
                      },
                  ]
                : messages;

            // Keyword-only lorebook scan (same shared resolver as generation, hybrid off).
            const activeEntries = await resolveActiveLorebookEntries({
                messages: simulatedMessages,
                lorebook: activeLorebook,
                preset: activePreset,
                characterName: character.name,
                userPersonaName: activePersona?.name,
                tokenBudget: activePreset?.lorebookTokenBudget ?? 2000,
            });

            const conv = conversations.find((c) => c.id === activeConversationId);
            const combinedMem = [...(conv?.notes || []), ...(character.longTermMemory || [])];
            const previewCanonOptions = await buildCanonOptions(
                character,
                conv,
                simulatedMessages,
                activePersona?.name || 'the player'
            );
            const maxContextTokens = activePreset?.maxContextTokens ?? 16384;
            const maxOutputTokens = activePreset?.maxOutputTokens ?? 2048;
            const {
                enableHierarchicalSummaries: previewMemory,
                enableScratchpad: previewScratchpad,
            } = useSettingsStore.getState();

            const {
                systemPrompt,
                effectivePostHistory,
                ragSections,
                chronicleStats,
                templatePlacesLorebook,
                messagesPayload,
                includedMessageCount,
                droppedMessageCount,
                tokenBreakdown,
                historyWindow,
            } = await buildConversationPayload({
                mode: 'preview',
                character,
                activeEntries,
                history: simulatedMessages as CAMessage[],
                recentMessages: simulatedMessages as CAMessage[],
                activePreset,
                activeEngine,
                learnedBanList: activeConversationId
                    ? getActiveBranchBanList(activeConversationId)
                    : undefined,
                userPersona: activePersona,
                longTermMemory: combinedMem,
                storyGuidance: conv?.storyGuidance,
                scratchpad: conv?.scratchpad,
                enableScratchpad: previewScratchpad,
                canonOptions: previewCanonOptions,
                activeProvider,
                maxContextTokens,
                maxOutputTokens,
                // Read-only: the preview mirrors the real window but must never persist anything
                // back onto the conversation (no anchor, no reserve).
                historyCutMessageId: conv?.historyCutMessageId,
                dynamicReserveTokens: conv?.dynamicReserveTokens,
                // Mirrors generation exactly — same budget, same eviction gate — so the preview
                // shows the Chronicle the real call would inject.
                retrieveChronicle: previewMemory
                    ? (budget) =>
                          buildChronicle(
                              activeConversationId,
                              budget,
                              conv?.historyCutMessageId
                                  ? Math.max(
                                        0,
                                        simulatedMessages.findIndex(
                                            (m) => m.id === conv.historyCutMessageId
                                        )
                                    )
                                  : 0,
                              simulatedMessages.map((m) => m.id),
                              {
                                  scanText: simulatedMessages
                                      .slice(-4)
                                      .map((m) => m.content)
                                      .join('\n'),
                                  excludeNames: [
                                      character.name,
                                      character.displayName ?? '',
                                      activePersona?.name ?? '',
                                      ...(previewCanonOptions.canonDossiers ?? []).map(
                                          (d) => d.character
                                      ),
                                  ].filter(Boolean),
                              }
                          )
                    : undefined,
            });

            const previewData = await buildContextPreview({
                systemPrompt,
                ragSections,
                historyMessages: messagesPayload.filter((m) => m.role !== 'system'),
                postHistory: effectivePostHistory,
                maxContextTokens,
                maxOutputTokens,
                activeLorebookEntries: activeEntries,
                lorebookPlacement: templatePlacesLorebook ? 'system' : 'post-history',
                canonInjection: previewCanonOptions.injectionMeta,
                tokenBreakdown,
                historyWindow,
                chronicleStats,
            });

            if (useChatStore.getState().activeConversationId !== previewConversationId) {
                setIsContextPreviewOpen(false);
                return;
            }
            setContextPreviewData({
                ...previewData,
                maxOutputTokens,
                includedMessages: includedMessageCount,
                droppedMessages: droppedMessageCount,
                tokenBreakdown,
                historyWindow,
                chronicleStats,
                warnings: [
                    ...previewData.warnings,
                    ...(draftText
                        ? [
                              `Brouillon inclus : « ${draftText.slice(0, 80)}${draftText.length > 80 ? '…' : ''} »`,
                          ]
                        : []),
                ],
            });
        } catch (error) {
            console.error('Failed to build context preview:', error);
            setContextPreviewError('Impossible de préparer l’aperçu du contexte. Réessayez.');
        } finally {
            setContextPreviewLoading(false);
        }
    };

    // Stable identities for the bubble callbacks: ChatBubble is memo'd, and fresh function
    // props on every render defeated it — all ~200 bubbles (with framer-motion layout
    // measurement) re-rendered on every stream chunk. The generation handlers are
    // recreated by the hook each render, so they're routed through a ref.
    const bubbleActionsRef = useRef({
        regenerate: handleRegenerate,
        continueMsg: handleContinue,
        retry: handleRetry,
    });
    useEffect(() => {
        bubbleActionsRef.current = {
            regenerate: handleRegenerate,
            continueMsg: handleContinue,
            retry: handleRetry,
        };
    });
    const onBubbleRegenerate = useCallback(
        (id: string) => bubbleActionsRef.current.regenerate(id),
        []
    );
    const onBubbleContinue = useCallback(
        (id: string) => bubbleActionsRef.current.continueMsg(id),
        []
    );
    const onBubbleRetry = useCallback((id: string) => bubbleActionsRef.current.retry(id), []);

    // Zustand actions have stable identities — plain useCallback is enough here.
    const handleEditMessage = useCallback(
        (id: string, newContent: string) => {
            updateMessage(id, { content: newContent });
            const edited = messages.find((message) => message.id === id);
            if (edited?.sceneBeatId && character) {
                void (async () => {
                    const { getSceneBeat, saveSceneBeat } = await import('@/lib/db');
                    const { maintainNarrativeAfterBeat } =
                        await import('@/lib/ai/narrative-maintenance');
                    const { buildRetrievalStack, buildSamplerParams } =
                        await import('@/lib/ai/conversation-context');
                    const beat = await getSceneBeat(edited.sceneBeatId!);
                    if (!beat) return;
                    await saveSceneBeat({
                        ...beat,
                        status: 'dirty',
                        updatedAt: Date.now(),
                    });
                    const beatMessages = messages.filter(
                        (message) => message.sceneBeatId === edited.sceneBeatId
                    );
                    const beatContent = beatMessages
                        .map(
                            (message) =>
                                `${message.speaker?.name ?? 'Narrateur'}: ${
                                    message.id === id ? newContent : message.content
                                }`
                        )
                        .join('\n');
                    // A hand-edited beat is re-audited with the same context the writer had:
                    // rebuild the beat's stack from the branch as it stood before the beat.
                    const conversation = useChatStore
                        .getState()
                        .conversations.find((c) => c.id === edited.conversationId);
                    const firstBeatIndex = messages.findIndex(
                        (message) => message.sceneBeatId === edited.sceneBeatId
                    );
                    const historyBeforeBeat = messages.slice(0, Math.max(0, firstBeatIndex));
                    const settings = useSettingsStore.getState();
                    const preset = settings.getActivePreset();
                    const persona = settings.personas.find(
                        (p) => p.id === getConversationPersona(activeConversationId).id
                    );
                    const sceneContext = conversation
                        ? {
                              stack: await buildRetrievalStack({
                                  character,
                                  conversation,
                                  history: historyBeforeBeat,
                                  activeBranchMessageIds: messages.map((m) => m.id),
                                  personaName: persona?.name,
                                  preset,
                                  lorebook: activeLorebook,
                                  enableHierarchicalSummaries: settings.enableHierarchicalSummaries,
                                  persistSticky: false,
                              }),
                              conversation,
                              preset,
                              engine: settings.getActiveEngine(),
                              persona,
                              provider: settings.activeProvider,
                              learnedBanList: getActiveBranchBanList(conversation.id),
                              sampler: buildSamplerParams(preset, settings),
                          }
                        : undefined;
                    await maintainNarrativeAfterBeat({
                        character,
                        conversationId: edited.conversationId,
                        beatId: edited.sceneBeatId!,
                        targetMessageId: beatMessages.at(-1)?.id ?? id,
                        beatContent,
                        stalled: false,
                        history: historyBeforeBeat,
                        sceneContext,
                    });
                })();
            }
        },
        [
            updateMessage,
            messages,
            character,
            activeLorebook,
            getActiveBranchBanList,
            activeConversationId,
        ]
    );

    const handleDeleteMessage = useCallback(
        (id: string) => {
            const target = messages.find((message) => message.id === id);
            const firstBeatMessage = target?.sceneBeatId
                ? messages.find((message) => message.sceneBeatId === target.sceneBeatId)
                : undefined;
            deleteMessage(firstBeatMessage?.id ?? id);
            if (firstBeatMessage && activeConversationId) {
                const prior = messages.slice(0, messages.indexOf(firstBeatMessage));
                const conversation = conversations.find(
                    (candidate) => candidate.id === activeConversationId
                );
                if (conversation) {
                    void import('@/lib/ai/story-state').then(
                        async ({ getStoryStateForBranch, storyRoster }) => {
                            const state = await getStoryStateForBranch(conversation, prior);
                            if (state) {
                                useChatStore
                                    .getState()
                                    .setSceneRoster(activeConversationId, storyRoster(state));
                            }
                        }
                    );
                }
            }
        },
        [deleteMessage, messages, activeConversationId, conversations]
    );

    // Branching = regenerate from this point.
    const handleBranch = onBubbleRegenerate;

    // Character actions
    const handleEditCharacter = () => {
        setIsCharacterEditorOpen(true);
    };

    const handleDeleteCharacter = () => {
        if (!character) return;
        setIsDeleteCharacterOpen(true);
    };

    const confirmDeleteCharacter = async () => {
        if (!character) return;
        // Deletes the character's conversations too (see removeCharacter).
        await removeCharacter(character.id);
    };

    const handleExportCharacter = async () => {
        if (!character) return;
        await exportConversationForCharacter(character);
    };

    const handleImportConversation = () => {
        importConversationFromFile();
    };

    // Hydration check
    const [isMounted, setIsMounted] = useState(false);
    useEffect(() => {
        setIsMounted(true);
    }, []);

    const messagePresentation = useMemo(() => {
        const userNames = new Map<string, string>();
        let userName = personas.find((p) => p.id === activePersonaId)?.name || 'Vous';
        let lastUserId: string | undefined;
        let lastAssistantId: string | undefined;
        for (const message of messages) {
            if (message.role === 'user') {
                lastUserId = message.id;
                if (message.speaker?.kind === 'user') userName = message.speaker.name;
            }
            if (message.role === 'assistant') lastAssistantId = message.id;
            userNames.set(message.id, userName);
        }
        return { userNames, lastUserId, lastAssistantId };
    }, [messages, personas, activePersonaId]);

    if (!isMounted) {
        return null;
    }

    return (
        // h-dvh (not h-screen/100vh): correct height on mobile Safari/Chrome where the URL
        // bar collapses; keeps the input visible with the keyboard open.
        <div className="mobile-app flex flex-col h-dvh bg-background overflow-hidden">
            <main
                className={`flex-1 flex flex-col min-w-0 min-h-0 ${mobileScreen !== 'chat' ? 'max-sm:hidden' : ''}`}
            >
                {character ? (
                    <>
                        {/* Header - Hidden in immersive mode */}
                        <AnimatePresence>
                            {!immersiveMode && (
                                <ChatHeader
                                    character={character}
                                    conversationTitle={
                                        conversations.find((c) => c.id === activeConversationId)
                                            ?.title
                                    }
                                    onBack={() => setMobileScreen('characters')}
                                    onOpenConversations={() => setConversationPickerOpen(true)}
                                    activeModel={activeModel}
                                    onEditCharacter={handleEditCharacter}
                                    onImportConversation={handleImportConversation}
                                    onExportConversation={handleExportCharacter}
                                    onDeleteCharacter={handleDeleteCharacter}
                                    onOpenSettings={() => setIsSettingsOpen(true)}
                                />
                            )}
                        </AnimatePresence>

                        <div className="flex-1 flex flex-col min-h-0 relative">
                            {/* Messages Area */}
                            <div
                                ref={messageViewportRef}
                                className="chat-message-scroll flex-1 min-h-0 overflow-y-auto w-full"
                            >
                                <div className="max-w-3xl mx-auto p-4 space-y-6 pb-4">
                                    {messages.length === 0 ? (
                                        <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-4 py-20 opacity-50">
                                            <div className="p-4 rounded-full bg-muted/50">
                                                <Sparkles className="h-8 w-8" />
                                            </div>
                                            <p>L’histoire commence ici…</p>
                                        </div>
                                    ) : (
                                        <>
                                            {hasMoreMessages && (
                                                <div className="flex justify-center py-4">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() =>
                                                            setDisplayLimit(
                                                                (prev) => prev + MESSAGE_PAGE_SIZE
                                                            )
                                                        }
                                                        className="gap-2 text-xs text-muted-foreground hover:text-foreground"
                                                    >
                                                        <ChevronUp className="h-3.5 w-3.5" />
                                                        Charger{' '}
                                                        {Math.min(
                                                            MESSAGE_PAGE_SIZE,
                                                            hiddenMessageCount
                                                        )}{' '}
                                                        messages de plus ({hiddenMessageCount}{' '}
                                                        masqués)
                                                    </Button>
                                                </div>
                                            )}
                                            {displayedMessages.map((msg) => {
                                                const siblingsInfo = siblingsInfoById.get(
                                                    msg.id
                                                ) ?? { currentIndex: 1, total: 1 };
                                                // Replace {{user}} with persona name for display
                                                const displayContent = msg.content.replace(
                                                    /{{user}}/gi,
                                                    messagePresentation.userNames.get(msg.id) ||
                                                        'Vous'
                                                );

                                                return (
                                                    <ChatBubble
                                                        primaryAction={
                                                            msg.id ===
                                                            (msg.role === 'user'
                                                                ? messagePresentation.lastUserId
                                                                : messagePresentation.lastAssistantId)
                                                        }
                                                        key={msg.id}
                                                        id={msg.id}
                                                        role={msg.role as 'user' | 'assistant'}
                                                        content={displayContent}
                                                        thought={msg.thought}
                                                        error={msg.error}
                                                        usage={msg.usage}
                                                        showUsageBadge={showUsageBadge}
                                                        batch={msg.batch}
                                                        avatar={
                                                            msg.role === 'user'
                                                                ? personas.find(
                                                                      (p) =>
                                                                          p.id ===
                                                                          (msg.speaker
                                                                              ? msg.speaker
                                                                                    .personaId
                                                                              : activePersonaId)
                                                                  )?.avatar
                                                                : msg.speaker?.kind === 'narrator'
                                                                  ? undefined
                                                                  : (characters.find(
                                                                        (candidate) =>
                                                                            candidate.id ===
                                                                                msg.characterRef
                                                                                    ?.sourceId ||
                                                                            candidate.name.toLowerCase() ===
                                                                                msg.speaker?.name.toLowerCase()
                                                                    )?.avatar ??
                                                                    (msg.speaker?.name ===
                                                                    character.name
                                                                        ? character.avatar
                                                                        : undefined))
                                                        }
                                                        name={
                                                            msg.role === 'user'
                                                                ? msg.speaker?.name ||
                                                                  personas.find(
                                                                      (p) =>
                                                                          p.id === activePersonaId
                                                                  )?.name ||
                                                                  'Vous'
                                                                : msg.speaker?.name ||
                                                                  character.name
                                                        }
                                                        narrator={msg.speaker?.kind === 'narrator'}
                                                        showThoughts={showThoughts}
                                                        animateLayout={!isLoading}
                                                        onEdit={handleEditMessage}
                                                        onRegenerate={onBubbleRegenerate}
                                                        onContinue={onBubbleContinue}
                                                        onBranch={handleBranch}
                                                        onDelete={handleDeleteMessage}
                                                        onRetry={onBubbleRetry}
                                                        currentBranchIndex={
                                                            siblingsInfo.currentIndex
                                                        }
                                                        totalBranches={siblingsInfo.total}
                                                        onNavigateBranch={navigateToSibling}
                                                    />
                                                );
                                            })}
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Input Area - Floating in immersive mode */}
                        <motion.div
                            layout
                            className={`z-20 ${
                                immersiveMode
                                    ? 'absolute bottom-4 left-4 right-4 rounded-2xl glass-heavy shadow-2xl'
                                    : 'mobile-chat-composer p-4 border-t border-white/5 glass-heavy'
                            }`}
                        >
                            <div
                                className={`mx-auto w-full space-y-2 ${immersiveMode ? 'p-4 max-w-3xl' : 'max-w-4xl'}`}
                            >
                                {enableTroupeMode &&
                                    (!immersiveMode ||
                                        conversations.find((c) => c.id === activeConversationId)
                                            ?.sceneMode) && (
                                        <ResponsiveSceneControls
                                            open={sceneControlsOpen}
                                            onOpenChange={setSceneControlsOpen}
                                        >
                                            <SceneBar
                                                conversation={conversations.find(
                                                    (c) => c.id === activeConversationId
                                                )}
                                                character={character}
                                                messages={messages}
                                                isSceneRunning={isSceneRunning}
                                                sceneProgress={sceneProgress}
                                                lastSceneBeat={lastSceneBeat}
                                                onRetrySceneBeat={() => void retrySceneBeat()}
                                                onAdvanceScene={() => void runSceneBeat()}
                                            />
                                        </ResponsiveSceneControls>
                                    )}
                                {enableTroupeMode &&
                                    conversations.find((c) => c.id === activeConversationId)
                                        ?.sceneMode && (
                                        <Button
                                            variant="ghost"
                                            className="sm:hidden text-xs"
                                            onClick={() => setSceneControlsOpen((v) => !v)}
                                        >
                                            Scène active ·{' '}
                                            {sceneControlsOpen
                                                ? 'Masquer les contrôles'
                                                : 'Contrôles'}
                                        </Button>
                                    )}
                                {!immersiveMode && (
                                    <ChatToolbar
                                        onOpenScene={() => {
                                            if (enableTroupeMode) setSceneControlsOpen(true);
                                            else {
                                                setSettingsSection('ai');
                                                setIsSettingsOpen(true);
                                            }
                                        }}
                                        onOpenLorebook={() => setIsLorebookOpen(true)}
                                        onOpenRelations={() => {
                                            // Desktop: dialog — Mobile: bottom sheet
                                            if (window.innerWidth >= 1024) {
                                                setIsRelationsDialogOpen(true);
                                            } else {
                                                setIsRelationsSheetOpen(true);
                                            }
                                        }}
                                        onOpenTree={() => setIsTreeOpen(true)}
                                        onOpenMemory={() => setIsMemoryOpen(true)}
                                        onOpenCanon={() => setIsCanonOpen(true)}
                                        onContextPreview={handleContextPreview}
                                    />
                                )}
                                <ChatInput
                                    key={activeConversationId}
                                    draftText={
                                        conversations.find((c) => c.id === activeConversationId)
                                            ?.draftText || ''
                                    }
                                    onSend={handleSend}
                                    onStop={handleStop}
                                    isLoading={isLoading || isSceneRunning}
                                    disabled={!currentApiKey}
                                    onImpersonate={handleImpersonate}
                                    batchWait={batchWait}
                                    onDraftChange={(draft) => {
                                        draftMessageRef.current = draft;
                                        if (activeConversationId)
                                            void useChatStore
                                                .getState()
                                                .setDraft(activeConversationId, draft)
                                                .catch(() =>
                                                    notifyError(
                                                        'Action impossible',
                                                        'Le brouillon reste en mémoire mais son enregistrement a échoué.'
                                                    )
                                                );
                                    }}
                                    placeholder={
                                        !currentApiKey
                                            ? 'Clé API manquante — ouvrez les Réglages'
                                            : `Message pour ${character.name}…`
                                    }
                                />
                                {immersiveMode && (
                                    <div className="absolute top-2 right-2">
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-11 w-auto px-3 bg-background/90 border"
                                            onClick={() =>
                                                useSettingsStore.getState().setImmersiveMode(false)
                                            }
                                            title="Quitter le mode immersif"
                                        >
                                            <span>Quitter le mode immersif</span>
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </>
                ) : (
                    <>
                        {/* Header for Landing Page */}
                        <header className="h-14 border-b border-white/5 flex items-center px-4 justify-between glass-heavy sticky top-0 z-30 shrink-0">
                            <div className="flex items-center gap-2">
                                <CharacterPanel
                                    trigger={
                                        <Button variant="ghost" size="icon" className="h-8 w-8">
                                            <Users className="h-4 w-4" />
                                        </Button>
                                    }
                                />
                                <span className="font-bold text-lg">NexusAI</span>
                            </div>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setIsSettingsOpen(true)}
                                className="h-8 w-8"
                            >
                                <Settings2 className="h-4 w-4" />
                            </Button>
                        </header>
                        <LandingPage />
                    </>
                )}
            </main>
            {mobileScreen !== 'chat' && (
                <div className="sm:hidden flex flex-col flex-1 min-h-0 overflow-hidden">
                    <CharacterPanel
                        embedded
                        onSelected={(id, createNew) =>
                            void chooseCharacter(id, createNew).catch(() =>
                                notifyError(
                                    'Action impossible',
                                    'Impossible d’ouvrir cette discussion. Vos données sont conservées.'
                                )
                            )
                        }
                    />
                </div>
            )}
            {mobileScreen === 'characters' && !keyboardOpen && !immersiveMode && (
                <nav
                    aria-label="Navigation principale"
                    className="mobile-bottom-nav sm:hidden grid grid-cols-2 border-t border-white/10 bg-background shrink-0"
                >
                    <Button
                        variant="ghost"
                        className="rounded-none"
                        aria-current={mobileScreen === 'characters' ? 'page' : undefined}
                        onClick={() => setMobileScreen('characters')}
                    >
                        Personnages
                    </Button>
                    <Button
                        variant="ghost"
                        className="rounded-none"
                        onClick={() => {
                            setSettingsSection('api');
                            setIsSettingsOpen(true);
                        }}
                    >
                        Réglages
                    </Button>
                </nav>
            )}

            {character && (
                <ConversationPicker
                    open={conversationPickerOpen}
                    onOpenChange={setConversationPickerOpen}
                    characterName={character.displayName || character.name}
                    conversations={conversations.filter((c) => c.characterId === character.id)}
                    personas={personas}
                    activeId={activeConversationId}
                    onSelect={(id) => {
                        setActiveConversation(id);
                        setConversationPickerOpen(false);
                    }}
                    onNew={() => {
                        setConversationPickerOpen(false);
                        void chooseCharacter(character.id, true).catch(() =>
                            notifyError(
                                'Action impossible',
                                'Impossible de créer cette discussion. Vos données sont conservées.'
                            )
                        );
                    }}
                />
            )}

            <SettingsPanel
                initialSection={settingsSection}
                open={isSettingsOpen}
                onOpenChange={setIsSettingsOpen}
            />

            <ConfirmDialog
                open={isDeleteCharacterOpen}
                onOpenChange={setIsDeleteCharacterOpen}
                title={`Supprimer ${character?.name ?? 'ce personnage'} ?`}
                description={(() => {
                    const n = character
                        ? conversations.filter((c) => c.characterId === character.id).length
                        : 0;
                    return n > 0
                        ? `Ses ${n} conversation${n > 1 ? 's' : ''} seront supprimées aussi. Cette action est irréversible.`
                        : 'Cette action est irréversible.';
                })()}
                confirmLabel="Supprimer"
                destructive
                onConfirm={() => void confirmDeleteCharacter().catch(notifyWriteError)}
            />

            <Dialog open={isLorebookOpen} onOpenChange={setIsLorebookOpen}>
                <DialogContent className="mobile-editor !max-w-[95vw] !w-[95vw] h-[90vh] p-0 overflow-hidden [&>button]:hidden flex flex-col max-sm:!w-screen max-sm:!max-w-none max-sm:h-dvh max-sm:rounded-none max-sm:border-0 max-sm:top-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0">
                    <DialogTitle className="sr-only">Éditeur de lorebook</DialogTitle>
                    <DialogDescription className="sr-only">
                        Modifier les entrées du lorebook de ce personnage.
                    </DialogDescription>
                    <LorebookEditor onClose={() => setIsLorebookOpen(false)} />
                </DialogContent>
            </Dialog>

            <TreeVisualization isOpen={isTreeOpen} onClose={() => setIsTreeOpen(false)} />

            <MemoryPanel isOpen={isMemoryOpen} onClose={() => setIsMemoryOpen(false)} />

            <Dialog open={isCanonOpen} onOpenChange={setIsCanonOpen}>
                <DialogContent className="mobile-editor !max-w-[95vw] !w-[95vw] h-[90vh] p-0 overflow-hidden [&>button]:hidden flex flex-col max-sm:!w-screen max-sm:!max-w-none max-sm:h-dvh max-sm:rounded-none max-sm:border-0 max-sm:top-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0">
                    <DialogTitle className="sr-only">Canon Codex</DialogTitle>
                    <DialogDescription className="sr-only">
                        Arc Compass, casting canon et outils du Directeur.
                    </DialogDescription>
                    <CanonEditor onClose={() => setIsCanonOpen(false)} />
                </DialogContent>
            </Dialog>

            {/* Desktop Relationships Dialog */}
            <Dialog open={isRelationsDialogOpen} onOpenChange={setIsRelationsDialogOpen}>
                <DialogContent className="mobile-editor !max-w-[640px] !w-[640px] h-[85vh] p-0 overflow-hidden flex flex-col">
                    <DialogTitle className="sr-only">Relations</DialogTitle>
                    <DialogDescription className="sr-only">
                        Relations directionnelles multi-axes entre les personnages de cette
                        histoire.
                    </DialogDescription>
                    <div className="flex flex-col h-full">
                        <div className="p-4 border-b">
                            <h2 className="text-lg font-semibold">💞 Relations</h2>
                            <p className="text-sm text-muted-foreground">
                                Confiance / Affection / Respect / Attirance — dirigées et
                                asymétriques
                            </p>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4">
                            <RelationshipPanel />
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Mobile Relationships Bottom Sheet — flex column: the header takes its real
                height and the list gets exactly the rest (a hardcoded calc() reserved less
                than the header's actual size → double scroll + last items hidden). */}
            <Sheet open={isRelationsSheetOpen} onOpenChange={setIsRelationsSheetOpen}>
                <SheetContent side="bottom" className="h-[75vh] p-0 gap-0 flex flex-col">
                    <SheetHeader className="p-4 border-b shrink-0">
                        <SheetTitle>💞 Relations</SheetTitle>
                        <SheetDescription>
                            Dirigées et asymétriques (Confiance / Affection / Respect / Attirance)
                        </SheetDescription>
                    </SheetHeader>
                    <div className="p-4 overflow-y-auto flex-1 min-h-0">
                        <RelationshipPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Character Editor Dialog */}
            {character && (
                <CharacterEditor
                    isOpen={isCharacterEditorOpen}
                    onClose={() => setIsCharacterEditorOpen(false)}
                    character={character}
                />
            )}

            <APINotificationToast />

            {/* Context Preview Panel */}
            {isContextPreviewOpen && !contextPreviewData && (
                <Dialog open onOpenChange={setIsContextPreviewOpen}>
                    <DialogContent className="max-w-sm">
                        <DialogTitle>Aperçu du contexte</DialogTitle>
                        <DialogDescription role={contextPreviewError ? 'alert' : 'status'}>
                            {contextPreviewError ||
                                (contextPreviewLoading ? 'Préparation de l’aperçu…' : '')}
                        </DialogDescription>
                    </DialogContent>
                </Dialog>
            )}
            {contextPreviewData && !contextPreviewLoading && (
                <ContextPreviewPanel
                    isOpen={isContextPreviewOpen}
                    onClose={() => setIsContextPreviewOpen(false)}
                    sections={contextPreviewData.sections}
                    totalTokens={contextPreviewData.totalTokens}
                    maxTokens={contextPreviewData.maxTokens}
                    maxOutputTokens={contextPreviewData.maxOutputTokens}
                    warnings={contextPreviewData.warnings}
                    includedMessages={contextPreviewData.includedMessages}
                    droppedMessages={contextPreviewData.droppedMessages}
                    tokenBreakdown={contextPreviewData.tokenBreakdown}
                    historyWindow={contextPreviewData.historyWindow}
                    chronicleStats={contextPreviewData.chronicleStats}
                />
            )}
        </div>
    );
}
