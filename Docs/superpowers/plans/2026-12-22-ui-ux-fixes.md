# Plan — corrections UI/UX de décembre 2026 (NexusAI)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** corriger tous les points relevés pendant la revue UI/UX du 22/12/2026, en commençant par le plantage et les pertes de données, puis le choix du modèle et de l'effort en 2 touches.

**Architecture :** six lots livrables un par un, **dans l'ordre et jamais en parallèle** : ils touchent les mêmes fichiers (`page.tsx`, `PresetEditor`, `MemoryPanel`, `PersonaSelector`). Une branche par lot, publiable dès qu'il est validé. La logique va dans de petites fonctions pures testées par Vitest ; les composants React restent minces et se vérifient dans le navigateur en 393×740. Aucune migration : `DB_VERSION` reste à 10 et `SETTINGS_VERSION` à 4, les nouveaux champs sont facultatifs.

**Tech :** Next.js 16, React 19, TypeScript, zustand, IndexedDB (`idb`), Radix, Tailwind, Vitest.

**Spec :** la section « Contexte » ci-dessous, qui reprend tous les constats de la revue.

## Contexte

L'utilisateur joue uniquement sur iPhone (Safari, app ajoutée à l'écran d'accueil). Sa plainte de départ : trop d'étapes pour changer de modèle et d'effort. La revue a mesuré, avec des données fictives :

| Sujet                          | Constat                                                                                                                                                                        | Lot |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| Persona                        | vider le champ « Nom » fait planter toute l'app                                                                                                                                | A   |
| Mode immersif                  | la zone de saisie cache environ 150 px du dernier message ; « Quitter » recouvre le champ                                                                                      | A   |
| Suppressions sans confirmation | lorebook (liste), casting canon, preset, **résumés de la Mémoire**                                                                                                             | A   |
| Édition de personnage          | fermer jette le texte sans prévenir                                                                                                                                            | A   |
| « Rédiger pour moi »           | un échec ne s'affiche pas                                                                                                                                                      | A   |
| Réglages chiffrés              | vider un champ enregistre une valeur vide                                                                                                                                      | A   |
| Modèle                         | 4 touches et ~44 écrans de défilement avec 300 modèles NanoGPT                                                                                                                 | B   |
| Effort                         | 9 touches ; Réglages inaccessibles depuis une discussion                                                                                                                       | B   |
| Défilement                     | ramené en bas à moins de 400 px ; message envoyé parfois invisible ; pas de bouton « aller en bas »                                                                            | C   |
| Texte de l'IA                  | `*` visibles ; `« »` et `“ ”` affichés comme narration                                                                                                                         | C   |
| Édition de message             | Enregistrer/Annuler hors écran ; restes d'anglais                                                                                                                              | C   |
| Génération                     | trois points immobiles ; erreurs brutes en anglais, 3 s, sur la zone de saisie                                                                                                 | C   |
| Discussions                    | toutes au même nom ; ni renommer, ni supprimer, ni extrait                                                                                                                     | D   |
| Branches                       | tous les messages depuis le premier, par 80                                                                                                                                    | D   |
| Mémoire                        | 19 résumés = 13 écrans ; libellés en 9 px ; « Analyser mon style » muet si rien ou échec                                                                                       | E   |
| Dossiers                       | impossible de sortir un personnage d'un dossier en le glissant ; pas de défilement automatique, donc dossier hors écran inatteignable ; nouveau dossier seulement via la fiche | E   |
| Finitions                      | page de scène vide, relations trop hautes et en double, contraste, vocabulaire, catalogue, premier lancement, import, avatars                                                  | F   |

## Global Constraints

- Textes d'interface en français, prompts aux modèles en anglais.
- Jamais de `getAll` sur un store entier. Aucun store supprimé. Les restaurations restent additives.
- `loadConversations` reste un spread. Toute écriture partielle d'une conversation passe par `patchConversation`.
- Aucune nouvelle dépendance. `@types/minimatch` reste. Dépôt en CRLF.
- Aucun appel direct à un fournisseur depuis un composant.
- Vitest n'inclut que `src/**/__tests__/**/*.test.ts`, sans DOM : on teste les fonctions pures et les stores, pas le rendu.
- Cibles tactiles ≥ 44 px, texte utile ≥ 11 px.
- **Par tâche :** test qui échoue → code → `npm run type-check && npm run lint && npm test` → commit.
- **Par lot :** en plus `npm run format:write && npm run format:check && npm run build`, puis vérification à l'écran.
- **Git :** une branche par lot depuis `main` à jour ; `git fetch` et merge de `origin/main` avant d'avancer `main` ; commits terminés par `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>` ; **aucun push sans accord explicite**.

