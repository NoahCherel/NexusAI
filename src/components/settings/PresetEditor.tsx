'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Sparkles, Upload, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useSettingsStore } from '@/stores';
import { DEFAULT_SYSTEM_PROMPT_TEMPLATE, DEFAULT_PRESETS, type APIPreset } from '@/types/preset';
import { useNotificationStore } from '@/components/ui/api-notification';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { getModelReasoningInfo, resolveReasoningEffort } from '@/lib/ai/model-catalog';
import {
    legacyReasoningSetting,
    parseReasoningSetting,
    REASONING_EFFORTS,
    type ModelReasoningInfo,
    type ReasoningEffort,
    type ReasoningSetting,
} from '@/lib/ai/reasoning-effort';

const REASONING_OPTIONS: readonly ReasoningSetting[] = ['auto', ...REASONING_EFFORTS];

const REASONING_LABELS: Record<ReasoningSetting, string> = {
    auto: 'Défaut du modèle',
    none: 'Désactivé',
    minimal: 'Minimal',
    low: 'Bas',
    medium: 'Moyen',
    high: 'Élevé',
    xhigh: 'Très élevé',
    max: 'Maximum',
};

export function PresetEditor() {
    const { addNotification, updateNotification } = useNotificationStore();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

    const toast = {
        success: (message: string) => {
            const id = addNotification(message);
            updateNotification(id, 'success', message);
        },
        error: (message: string) => {
            const id = addNotification(message);
            updateNotification(id, 'error', message);
        },
    };

    const {
        presets,
        activePresetId,
        addPreset,
        updatePreset,
        deletePreset,
        setActivePreset,
        initializeDefaultPresets,
    } = useSettingsStore();

    // Ensure defaults exist
    useEffect(() => {
        initializeDefaultPresets();
    }, [initializeDefaultPresets]);

    const activePreset = presets.find((p) => p.id === activePresetId);
    const globals = useSettingsStore();
    const reasoningEffort: ReasoningSetting =
        activePreset?.reasoningEffort ?? globals.reasoningEffort;
    const flex = activePreset?.useFlexTier ?? globals.useFlexTier;
    const setReasoningEffort = (effort: ReasoningSetting) =>
        activePreset?.reasoningEffort !== undefined
            ? updatePreset(activePreset.id, { reasoningEffort: effort })
            : globals.setReasoningEffort(effort);
    const setFlex = () =>
        activePreset?.useFlexTier !== undefined
            ? updatePreset(activePreset.id, { useFlexTier: !flex })
            : globals.setUseFlexTier(!flex);

    const previewKey = `${globals.activeProvider}\0${globals.activeModel}\0${reasoningEffort}`;
    const [reasoningPreview, setReasoningPreview] = useState<{
        key: string;
        info: ModelReasoningInfo | null | undefined;
        resolved: ReasoningEffort | undefined;
    } | null>(null);

    useEffect(() => {
        if (globals.activeProvider === 'openai' || reasoningEffort === 'auto') return;
        let cancelled = false;
        Promise.all([
            getModelReasoningInfo(globals.activeProvider, globals.activeModel),
            resolveReasoningEffort(globals.activeProvider, globals.activeModel, reasoningEffort),
        ]).then(([info, resolved]) => {
            if (!cancelled) {
                setReasoningPreview({ key: previewKey, info, resolved });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [
        globals.activeProvider,
        globals.activeModel,
        globals.nanogptModels,
        reasoningEffort,
        previewKey,
    ]);

    const handleCreatePreset = () => {
        const newPreset: APIPreset = {
            ...DEFAULT_PRESETS[0],
            id: crypto.randomUUID(),
            name: 'Nouveau preset',
            createdAt: new Date(),
            isDefault: false,
        };
        addPreset(newPreset);
        setActivePreset(newPreset.id);
        toast.success('Nouveau preset créé');
    };

    const handleDeletePreset = () => {
        if (!activePresetId) return;
        deletePreset(activePresetId);
        if (presets.length > 1) {
            setActivePreset(presets.find((p) => p.id !== activePresetId)?.id || null);
        } else {
            setActivePreset(null);
        }
        toast.success('Preset supprimé');
    };

    const handleExportJSON = () => {
        if (!activePreset) return;
        const dataStr =
            'data:text/json;charset=utf-8,' +
            encodeURIComponent(JSON.stringify(activePreset, null, 2));
        const downloadAnchorNode = document.createElement('a');
        downloadAnchorNode.setAttribute('href', dataStr);
        downloadAnchorNode.setAttribute(
            'download',
            `${activePreset.name.replace(/\s+/g, '_')}.json`
        );
        document.body.appendChild(downloadAnchorNode);
        downloadAnchorNode.click();
        downloadAnchorNode.remove();
        toast.success('Preset exporté');
    };

    const handleImportJSON = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const json = JSON.parse(e.target?.result as string);

                // Map external JSON format to APIPreset
                // We use a base default preset to ensure all fields exist
                const base = DEFAULT_PRESETS[0];

                const importedPreset: APIPreset = {
                    ...base, // Start with defaults
                    id: crypto.randomUUID(),
                    name: json.name || file.name.replace('.json', '') || 'Preset importé',
                    // Generation
                    temperature: json.temperature ?? base.temperature,
                    maxOutputTokens:
                        json.max_tokens ?? json.maxOutputTokens ?? base.maxOutputTokens, // Common alias
                    maxContextTokens:
                        json.context_length ?? json.maxContextTokens ?? base.maxContextTokens,
                    topP: json.top_p ?? base.topP,
                    topK: json.top_k ?? base.topK,
                    minP: json.min_p ?? base.minP,
                    repetitionPenalty: json.repetition_penalty ?? base.repetitionPenalty,
                    frequencyPenalty: json.frequency_penalty ?? base.frequencyPenalty,
                    presencePenalty: json.presence_penalty ?? base.presencePenalty,
                    stoppingStrings: json.stopping_strings ?? base.stoppingStrings,

                    // Prompt Structure (Mapping requested by user)
                    // main_prompt -> systemPromptTemplate
                    systemPromptTemplate:
                        json.main_prompt ?? json.systemPromptTemplate ?? base.systemPromptTemplate,

                    // jailbreak_prompt -> postHistoryInstructions (Driver/Behavior enforcement)
                    // pre_history_instructions / jailbreak -> mapped to post history instructions based on user feedback that jailbreak is usually "Driver"
                    // But standard logic: "Pre-History" is usually jailbreak. User requested jailbreak -> Post-History?
                    // Wait, user said "Post-History Instructions wasn't imported from my JSON".
                    // And in the request "Here is a preset JSON... jailbreak_prompt".
                    // If user wants jailbreak_prompt to be Post-History, I will map it there.

                    preHistoryInstructions:
                        json.pre_history_instructions ?? base.preHistoryInstructions,
                    postHistoryInstructions:
                        json.jailbreak_prompt ??
                        json.post_history_instructions ??
                        base.postHistoryInstructions,

                    impersonationPrompt:
                        json.impersonation_prompt ??
                        json.impersonationPrompt ??
                        base.impersonationPrompt,
                    assistantPrefill:
                        json.assistant_prefill ?? json.assistantPrefill ?? base.assistantPrefill,

                    // Misc
                    reasoningEffort:
                        parseReasoningSetting(json.reasoning_effort ?? json.reasoningEffort) ??
                        legacyReasoningSetting(json.enable_reasoning ?? json.enableReasoning) ??
                        base.reasoningEffort,
                    useFlexTier:
                        json.use_flex_tier ??
                        json.useFlexTier ??
                        // Presets exported while the toggle was briefly named "batch".
                        json.use_batch_mode ??
                        json.useBatchMode ??
                        base.useFlexTier ??
                        false,

                    createdAt: new Date(),
                    isDefault: false,
                };

                addPreset(importedPreset);
                setActivePreset(importedPreset.id);
                toast.success('Preset importé avec succès');
            } catch (err) {
                console.error('Import failed', err);
                toast.error('Impossible de lire le JSON du preset');
            }
            // Reset input
            if (fileInputRef.current) fileInputRef.current.value = '';
        };
        reader.readAsText(file);
    };

    if (!activePreset) {
        return (
            <div className="flex flex-col items-center justify-center h-full p-8 text-center text-muted-foreground">
                <Sparkles className="h-12 w-12 mb-4 opacity-20" />
                <p>Aucun preset sélectionné.</p>
                <Button onClick={handleCreatePreset} className="mt-4">
                    Créer votre premier preset
                </Button>
            </div>
        );
    }

    const update = (updates: Partial<APIPreset>) => {
        updatePreset(activePreset.id, updates);
    };

    const currentPreview = reasoningPreview?.key === previewKey ? reasoningPreview : null;
    const resolvedEffort =
        globals.activeProvider === 'openai' || reasoningEffort === 'auto'
            ? undefined
            : currentPreview?.resolved;
    const showReasoningBudgetWarning =
        (resolvedEffort === 'high' || resolvedEffort === 'xhigh' || resolvedEffort === 'max') &&
        activePreset.maxOutputTokens < 8192;

    let activeModelReasoningNote: { text: string; warning?: boolean } | null = null;
    if (globals.activeProvider === 'openai') {
        activeModelReasoningNote = { text: 'Inactif avec le fournisseur actuel', warning: true };
    } else if (reasoningEffort === 'auto') {
        activeModelReasoningNote = { text: 'Modèle actif : réglage par défaut du modèle' };
    } else if (currentPreview) {
        if (currentPreview.info === null) {
            activeModelReasoningNote = { text: 'Modèle actif : ne gère pas le raisonnement' };
        } else if (currentPreview.resolved === undefined && currentPreview.info === undefined) {
            activeModelReasoningNote = {
                text: 'Modèle actif : informations indisponibles, « Désactivé » laisse le réglage par défaut du modèle',
            };
        } else if (currentPreview.resolved === undefined) {
            activeModelReasoningNote = {
                text: 'Modèle actif : ne peut pas désactiver sa réflexion, réglage par défaut du modèle',
            };
        } else {
            const adjusted = currentPreview.resolved !== reasoningEffort ? ' (ajusté)' : '';
            activeModelReasoningNote = {
                text: `Modèle actif : ${REASONING_LABELS[currentPreview.resolved]}${adjusted}`,
            };
        }
    }

    return (
        <div className="flex flex-col h-full bg-background no-doc-scroll">
            <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                accept=".json"
                onChange={handleImportJSON}
            />

            {/* Header */}
            <div className="flex flex-wrap items-center justify-between p-4 border-b shrink-0 gap-3">
                <div className="flex flex-wrap items-center gap-1 sm:gap-3 flex-1 min-w-0">
                    <h3 className="font-medium truncate">{activePreset.name}</h3>

                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={handleCreatePreset}
                        title="Nouveau preset"
                    >
                        <Plus className="h-4 w-4" />
                    </Button>

                    <div className="w-px h-6 bg-border/50 mx-1" />

                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => fileInputRef.current?.click()}
                        title="Importer un JSON"
                    >
                        <Upload className="h-4 w-4" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={handleExportJSON}
                        title="Exporter en JSON"
                    >
                        <Download className="h-4 w-4" />
                    </Button>
                </div>

                {!activePreset.isDefault && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setConfirmDeleteOpen(true)}
                        className="text-destructive hover:text-destructive hover:bg-destructive/10"
                        title="Supprimer le preset"
                    >
                        <Trash2 className="h-4 w-4" />
                    </Button>
                )}
            </div>

            {/* Main Content */}
            <div className="min-w-0">
                <div className="p-1 space-y-6 max-w-3xl mx-auto pb-20">
                    {/* Basic Info */}
                    <div className="grid gap-4 p-4">
                        <div className="grid gap-2">
                            <Label>Nom du preset</Label>
                            <Input
                                value={activePreset.name}
                                onChange={(e) => update({ name: e.target.value })}
                                disabled={activePreset.isDefault}
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label>Description</Label>
                            <Input
                                value={activePreset.description || ''}
                                onChange={(e) => update({ description: e.target.value })}
                                placeholder="Courte description…"
                            />
                        </div>
                    </div>

                    <div className="space-y-3">
                        {/* --- Prompt Tab --- */}
                        <details className="border rounded-lg p-4 space-y-6">
                            <summary className="font-medium cursor-pointer">Instructions</summary>
                            <div className="space-y-2">
                                <Label>Instructions pré-historique (note système)</Label>
                                <p className="text-xs text-muted-foreground">
                                    Insérées avant l&apos;historique du chat.
                                </p>
                                <Textarea
                                    value={activePreset.preHistoryInstructions || ''}
                                    onChange={(e) =>
                                        update({ preHistoryInstructions: e.target.value })
                                    }
                                    className="min-h-[100px] font-mono text-sm"
                                    placeholder="[System note: ...]"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label className="flex justify-between">
                                    Template de system prompt
                                    <Button
                                        variant="link"
                                        className="h-auto p-0 text-xs"
                                        onClick={() =>
                                            update({
                                                systemPromptTemplate:
                                                    DEFAULT_SYSTEM_PROMPT_TEMPLATE,
                                            })
                                        }
                                    >
                                        Rétablir le défaut
                                    </Button>
                                </Label>
                                <p className="text-xs text-muted-foreground">
                                    La carte (description, personnalité, scénario) est ajoutée
                                    automatiquement ; les placeholders servent seulement à choisir
                                    leur position : {'{{character_description}}'},{' '}
                                    {'{{character_personality}}'}, {'{{scenario}}'},{' '}
                                    {'{{lorebook}}'}.
                                </p>
                                <Textarea
                                    value={activePreset.systemPromptTemplate}
                                    onChange={(e) =>
                                        update({ systemPromptTemplate: e.target.value })
                                    }
                                    className="min-h-[200px] font-mono text-sm"
                                    placeholder="Le prompt principal…"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label>Instructions post-historique</Label>
                                <p className="text-xs text-muted-foreground">
                                    Ajoutées à la fin du prompt (Driver).
                                </p>
                                <Textarea
                                    value={activePreset.postHistoryInstructions || ''}
                                    onChange={(e) =>
                                        update({ postHistoryInstructions: e.target.value })
                                    }
                                    className="min-h-[100px] font-mono text-sm"
                                    placeholder="Consignes pour la prochaine réponse…"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label>Prompt d&apos;impersonation</Label>
                                <p className="text-xs text-muted-foreground">
                                    Utilisé pour générer un message du joueur (icône robot).
                                </p>
                                <Textarea
                                    value={activePreset.impersonationPrompt || ''}
                                    onChange={(e) =>
                                        update({ impersonationPrompt: e.target.value })
                                    }
                                    className="min-h-[80px] font-mono text-sm"
                                    placeholder="[Write the next message from {{user}}'s perspective...]"
                                />
                            </div>
                        </details>

                        {/* --- Generation Tab --- */}
                        <details className="border rounded-lg p-4 space-y-8" open>
                            <summary className="font-medium cursor-pointer">Génération</summary>
                            <div className="space-y-4">
                                <Label>
                                    Température : {activePreset.temperature ?? globals.temperature}{' '}
                                    ·{' '}
                                    {activePreset.temperature !== undefined
                                        ? 'ce preset'
                                        : 'réglage global'}
                                </Label>
                                <Input
                                    type="number"
                                    value={activePreset.temperature ?? globals.temperature}
                                    onChange={(e) =>
                                        activePreset.temperature !== undefined
                                            ? update({ temperature: parseFloat(e.target.value) })
                                            : globals.setTemperature(parseFloat(e.target.value))
                                    }
                                    step={0.01}
                                    min={0}
                                    max={2}
                                />
                                <p className="text-xs text-muted-foreground">
                                    Créativité vs logique. Plus haut = plus créatif/aléatoire.
                                </p>
                            </div>

                            <div className="grid grid-cols-2 gap-8">
                                <div className="space-y-4">
                                    <Label>Tokens de sortie max</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.maxOutputTokens}
                                        onChange={(e) =>
                                            update({ maxOutputTokens: parseInt(e.target.value) })
                                        }
                                        min={100}
                                        step={100}
                                    />
                                </div>
                                <div className="space-y-4">
                                    <Label>Taille du contexte</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.maxContextTokens}
                                        onChange={(e) =>
                                            update({ maxContextTokens: parseInt(e.target.value) })
                                        }
                                        min={2048}
                                        step={1024}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-6">
                                <div className="space-y-3">
                                    <Label>Top P</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.topP}
                                        onChange={(e) =>
                                            update({ topP: parseFloat(e.target.value) })
                                        }
                                        step={0.01}
                                        min={0}
                                        max={1}
                                    />
                                </div>
                                <div className="space-y-3">
                                    <Label>Top K</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.topK}
                                        onChange={(e) => update({ topK: parseInt(e.target.value) })}
                                        step={1}
                                        min={0}
                                    />
                                </div>
                                <div className="space-y-3">
                                    <Label>Min P</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.minP || 0}
                                        onChange={(e) =>
                                            update({ minP: parseFloat(e.target.value) })
                                        }
                                        step={0.01}
                                        min={0}
                                        max={1}
                                    />
                                    {(activePreset.minP ?? 0) > 0.3 && (
                                        <p className="text-xs text-amber-500">
                                            ⚠️ Min P élevé : proche d&apos;un décodage glouton, tue
                                            la variété et donne des réponses répétitives. Valeur
                                            usuelle 0–0.1 (1 = quasi déterministe).
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-4 border-t pt-4">
                                <Label>Pénalités</Label>
                                <div className="grid grid-cols-1 gap-6">
                                    <div className="space-y-3">
                                        <div className="flex justify-between">
                                            <span className="text-sm">Pénalité de répétition</span>
                                        </div>
                                        <Input
                                            type="number"
                                            value={activePreset.repetitionPenalty}
                                            onChange={(e) =>
                                                update({
                                                    repetitionPenalty: parseFloat(e.target.value),
                                                })
                                            }
                                            step={0.01}
                                            min={0}
                                        />
                                        {activePreset.repetitionPenalty < 1 && (
                                            <p className="text-xs text-amber-500">
                                                ⚠️ Sous 1.0, la repetition penalty{' '}
                                                <em>encourage</em> la répétition (le neutre est
                                                1.0). Pour pénaliser les redites, vise ~1.05–1.15.
                                            </p>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-3">
                                            <Label>Fréquence</Label>
                                            <Input
                                                type="number"
                                                value={activePreset.frequencyPenalty}
                                                onChange={(e) =>
                                                    update({
                                                        frequencyPenalty: parseFloat(
                                                            e.target.value
                                                        ),
                                                    })
                                                }
                                                step={0.1}
                                            />
                                        </div>
                                        <div className="space-y-3">
                                            <Label>Présence</Label>
                                            <Input
                                                type="number"
                                                value={activePreset.presencePenalty}
                                                onChange={(e) =>
                                                    update({
                                                        presencePenalty: parseFloat(e.target.value),
                                                    })
                                                }
                                                step={0.1}
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </details>

                        {/* --- Lorebook Tab --- */}
                        <details className="border rounded-lg p-4 space-y-6">
                            <summary className="font-medium cursor-pointer">Lorebook</summary>
                            <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <Label>Utiliser les lorebooks</Label>
                                        <p className="text-xs text-muted-foreground">
                                            Active l&apos;injection dynamique de contexte
                                        </p>
                                    </div>
                                    <Button
                                        variant={activePreset.useLorebooks ? 'default' : 'outline'}
                                        onClick={() =>
                                            update({ useLorebooks: !activePreset.useLorebooks })
                                        }
                                    >
                                        {activePreset.useLorebooks ? 'Activé' : 'Désactivé'}
                                    </Button>
                                </div>

                                <div className="space-y-4 pt-4">
                                    <Label>Profondeur de scan</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.lorebookScanDepth || 2}
                                        onChange={(e) =>
                                            update({ lorebookScanDepth: parseInt(e.target.value) })
                                        }
                                        min={1}
                                        step={1}
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        Nombre de messages récents scannés pour les mots-clés.
                                    </p>
                                </div>

                                <div className="space-y-4">
                                    <Label>Budget de tokens</Label>
                                    <Input
                                        type="number"
                                        value={activePreset.lorebookTokenBudget || 500}
                                        onChange={(e) =>
                                            update({
                                                lorebookTokenBudget: parseInt(e.target.value),
                                            })
                                        }
                                        min={100}
                                        step={100}
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        Tokens max alloués aux entrées de lorebook.
                                    </p>
                                </div>

                                <div className="flex items-center justify-between p-2 border rounded">
                                    <Label>Scan récursif</Label>
                                    <Button
                                        size="sm"
                                        variant={
                                            activePreset.lorebookRecursiveScanning
                                                ? 'default'
                                                : 'secondary'
                                        }
                                        onClick={() =>
                                            update({
                                                lorebookRecursiveScanning:
                                                    !activePreset.lorebookRecursiveScanning,
                                            })
                                        }
                                    >
                                        {activePreset.lorebookRecursiveScanning ? 'On' : 'Off'}
                                    </Button>
                                </div>
                            </div>
                        </details>

                        {/* --- Advanced Tab --- */}
                        <details className="border rounded-lg p-4 space-y-6">
                            <summary className="font-medium cursor-pointer">
                                Options avancées
                            </summary>
                            <p className="text-sm text-muted-foreground">
                                Raisonnement : {REASONING_LABELS[reasoningEffort]} · source :{' '}
                                {activePreset.reasoningEffort !== undefined
                                    ? 'ce preset'
                                    : 'réglage global'}
                                . Flex : {flex ? 'activé' : 'désactivé'} · source :{' '}
                                {activePreset.useFlexTier !== undefined
                                    ? 'ce preset'
                                    : 'réglage global'}
                                .
                            </p>
                            <div className="space-y-4">
                                <Label>Interrupteurs</Label>

                                <div className="flex items-center justify-between gap-3 p-2 border rounded">
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium">
                                            Niveau de raisonnement
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            Temps de réflexion du modèle avant sa réponse
                                            (OpenRouter et NanoGPT). Si le modèle n’accepte pas ce
                                            niveau, le plus proche est utilisé.
                                            {activeModelReasoningNote && (
                                                <span
                                                    className={`block ${
                                                        activeModelReasoningNote.warning
                                                            ? 'text-yellow-500'
                                                            : ''
                                                    }`}
                                                >
                                                    {activeModelReasoningNote.text}
                                                </span>
                                            )}
                                            {showReasoningBudgetWarning && (
                                                <span className="block text-yellow-500">
                                                    À ce niveau, la réflexion peut consommer
                                                    l’essentiel des {activePreset.maxOutputTokens}{' '}
                                                    tokens de sortie et couper la réponse. Prévoyez
                                                    au moins 8192 tokens de sortie.
                                                </span>
                                            )}
                                        </p>
                                    </div>
                                    <select
                                        aria-label="Niveau de raisonnement"
                                        value={reasoningEffort}
                                        onChange={(e) =>
                                            setReasoningEffort(e.target.value as ReasoningSetting)
                                        }
                                        className="h-8 rounded-md border border-input bg-background px-2 text-sm shrink-0"
                                    >
                                        {REASONING_OPTIONS.map((option) => (
                                            <option key={option} value={option}>
                                                {REASONING_LABELS[option]}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="flex items-center justify-between p-2 border rounded">
                                    <div>
                                        <p className="text-sm font-medium">
                                            Palier Flex OpenRouter
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            Route les requêtes via le palier flexible (tarif réduit)
                                            d&apos;OpenRouter quand il est disponible.
                                            {globals.activeProvider !== 'openrouter' && (
                                                <span className="block text-yellow-500">
                                                    Inactif avec le fournisseur actuel : ce réglage
                                                    ne s’applique qu’à OpenRouter.
                                                </span>
                                            )}
                                        </p>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant={flex ? 'default' : 'secondary'}
                                        onClick={setFlex}
                                    >
                                        {flex
                                            ? globals.activeProvider === 'openrouter'
                                                ? 'On'
                                                : 'On · inactif'
                                            : 'Off'}
                                    </Button>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <Label>Préremplissage assistant</Label>
                                <p className="text-xs text-muted-foreground">
                                    Envoyé au modèle en dernier message, jamais affiché dans la
                                    réponse.
                                </p>
                                <Textarea
                                    value={activePreset.assistantPrefill || ''}
                                    onChange={(e) => update({ assistantPrefill: e.target.value })}
                                    className="min-h-[80px] font-mono text-sm"
                                    placeholder="Commencer la réponse par…"
                                />
                            </div>
                        </details>
                    </div>
                </div>
            </div>

            <ConfirmDialog
                open={confirmDeleteOpen}
                onOpenChange={setConfirmDeleteOpen}
                title={`Supprimer le preset ${activePreset.name} ?`}
                description="Cette action est irréversible."
                confirmLabel="Supprimer"
                destructive
                onConfirm={handleDeletePreset}
            />
        </div>
    );
}