**Exécution :** selon l'habitude du projet, Neon code chaque lot à partir d'un brief et Claude relit le diff, relance les contrôles, corrige et merge en local.

## Review Focus

1. **Suppression d'une discussion pendant une génération :** ni le flux, ni une réponse encore en préparation ne doit recréer de message (test D1).
2. **Texte de l'IA inhabituel :** `*` ou guillemet pas encore fermé, séparateur `***`, liste `* item`, `2 * 3`, guillemets imbriqués : rien ne disparaît sauf les marqueurs (test C2).
3. **Favori ou modèle actif disparu de l'abonnement NanoGPT :** masqué de la liste rapide, mais le bouton affiche encore l'identifiant du modèle actif (test B1).
4. **Changer de branche dans une longue discussion :** la suite de la variante choisie doit s'afficher, pas s'arrêter à cette variante (test D3). Les anciennes discussions sans extrait ni `parentId` s'ouvrent toujours (tests D2, D3).
5. **Long RP :** un résumé supprimé au milieu n'est jamais recréé par l'app ; la confirmation doit le dire (A3), et replier les résumés ne change rien à ce qui est envoyé au modèle (E1).

---

## Lot A — Plantage et données (M)

- [ ] Avant de commencer : copier ce plan dans `Docs/superpowers/plans/2026-12-22-ui-ux-fixes.md`.

### Task A1 : persona sans plantage

**Files :** Create `src/lib/display-initial.ts`, `src/app/error.tsx`. Modify `src/components/chat/PersonaSelector.tsx` (lignes 166, 291, 355, `handleSave`). Test `src/lib/__tests__/display-initial.test.ts`.

**Produces :** `displayInitial(name: string | null | undefined, fallback?: string): string` (défaut `'?'`).

- [ ] Test : `'akira' → 'A'`, `'' → '?'`, `'   ' → '?'`, `undefined → '?'`, `'🦊 Renard' → '🦊'` (pas de demi-emoji).
- [ ] Remplacer les trois `[0].toUpperCase()`.
- [ ] `handleSave` : si le nom est vide, remettre le nom enregistré et sauver quand même les autres champs (aujourd'hui la biographie est perdue). Ne notifier que si une valeur a changé.
- [ ] `error.tsx` : « L'affichage a rencontré un problème. Vos données enregistrées sont conservées. » + bouton « Recharger ».

### Task A2 : mode immersif sans recouvrement

**Files :** Modify `src/app/chat/page.tsx` (zone de saisie).

- [ ] Remplacer `absolute bottom-4 left-4 right-4` par un bloc dans le flux (`mx-2 mb-2 rounded-2xl`, plus la marge `env(safe-area-inset-bottom)`). La liste des messages se réduit d'autant.
- [ ] Mettre « Quitter le mode immersif » dans une ligne au-dessus du champ, alignée à droite, plus en position absolue.
- [ ] Écran : tout en bas, « Régénérer » et la bannière d'erreur sont entièrement visibles au-dessus de la zone de saisie.

### Task A3 : confirmer les suppressions

**Files :** Modify `LorebookEditor.tsx`, `CanonEditor.tsx`, `PresetEditor.tsx`, `MemoryPanel.tsx`. Réutiliser `src/components/ui/confirm-dialog.tsx` (`destructive`).

- [ ] Lorebook : la corbeille de la liste ouvre la confirmation. Une seule confirmation pour la liste et le détail. Garder l'**entrée** visée et retrouver son index au moment de confirmer (l'extraction de fond peut modifier `worldEntries` entre-temps) : même objet, sinon même titre et même contenu. Introuvable : ne rien supprimer et prévenir « Cette entrée vient de changer. Réessayez. »
- [ ] Canon : « Supprimer la fiche de {nom} ? » / « Cette fiche est partagée par toutes vos cartes de l'œuvre « {œuvre} ». »
- [ ] Preset : « Supprimer le preset {nom} ? »
- [ ] Résumé, texte selon le niveau : Fragment déjà repris par une Section (`childIds`) → « La section qui le contient est conservée. » ; Fragment seul → « Ce passage ne sera probablement pas résumé à nouveau : l'IA pourrait l'oublier. » ; Section et Arc → « Les résumés plus détaillés sont conservés ; celui-ci pourra être recréé automatiquement. » Avertir en plus si `isManuallyEdited`.
- [ ] Une suppression qui échoue affiche `notifyWriteError`.

### Task A4 : édition de personnage protégée

**Files :** Create `src/lib/form-dirty.ts`. Modify `CharacterEditor.tsx`. Test `form-dirty.test.ts`.

**Produces :** `isFormDirty<T extends Record<string, string>>(initial: T, current: T): boolean`.

- [ ] Test : identique → `false` ; une valeur changée → `true` ; changée puis remise → `false`.
- [ ] Croix, « Annuler », Échap et toucher à l'extérieur passent par `requestClose()` : si modifié, confirmation « Quitter sans enregistrer ? » (« Continuer l'édition » / « Quitter »).
- [ ] L'effet de remplissage dépend de `[character?.id, isOpen]` et non de l'objet `character` : d'après le code, une mise à jour de fond de la carte efface la saisie en cours. Justifier l'exception `react-hooks/exhaustive-deps` par un commentaire.
- [ ] `handleSave` : ajouter un `catch` qui prévient et garde la fiche ouverte.

### Task A5 : échec visible et champs chiffrés

**Files :** Create `src/lib/number-input.ts`, `src/components/ui/number-field.tsx`. Modify `useChatGeneration.ts` (~1140), `PresetEditor.tsx`, `RelationshipPanel.tsx`, `LorebookEditor.tsx`, `api-notification.tsx`. Test `number-input.test.ts`.

**Produces :** `parseNumberInput(raw: string, o: { min?: number; max?: number; integer?: boolean }): number | null` ; `<NumberField value onCommit min max step integer />` avec texte local.

- [ ] Test : `'' → null`, `'abc' → null`, `'0,8' → 0.8`, `'5'` avec `max: 2` → `null`, `'12.7'` entier → `null`.
- [ ] `NumberField` enregistre seulement une valeur valide et revient à la dernière valeur valide à la sortie du champ. Remplacer tous les `type="number"` de `PresetEditor`, plus ceux des relations et du lorebook, où vider le champ enregistre 0 (une relation remise à 0 change ce que l'IA lit). Clavier `decimal`, sauf si `min < 0` : ce clavier iPhone n'a pas de signe moins.
- [ ] Notifications visibles par-dessus les fenêtres : `APINotificationToast` est rendu dans `.mobile-app` (`position: fixed`), donc **sous** toute fenêtre ouverte, quel que soit son `z-index`. Le rendre dans `document.body` (`createPortal`), `z-[100]`, `pointer-events-none`. Sans cela, les échecs signalés en A3 et A4 restent cachés.
- [ ] `impersonate` : dans le `catch` (hors `AbortError`), appeler `notifyError('Rédaction impossible', …)`. Une réponse vide prévient aussi.

---

## Lot B — Modèle et effort en 2 touches (M)

### Task B1 : favoris, récents et groupes

**Files :** Create `src/lib/model-list.ts`. Modify `src/stores/settings-store.ts`. Tests `model-list.test.ts`, `settings-migration.test.ts`.

**Produces :**

- `type ModelRef = { provider: Provider; modelId: string }`
- Store : `favoriteModels: ModelRef[]` et `recentModels: ModelRef[]` (défaut `[]`), `selectModel(ref)`, `toggleFavoriteModel(ref)`. `selectModel` pose fournisseur et modèle ensemble et garde 5 récents.
- `buildQuickModels(o: { all: CustomModel[]; favorites: ModelRef[]; recents: ModelRef[]; custom: CustomModel[]; active: ModelRef; limit?: number }): CustomModel[]` : favoris, puis récents, puis modèles perso, sans doublon, 8 au plus, l'actif toujours présent s'il existe encore.
- `groupModels(o: { all; custom; favorites; query }): { id: string; title: string; models: CustomModel[]; collapsed: boolean }[]`, dans l'ordre Favoris → Mes modèles → OpenRouter gratuits → OpenRouter premium → NanoGPT (replié sans recherche). Un modèle (fournisseur + identifiant) n'apparaît qu'une fois, dans le premier groupe qui le contient.
- `modelLabel(active: ModelRef, all: CustomModel[]): string` (repli : `modelId`).

- [ ] Tests :
    - même `modelId` chez deux fournisseurs = deux modèles distincts ;
    - sans favori ni récent, un modèle perso apparaît dans la liste rapide ;
    - un favori disparu est ignoré ; `modelLabel` renvoie alors l'identifiant ;
    - 300 modèles NanoGPT : groupe replié ; avec `query`, déplié et filtré ;
    - un état v4 enregistré sans les nouveaux champs se charge avec `[]`.
- [ ] Remplacer partout le couple `setActiveProvider` + `setActiveModel` de `ModelSelector` par `selectModel`.
- [ ] `SettingsPanel.tsx:205` : enregistrer une clé change le fournisseur actif **sans changer le modèle** (un modèle OpenRouter part alors chez NanoGPT). Ne basculer que si le fournisseur actuel n'a pas de clé.

### Task B2 : contrôle d'effort partagé

**Files :** Create `src/hooks/useReasoningEffort.ts`, `src/components/settings/ReasoningEffortControl.tsx`. Modify `src/lib/ai/reasoning-effort.ts`, `PresetEditor.tsx`. Test `reasoning-effort.test.ts`.

**Produces :**

- `effortOptions(info: ModelReasoningInfo | null | undefined, current: ReasoningSetting): ReasoningSetting[]` : `auto`, puis chaque niveau `e` pour lequel `clampReasoningEffort(e, info) === e`, puis le réglage actuel s'il manque. Une seule règle, celle de l'envoi : on ne propose donc jamais « Aucun » quand l'app ne l'enverrait pas (infos inconnues, ou modèle qui ne dit pas si la réflexion se coupe).
- `useReasoningEffort()` → `{ value, setValue, source: 'preset' | 'global', options, note, resolved }`, extrait tel quel de `PresetEditor` (libellés, note, écriture dans le preset s'il fixe l'effort, sinon réglage global). Il charge aussi les infos du modèle quand la valeur est `auto`.

- [ ] Tests de `effortOptions` : `undefined` → tout sauf `none` ; `null` → `['auto']` ; `efforts: ['low','high']` → `auto, low, high` ; `mandatory: false` sans liste → `none` proposé ; réglage actuel refusé par le modèle → encore présent.
- [ ] `PresetEditor` utilise le hook ; ses libellés, sa note et ses écritures ne changent pas.

### Task B3 : panneau IA

**Files :** Create `src/components/chat/AiSheet.tsx`. Modify `ChatToolbar.tsx`, `ModelSelector.tsx` (peut s'ouvrir depuis l'extérieur : `open`, `onOpenChange`, `trigger?`), `ChatHeader.tsx`, `page.tsx`.

- [ ] Le bouton « IA » affiche `Gemini 3.8 Flash · Élevé` (sans suffixe si « Défaut du modèle ») ; `aria-label="Modèle et effort"`. Seul le nom du modèle se tronque, jamais l'effort, même avec les deux badges de quota affichés.
- [ ] `AiSheet` (classe `mobile-picker`), de haut en bas : effort en boutons, liste rapide avec étoile, « Tous les modèles… », preset.
- [ ] Toucher un modèle **ou** un effort l'applique et ferme le panneau.
- [ ] `ModelSelector` affiche `groupModels`, une étoile par ligne (≥ 44 px) et s'ouvre sur le modèle actif. NanoGPT s'ouvre d'une touche : « NanoGPT (300) » ; il est déjà ouvert si le modèle actif s'y trouve. « Tous les modèles… » ferme `AiSheet` avant d'ouvrir la liste (pas deux fenêtres empilées).
- [ ] `globals.css`, `.mobile-picker` : `bottom: max(0px, calc(100dvh - var(--visible-top, 0px) - var(--visible-height, 100dvh)))` au lieu de `0`. Sinon le clavier de l'iPhone peut couvrir le bas du panneau (recherche de modèle, puis champs ajoutés en D2 et E3). À confirmer sur l'iPhone.
- [ ] Menu ⋮ de la discussion : ajouter « Réglages » et « Mode immersif ».
- [ ] Sans clé : le texte du champ devient « Ajoutez une clé API pour écrire » et un bouton « Ajouter une clé » ouvre Réglages → Connexions.
- [ ] Écran, avec 300 modèles NanoGPT : modèle perso en 2 touches sans défilement, effort en 2 touches.

---

## Lot C — Lecture et écriture (M)

### Task C1 : défilement

**Files :** Create `src/lib/stick-to-bottom.ts`. Modify `page.tsx` (~335-351). Test `stick-to-bottom.test.ts`.

**Produces :** `nextStick(prev: boolean, e: { scrollTop: number; lastScrollTop: number; distance: number }): boolean` . Dans cet ordre : on remonte (`scrollTop < lastScrollTop`) et `distance > 1` → `false` ; `distance < 40` → `true` ; sinon `prev`.

Le geste passe avant la distance : le texte arrive environ 20 fois par seconde, donc un doigt qui remonte lentement serait sinon ramené en bas à chaque morceau.

- [ ] Tests : remonter de **10 px** → `false` ; le texte grandit sans geste → reste `true` ; redescendre près du bas → `true` ; fin du rebond iOS (`distance` ≤ 0) → garde `true` ; le contenu raccourcit (`distance` 0) → garde `true`.
- [ ] Un `ref` remplace le seuil de 400 px. Envoyer un message ou changer de discussion le remet à `true`. Garder le saut à l'ouverture (`useLayoutEffect`) et l'arrêt pendant une édition (`[data-message-editor]`).
- [ ] Un `ResizeObserver` sur la zone de messages garde le bas visible quand elle rétrécit (clavier, texte saisi sur plusieurs lignes), seulement si le `ref` est `true` et hors édition.
- [ ] Bouton rond « Aller en bas » au-dessus de la zone de saisie quand on n'est plus en bas.

### Task C2 : astérisques et guillemets

**Files :** Create `src/lib/rp-text.ts`. Modify `ChatFormatter.tsx` (branche IA seulement). Test `rp-text.test.ts`.

**Produces :** `parseRpLine(line: string): { text: string; kind: 'dialogue' | 'narration'; strong: boolean; emphasis: boolean }[]`.

Règles : dialogue entre `"…"`, `“…”`, `« … »`, ou ligne commençant par `— `. `**` bascule le gras, `*` bascule l'emphase ; les deux sont retirés. Un `*` entouré d'espaces ou suivi d'une espace en début de ligne reste. Une ligne faite uniquement de `*`, `-` ou `_` (séparateur de scène) est rendue telle quelle. Un dialogue ne se ferme que par le guillemet qui correspond à son ouverture. Un guillemet non fermé ouvre un dialogue jusqu'à la fin de la ligne.

- [ ] Tests : `*Hana sourit.* "Viens."` → narration + dialogue, sans `*` ; `« Bonjour »` et `“Bonjour”` → dialogue ; `"C'est *vraiment* loin"` → dialogue avec emphase ; `2 * 3`, `* item` et `***` intacts ; `« Il a dit "oui" hier »` → un seul dialogue ; `*Elle avance` sans fermeture → narration sans `*` ; `**Attention**` → gras ; la concaténation des `text` redonne la ligne sans ses marqueurs.

### Task C3 : édition d'un message

**Files :** Modify `ChatBubble.tsx`.

- [ ] Placer les boutons juste sous le champ, **avant** l'aperçu : un long aperçu pousserait sinon les boutons, puis le champ, hors écran à chaque lettre tapée.
- [ ] `revealEditor` mesure le bloc champ + boutons et aligne son bas sur le bas visible. `resizeEditor` réserve la hauteur des boutons : hauteur max = `min(320, hauteur visible − hauteur des boutons − marges)`, au moins 96 px. Aujourd'hui, 65 % de la zone + les boutons dépassent quand le clavier est ouvert.
- [ ] Traduire : Enregistrer, Annuler, Réessayer, Aperçu, Masquer l'aperçu, « Écrivez votre message… », « Réflexion », « Afficher ou masquer la réflexion ».
- [ ] Écran : sur un long message, les deux boutons sont visibles à l'ouverture.

### Task C4 : attente et erreurs

**Files :** Create `src/lib/api-error.ts`, `src/components/chat/ThinkingIndicator.tsx`. Modify `ChatBubble.tsx`, `page.tsx`, `api-notification.tsx`. Tests `api-error.test.ts`, `write-error-notice.test.ts`.

**Produces :** `describeApiError(raw: string): { title: string; hint: string; detail: string }` ; `<ThinkingIndicator hasThought />`.

- [ ] Tests, sur le texte brut : clé invalide / 401 → « Clé API refusée » ; crédits / 402 → « Crédits insuffisants » ; `Rate limit exceeded` / 429 → « Trop de demandes » ; `Failed to fetch` et `Load failed` (Safari) → « Connexion perdue » ; dépassement de contexte → « Discussion trop longue pour ce modèle » ; 5xx → « Fournisseur indisponible » ; inconnu → « Le fournisseur a renvoyé une erreur » avec le détail intact. Un code n'est reconnu qu'en **début** de texte (`429 …`) ou après `API Error:`, jamais au milieu (`max 500 tokens` n'est pas une erreur 500).
- [ ] Traduire à l'affichage : le texte enregistré ne change pas, donc les anciennes erreurs en profitent. Le détail d'origine reste dépliable.
- [ ] Indicateur : « En attente du modèle… 0:12 », puis « Réflexion… 0:12 » dès qu'une pensée arrive (`formatElapsed` de `batch-client.ts`). Seulement pour la réponse en cours (nouvelle prop `generating`) ; un message vide ancien affiche « Réponse vide ».
- [ ] Notifications : en haut de l'écran sur téléphone (sous l'encoche), 6 s pour une erreur, 3 s pour un succès. `notifyError` affiche le titre **et** le détail (aujourd'hui le titre est perdu).

---

## Lot D — Discussions et branches (M)

### Task D1 : renommer et supprimer

**Files :** Modify `src/stores/chat-store.ts`. Test `src/stores/__tests__/conversation-manage.test.ts`.

**Produces :** `renameConversation(id: string, title: string): Promise<void>` ; `removeConversation(id: string): Promise<void>`.

- [ ] Renommer : `queueConversationWrite` + `patchConversation(id, { title })`, sans toucher `updatedAt` ; titre vide refusé.
- [ ] Supprimer, dans cet ordre : retirer du store (et les messages si active) → attendre les écritures en cours (`metadataWrites`, `pendingConversationMessages`) → `deleteConversation` de `db.ts` → retirer `nexusai_active_conv_{characterId}` si elle pointait dessus. En cas d'échec : recharger la liste et relancer l'erreur.
- [ ] Garder la liste des discussions supprimées pendant la session ; `addMessage` les ignore et `loadConversations` les filtre (une lecture déjà lancée pourrait sinon les réafficher). Sans cela, une réponse encore en préparation au moment de la suppression est écrite quand même et reste orpheline dans la base. Si la suppression échoue, retirer l'identifiant de la liste. Nettoyer aussi `localFields`.
- [ ] Discussion ouverte supprimée : la plus récente s'ouvre. Si c'était la dernière, fermer la liste et revenir à la bibliothèque sur téléphone (sur ordinateur, l'app en recrée une : comportement actuel de `initConversation`).
- [ ] Tests : messages, résumés et `sceneBeats` partis, l'autre discussion intacte ; un `updateMessage` **et un `addMessage`** arrivés après la suppression n'écrivent rien ; renommer garde brouillon, persona et date.

### Task D2 : liste lisible

**Files :** Create `src/lib/conversation-label.ts`. Modify `src/types/chat.ts` (`lastExcerpt?: string`), `chat-store.ts` (`setConversationExcerpt`), `page.tsx`, `ConversationPicker.tsx`. Test `conversation-label.test.ts`.

**Produces :** `conversationLabel(c: Conversation): string` ; `messageExcerpt(content: string, max?: number): string` (120).

- [ ] Tests : titre automatique, reconnu à son début (`Discussion avec ` ou l'ancien `Chat with `, donc même si le personnage a été renommé) → « 22 déc. 2026 à 18:25 » (date de création, avec l'heure : plusieurs discussions peuvent dater du même jour) ; titre choisi → inchangé ; l'extrait retire `<think>`, `*`, retours à la ligne et remplace `{{user}}`. L'en-tête de la discussion utilise le même nom.
- [ ] À la fin d'une génération, à l'envoi et à l'ouverture, enregistrer l'extrait du dernier message actif non vide s'il a changé, dans le store **et** la base (`patchConversation`, sans toucher `updatedAt`) : beaucoup d'actions réécrivent la discussion entière depuis le store et effaceraient un extrait présent seulement en base. Une ancienne discussion n'a pas d'extrait tant qu'on ne l'a pas ouverte : on n'affiche rien, on ne lit pas tous les messages.
- [ ] Chaque ligne : nom, extrait sur 2 lignes, persona et date, menu ⋮ « Renommer » / « Supprimer » (confirmation avec le nom). Supprimer la discussion ouverte pendant une génération appelle d'abord `stop`.

### Task D3 : branches utiles

**Files :** Create `src/lib/branch-list.ts`. Modify `TreeVisualization.tsx` (liste mobile), `chat-store.ts`. Tests `branch-list.test.ts`, `src/stores/__tests__/chat-branch.test.ts`.

**Produces :** `listForks(messages: Message[]): { key: string; step: number; variants: Message[] }[]` ; store : `openBranch(messageId: string): void`.

- [ ] `openBranch` active les messages précédents, la variante **et sa suite** (`getBranchPathThroughMessage`, comme les flèches ‹ ›). Ne pas utiliser `navigateToMessage` dans cette liste : il s'arrête au message touché, donc choisir la variante de l'étape 212 sur 300 masquerait les 88 suivantes. Le graphe garde `navigateToMessage` (revenir à un point précis).
- [ ] Test : sur 10 messages avec un embranchement à l'étape 4, ouvrir l'autre variante puis revenir à la première réaffiche les 10. Toucher la variante déjà active ne change rien.

- [ ] Tests : 300 messages sans variante → `[]` ; une réponse régénérée 2 fois → un groupe de 3 ; groupes du plus récent au plus ancien ; plusieurs introductions à la racine → un groupe ; anciens messages sans `parentId` à des étapes différentes → aucun groupe ; messages système ignorés.
- [ ] Affichage : « Étape 212 · 3 variantes », chaque variante avec son extrait, l'active marquée. Vide : « Aucune variante. Utilisez « Régénérer » pour en créer une. » Le bouton « Graphe » reste.

---

## Lot E — Mémoire et dossiers (M)

### Task E1 : résumés repliés

**Files :** Create `src/lib/summary-tree.ts`. Modify `MemoryPanel.tsx` (onglet Résumés). Test `summary-tree.test.ts`.

**Produces :** `buildSummaryTree(s: MemorySummary[]): { summary: MemorySummary; children: … }[]` (récursif, via `childIds`).

- [ ] Tests : 1 arc / 3 sections / 15 fragments → 1 racine ; un fragment pas encore regroupé reste à la racine ; après suppression de l'arc, ses 3 sections deviennent racines ; du plus récent au plus ancien ; aucun résumé perdu ni en double.
- [ ] Affichage : racines seules, texte sur 3 lignes avec « Lire la suite », « Voir les 3 sections ». Une recherche affiche une liste à plat.
- [ ] Noms : Arc, Section, Fragment (sans L0/L1/L2), 11 px au moins. Compteurs dans le menu Rubrique : « Résumés (19) ».
- [ ] Affichage seulement : ne toucher ni à la Chronique, ni à son injection.

### Task E2 : garde-style et scratchpad

**Files :** Modify `src/lib/ai/style-analyzer.ts`, `MemoryPanel.tsx`. Test `style-analyzer.test.ts`.

- [ ] `extractRepeatedPhrases` renvoie `Promise<string[] | null>` : `null` si le modèle n'a pas répondu ou sans liste lisible, `[]` si rien à signaler. `parseRepeatedPhrases` renvoie aussi `null` sur un texte illisible : adapter ses deux tests actuels, qui attendent `[]`.
- [ ] Messages : « Aucune répétition nette dans les dernières réponses de l'IA. » / « Ces répétitions sont déjà dans vos règles. » (toutes les suggestions existent déjà) / « Analyse impossible : le modèle de fond n'a pas répondu. Réessayez. »
- [ ] Scratchpad désactivé : corriger le chemin en « Réglages → Mémoire et scènes » et ajouter un bouton « L'activer ».

### Task E3 : ranger sans glisser

**Files :** Create `src/components/character/MoveToFolderDialog.tsx`. Modify `CharacterCard.tsx`, `CharacterFolder.tsx`, `CharacterPanel.tsx`, `CharacterEditor.tsx`. Réutiliser `listFolders`. Test `src/lib/__tests__/character-folders.test.ts`.

**Produces :** `resolveFolderName(name: string, existing: string[]): string | undefined` dans `character-folders.ts` (vide → `undefined` ; `' école '` avec « École » existant → « École » ; nom nouveau → nom sans espaces autour).

- [ ] Menu du personnage : « Déplacer vers un dossier… » → dossiers existants, « Nouveau dossier », et « Retirer du dossier » s'il est rangé. Écrire avec `updateCharacter(id, { folder })`.
- [ ] Passer par `resolveFolderName` dans la fenêtre et dans la fiche du personnage.
- [ ] Sur téléphone, masquer la poignée (`max-sm:hidden`) : le menu fait tout et le nom gagne 44 px. Le glisser-déposer reste sur ordinateur.
- [ ] « 2 variantes » → « 2 personnages ». Champ Dossier : exemple « ex. : École de magie ».
- [ ] « Supprimer » passe en dernier dans le menu du personnage, après un séparateur.

---

## Lot F — Finitions (M-L)

### Task F1 : vocabulaire

- [ ] Appliquer dans les fichiers concernés :

| Avant                                                        | Après                                             |
| ------------------------------------------------------------ | ------------------------------------------------- |
| Contrôles de scène                                           | Scène (Troupe et MJ)                              |
| Scène et univers, Canon Codex                                | Univers canon                                     |
| Arc Compass                                                  | Arc de l'histoire                                 |
| beat, GM (textes visibles)                                   | scène, MJ                                         |
| « Modèles personnalisés » (Connexions)                       | Modèle actif                                      |
| « Tours classiques, Tours dirigés et Unifiée… »              | « Le style se choisit dans chaque discussion. »   |
| « icône robot »                                              | « bouton « Rédiger pour moi » »                   |
| Persona : « ex. : IA Système », « Mode Assistant serviable » | « ex. : Akira », « ex. : Akira (version adulte) » |
| Persona : « Biographie & Prompt système »                    | « Description de votre personnage »               |

- [ ] Ne modifier aucun prompt envoyé aux modèles ni aucune clé enregistrée.

### Task F2 : contraste

**Files :** Modify `globals.css` (thème sombre) et les ~19 `text-muted-foreground/NN`. Test `contrast.test.ts`.

- [ ] `--muted-foreground` : `oklch(0.6 0 0)` → `oklch(0.7 0 0)`. `--primary-foreground` : blanc → `oklch(0.2 0.04 303.9)` : **le texte des boutons violets devient foncé** (blanc sur violet ne fait que 2,8:1).
- [ ] Retirer l'opacité des textes utiles ; la garder pour les icônes décoratives. Ajouter `text-primary-foreground` à l'initiale du joueur (`ChatBubble.tsx:263`), qui hérite du blanc.
- [ ] Test : ratio ≥ 4,5 pour les deux couples, calculé depuis les valeurs de `globals.css`.

### Task F3 : catalogue, import, premier lancement

**Files :** Modify `MarketplaceBrowser.tsx`, `CharacterImporter.tsx`, `CharacterPanel.tsx`.

- [ ] Catalogue sur téléphone : nom sur 2 lignes, tags masqués dans la liste (ils restent dans la fiche), « Importer » compact. Filtres rapides sur une ligne qui défile. Objectif : au moins 3 personnages par écran.
- [ ] Import sur téléphone : « Choisir un fichier ». « Glissez… » seulement sur ordinateur.
- [ ] Bibliothèque vide **sans recherche** : « Bienvenue », 1. « Ajouter une clé API » (masqué si une clé existe), 2. « Importer un personnage ». Avec une recherche : « Aucun résultat ».

### Task F4 : avatar depuis l'iPhone

**Files :** Create `src/lib/image-file.ts`, `src/components/ui/avatar-picker.tsx`. Modify `CharacterEditor.tsx`, `PersonaSelector.tsx`. Test `image-file.test.ts`.

**Produces :** `fitWithin(w: number, h: number, max: number): { width: number; height: number }` ; `imageFileToDataUrl(file: File, o: { max: number; maxChars?: number }): Promise<string>` (canvas, JPEG 0,8 ; baisse la qualité jusqu'à respecter `maxChars`).

- [ ] Tests de `fitWithin` : 4000×3000 / 256 → 256×192 ; une petite image n'est pas agrandie.
- [ ] Personnage (IndexedDB) : 768 px. **Persona : 128 px et 12 000 caractères au plus.** Les personas vivent dans les réglages (`localStorage`, environ 5 Mo), et `settings-storage.ts` en garde jusqu'à 5 copies d'historique : chaque photo compte donc jusqu'à 6 fois. Si l'espace est plein, **tous** les réglages cessent de s'enregistrer. Tester que 20 personas avec une photo de taille maximale tiennent, historique compris, sous 2 millions de caractères.
- [ ] L'URL reste possible. Image illisible : message clair, avatar inchangé.

### Task F5 : relations et page de scène

**Files :** Modify `RelationshipPanel.tsx`, `CanonEditor.tsx`, `ResponsiveSceneControls.tsx`, `SceneBar.tsx`.

- [ ] Carte de relation repliée par défaut : « Hana → Akira », le mot et la valeur de chaque axe ; une touche ouvre curseurs, note et historique.
- [ ] Retirer l'onglet Relations d'« Univers canon » ; il reste dans Outils.
- [ ] Contrôles de scène : panneau par le bas à hauteur du contenu (`mobile-picker` + `max-sm:!h-auto`) au lieu d'une page presque vide. Sur téléphone, les noms proposés par « + ajouter » s'affichent **dans le flux, sous le champ** (`max-sm:static`) : ils s'ouvrent aujourd'hui vers le haut et seraient coupés par le bord du panneau.

### Task F6 : documentation

- [ ] Ajouter à `AGENTS.md` : favoris et récents, `lastExcerpt`, règle de défilement, limite de taille des photos de persona.

---

## Vérification

- **Automatique :** les commandes par tâche et par lot ci-dessus.
- **À l'écran, après chaque lot :** serveur `nexusai-dev`, 393×740, données fictives créées puis effacées, `/api/*` simulé (réponse lente, puis erreur 429). Rejouer le constat d'origine et vérifier qu'il a disparu.
- **Jeu de données :** 300 modèles NanoGPT + 1 perso, 300 messages dont 2 embranchements, 19 résumés, 10 personnages dont 2 dossiers.
- **Lot F :** ouvrir aussi chaque écran en largeur ordinateur.
- **Sur l'iPhone, par l'utilisateur, après publication :** clavier pendant l'édition d'un message et dans la recherche de modèle, encoche en mode immersif, défilement au doigt pendant une réponse, photo depuis la galerie. Faire une sauvegarde globale avant.

## Volontairement laissé de côté

- Confirmation pour une règle du garde-style : une ligne, vite réécrite.
- Résumé de fond qui se termine juste après la suppression de sa discussion : il reste une ligne invisible dans la base, sans effet sur le jeu.
- Favoris de modèles après une restauration sur un nouvel appareil : ils ne sont pas repris (les modèles perso, si) ; il faut remettre les étoiles.
- Renommer un dossier entier, modifier les introductions alternatives : jamais demandés, à ajouter si besoin.
- Scène Troupe en cours, attente Batch, graphe des branches : non testés pendant la revue. Je les regarderai en touchant les écrans voisins, et tout nouveau défaut fera l'objet d'un ajout séparé.
