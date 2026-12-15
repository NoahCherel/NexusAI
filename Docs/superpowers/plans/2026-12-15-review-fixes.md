# Plan — corrections de la revue de décembre 2026 (NexusAI)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** corriger tout ce que la revue Claude + Neon du 15/12/2026 a relevé, remplacer le mode Dirigé par un « Mode MJ » rapide, et rendre les lorebooks utilisables sur iPhone.

**Architecture :** neuf lots, une branche et une PR chacun, livrables séparément. On répare d'abord la mémoire : Chronique, puis résumeur. Ensuite on retire le mode Dirigé, on nettoie, on stabilise le cache. On reconstruit enfin deux fonctions sur ce socle :

- **Lorebooks v2** : correspondance lexicale sans modèle, entrées du monde propres à chaque conversation, extraction automatique fusionnée avec le journal.
- **Mode MJ** : le style `unified` de la Troupe, avec un plan du MJ calculé en arrière-plan pendant que le joueur lit.

**Tech :** Next.js 16, React 19, TypeScript, zustand, IndexedDB (`idb`), vitest + fake-indexeddb.

**Spec :** le rapport de revue de cette conversation et les notes `.brainstorm/` (claude-r1..r3, neon-r1..r3, locales et exclues de git). Les décisions de l'utilisateur sont ci-dessous.

## Contexte

La revue a confirmé dans le code :

- `branchPath` complet dans chaque résumé : coût quadratique, environ 18 Mo à 3 000 messages ;
- un filtre de branche toujours vrai ;
- des fragments L0 qui peuvent résumer la bulle en cours de streaming ;
- un `rpJournal` sans plafond ;
- les dossiers canon dans le préfixe système, qui cassent le cache ;
- la lecture de tout `sceneBeats` au démarrage ;
- un prompt L0 incohérent ;
- 5 réglages de preset sans effet ;
- des modèles `:free` morts ;
- des points d'appel qui divergent (prévisualisation, Troupe `unified`, `LorebookEditor`, style-analyzer) ;
- une Chronique en retard d'un tour quand la fenêtre coupe l'historique ;
- une documentation périmée.

Décisions de l'utilisateur (15/12) :

- **Mode Dirigé :** il ne s'en sert pas : trop lent, écriture moins bonne, scènes incohérentes, plantages, trop cher. Il veut un MJ qui fait avancer l'intrigue, des scènes à plusieurs cohérentes, un monde qui réagit à ses actions, aussi rapide que le mode normal. → Retirer V1/V2, construire le « Mode MJ » (lot M).
- **Lorebooks :** il ne s'en sert plus, parce que le canon les remplace, qu'ils sont remplis n'importe comment et pénibles à éditer. Il voudrait s'en resservir, avec un remplissage entièrement automatique mais meilleur, et une édition simple sur mobile, sans modèle d'embeddings. → Lot L.
- **Faits clés :** les utiliser pour le rappel (lot B4).

## Global Constraints

- **Règles de données :** ne jamais faire `getAll` sur un store entier (passer par un index ou un curseur). Ne jamais supprimer un store dans une migration. Les restaurations restent additives.
- **Version de base :** `DB_VERSION` passe de 9 à 10 une seule fois (lot A). Les tests utilisent la constante, jamais une valeur en dur.
- Textes d'interface en français ; prompts aux modèles en anglais (convention existante).
- Aucune nouvelle dépendance d'exécution. On en retire une : `@xenova/transformers`. `@types/minimatch` reste.
- Tout appel de fond passe par `backgroundAICall` (`src/lib/ai/background-ai.ts`). Aucun composant n'appelle un fournisseur directement.
- **Validation par tâche :** `npm run type-check && npm run lint && npm test`.
- **Validation par lot :** en plus, `npm run format:write && npm run format:check && npm run build`. Prettier est en `endOfLine: auto`, car le dépôt est en CRLF.
- **Git :**
    - une branche par lot, partie de `main` à jour ;
    - l'utilisateur pousse sur `main` en parallèle : `git fetch` puis merger `origin/main` dans la branche juste avant d'avancer `main` ;
    - messages de commit terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` ;
    - aucun push sans l'accord de l'utilisateur.
- **Vérification iPhone :** l'utilisateur joue uniquement dans Safari sur iPhone. Toute interface touchée est vérifiée en largeur mobile (390 px).

## Review Focus

1. **Données existantes sur l'iPhone.** Trois formes de résumés coexistent : avec un énorme `branchPath`, sans `branchPath` (anciens), et importés. Après la migration v10, chacun doit rester visible sur la bonne branche, sans perte. Test dans A1.
2. **Branche créée au milieu d'un bloc déjà résumé.** Aucune fuite du résumé de l'autre branche ; la nouvelle branche est résumée depuis le point de bifurcation. Test dans A2.
3. **Texte français.** Accents, élisions (`l'Académie`) et pluriels (`épées`) doivent déclencher les clés et les rappels ; `chat` ne doit pas déclencher `château`. Test dans B3.
4. **Utilisateur avec une seule clé NanoGPT.** Analyse de style, condensation de lorebook, extracteur et planificateur MJ doivent fonctionner. Tests dans D2, L3 et M2.
5. **Planificateur MJ absent, en retard ou en échec.** Le beat part quand même avec le directeur synchrone actuel, sans attente ni erreur visible. Test dans M3.
6. **Anciennes conversations Dirigées** (messages avec `sceneBeatId`, `storyStates`). Elles s'ouvrent, régénérer marche, l'export et la sauvegarde contiennent toujours ces données. Les tests de transfert et de sauvegarde restent verts (R2).
7. **Long journal RP :** un fait ancien et toujours vrai doit rester dans le contexte (L3).

## Ordre des lots

| Lot | Contenu                                     | Taille                       |
| --- | ------------------------------------------- | ---------------------------- |
| 0   | `AGENTS.md` + `CLAUDE.md`                   | S                            |
| A   | Chronique saine + journal plafonné          | M                            |
| B   | Meilleur résumeur + rappel des faits clés   | M                            |
| R   | Retrait du mode Dirigé V1/V2                | M (surtout des suppressions) |
| D   | Dérives des points d'appel + ménage         | S-M                          |
| C   | Cache et coûts                              | S-M                          |
| L   | Lorebooks v2                                | M-L                          |
| M   | Mode MJ                                     | M                            |
| E   | Hygiène open source + mises à jour mineures | S                            |
| F   | Documentation finale                        | S                            |

Avant de commencer : copier ce plan dans `Docs/superpowers/plans/2026-12-15-review-fixes.md` (même dossier que l'audit de novembre).

---

## Lot 0 — AGENTS.md

### Task 0.1 : écrire `AGENTS.md` et `CLAUDE.md`

**Files :** Create `AGENTS.md` (≤ 90 lignes) et `CLAUDE.md` (une ligne : `@AGENTS.md`).

- [ ] Rédiger les sections suivantes :
    - **Commandes.**
    - **Règles maison :**
        - données ;
        - textes d'interface en français ;
        - CRLF et Prettier `endOfLine: auto` ;
        - `@types/minimatch` doit rester (stub ancêtre `C:\Users\noahc\node_modules\@types\minimatch`) ;
        - pushs parallèles sur `main`.
    - **Carte de l'architecture :**
        - les 3 zones du prompt ;
        - Chronique L0/L1/L2 ;
        - séparation canon / journal ;
        - routage du fond : NanoGPT d'abord, sinon OpenRouter.
    - **Pièges :**
        - `loadConversations` doit rester un spread ;
        - Gemini ≥ 3.6 renvoie 400 si le dernier tour est un tour modèle, d'où un prefill envoyé comme instruction finale ;
        - `openrouter:web_search` expire (504) en `service_tier: flex` ;
        - la récupération de la distribution n'utilise jamais la recherche web (fan-fictions) ;
        - DeepSeek recrache l'outil serveur web : utiliser le plugin `web` ;
        - Batch : ordre des clés `endpoint, model, requests` ;
        - NanoGPT : le quota compte les tokens d'entrée par semaine, et `/api/v1/models` ne valide pas une clé.
- [ ] Commit `docs: add AGENTS.md with house rules and known traps`.

---

## Lot A — Chronique saine

### Task A1 : ancre unique par résumé + migration v10

**Files :** Modify `src/types/rag.ts`, `src/lib/db.ts`, `src/lib/ai/hierarchical-summarizer.ts` (`createSummary`). Test `src/lib/__tests__/db-migration-preserves-data.test.ts`.

**Interfaces (produces) :**

- `MemorySummary.anchorMessageId?: string` : id du dernier message couvert, c'est-à-dire `messages[messageRange[1]-1]`, car `messageRange` est 0-based à fin exclusive. `branchPath?` reste dans le type, marqué `@deprecated` (fichiers importés anciens).
- `createSummary(conversationId, level, content, keyFacts, messageRange, childIds = [], anchorMessageId?: string)` remplace le paramètre `branchPath`.
- `export function summaryAnchor(messages: Message[], range: [number, number]): string | undefined`.

**Étapes :**

- [ ] Test `v10 migration turns branchPath into anchorMessageId` : base v9 brute avec 3 résumés (bp de 30 ids et range [0,10] ; bp de 5 ids et range [0,10] ; aucun bp). Attendus :
    - `anchorMessageId === bp[9]` ;
    - `anchorMessageId === bp[4]` (index borné `min(range[1], bp.length) - 1`) ;
    - le résumé sans `branchPath` n'a pas d'ancre ;
    - `branchPath` est absent des deux premiers ;
    - le nombre de résumés est inchangé.
- [ ] Vérifier que le test échoue.
- [ ] `DB_VERSION = 10`. Bloc `if (oldVersion >= 1 && oldVersion < 10)` : `transaction.objectStore('summaries').openCursor()`, puis boucle `cursor.update` / `continue`, sur le modèle de la migration v3 (`db.ts:121-147`), le tout dans un try/catch qui journalise.
- [ ] Faire écrire `anchorMessageId: summaryAnchor(messages, range)` aux producteurs :
    - `useBackgroundPipeline.ts:179` ;
    - `chronicle-rebuild.ts:124/156/194` ;
    - pour L1/L2 : l'ancre du dernier enfant.
- [ ] Le test passe, `db-version.test.ts` est vert. Commit.

### Task A2 : filtre de branche réel + pas de résumé de la pointe

**Files :** Modify `hierarchical-summarizer.ts`, `src/hooks/useBackgroundPipeline.ts`. Test `hierarchical-summarizer.test.ts`, `chronicle.test.ts`.

**Interfaces (produces) :**

- `export function isSummaryOnBranch(s: MemorySummary, branchIds: ReadonlySet<string>): boolean`. Avec une ancre : l'ancre doit être dans la branche. Avec un ancien `branchPath` : on teste `branchPath[min(range[1], len) - 1]`. Sinon `true`.
- `export function planNextFragment(messages: Message[], summaries: MemorySummary[], chunkSize: number): { chunk: Message[]; startIdx: number; previousFragment?: MemorySummary } | null`. Fonction pure :
    - ne prend que les messages réglés, `messages.slice(0, -1)` ;
    - ne lit que les résumés de la branche ;
    - `previousFragment` est le L0 de la branche dont `messageRange[1] === startIdx`.

**Étapes :**

- [ ] Tests à écrire :
    - `isSummaryOnBranch` : vrai pour une ancre dans la branche, faux pour une ancre de la branche sœur, vrai pour un résumé sans ancre ;
    - `planNextFragment never includes the last message` : 11 messages, chunk de 10, aucun résumé → le bloc couvre les messages 0 à 9 et pas le 10e ;
    - `planNextFragment resumes after a fork` : L0 [0,10] ancré dans la branche A, active = branche B qui bifurque à 6 → `startIdx === 0` ;
    - `buildChronicle drops other-branch summaries`.
- [ ] Implémenter. Dans `buildChronicle` (`:430-438`), remplacer le `.some()` par `isSummaryOnBranch`.
- [ ] Dans `useBackgroundPipeline` :
    - utiliser `planNextFragment` ;
    - filtrer `existingSummaries` par branche avant le calcul de couverture et de L1/L2 ;
    - remplacer `lastSummarizedCount` par `lastSettledTipId = useRef<string>()`, mis à jour en `finally` et remis à `undefined` quand `activeConversationId` change (l'effet de réinitialisation existant, `:72-74`). On saute si `messages.at(-2)?.id` n'a pas changé, ce qui couvre le streaming et le retour à une branche plus courte.
- [ ] Les tests passent. Commit.

### Task A3 : `rpJournal` plafonné à l'injection

**Files :** Modify `src/lib/ai/context-builder.ts` (`buildDynamicContextBlock`, `:516-527`). Test `canon-injection.test.ts`.

**Interfaces :** `export const RP_JOURNAL_MAX_NOTES = 12`, `export const RP_JOURNAL_TOKEN_BUDGET = 800`.

**Étapes :**

- [ ] Tests à écrire :
    - `journal injection keeps the 12 newest notes per character in order` : avec 30 notes, seules les 12 dernières apparaissent, dans l'ordre chronologique ;
    - `journal injection stays under 800 tokens across characters` : avec 5 personnages × 12 longues notes, `countTokens(bloc) ≤ 800 + en-têtes`.
- [ ] Implémenter :
    - parcourir `activeCastNames` dans l'ordre ;
    - pour chaque nom, prendre ses 12 dernières notes ;
    - arrêter d'ajouter des notes dès que le budget est atteint.
      Le store garde toutes les notes, toujours éditables dans `CanonEditor`.
- [ ] Commit.

### Task A4 : import et export avec l'ancre

**Files :** Modify `src/lib/conversation-transfer.ts` (`remapSummariesForImport` `:37-52`, appelant `:681`). Test `conversation-transfer.test.ts`.

**Interfaces :** `remapSummariesForImport(summaries: MemorySummary[], conversationId: string, messageIdMap: Map<string, string>): MemorySummary[]`. L'ancre est remappée par `messageIdMap`. Pour un ancien fichier avec `branchPath`, on calcule d'abord l'ancre, puis on la remappe et on supprime `branchPath`.

**Étapes :**

- [ ] Tests à écrire :
    - `import remaps anchorMessageId` ;
    - `import converts legacy branchPath to a remapped anchor`.
- [ ] Implémenter, puis corriger le commentaire périmé « single straight branch » (`:679`).
- [ ] Lot A terminé : validation par lot, puis vérification manuelle d'une conversation longue avec branche dans le navigateur (panneau Mémoire, prévisualisation du contexte). Commit et merge.

---

## Lot B — Meilleur résumeur

### Task B1 : un seul point d'appel du résumeur

**Files :** Modify `hierarchical-summarizer.ts`, `useBackgroundPipeline.ts`, `src/components/chat/MemoryPanel.tsx` (`:335`, `:435`), `src/lib/ai/chronicle-rebuild.ts`. Test `chronicle-rebuild.test.ts`, `hierarchical-summarizer.test.ts`.

**Interfaces (produces) :**

- `export type SummaryResult = { status: 'ok'; summary: string; keyFacts: string[]; openThreads: string[] } | { status: 'unavailable' } | { status: 'unparseable' }`.
- `export async function requestSummary(level: SummaryLevel, userPrompt: string, opts?: { backgroundModel?: string | null; signal?: AbortSignal }): Promise<SummaryResult>`. Elle appelle `backgroundAICall` avec les options actuelles : temperature 0,3, `SUMMARY_MAX_TOKENS`, `SUMMARY_TIMEOUT_MS`, `'strict-remove-blocks'`. Puis elle parse.
- `buildChronicleReplacement` reçoit `summarize: (level: SummaryLevel, userPrompt: string) => Promise<SummaryResult>` à la place de `call(systemPrompt, userPrompt)`.

**Étapes :**

- [ ] Tests : `requestSummary returns unavailable on null / unparseable on garbage / ok with arrays` (`backgroundAICall` mocké).
- [ ] Remplacer les 7 séquences copiées.
- [ ] Le pipeline garde sa logique : `unavailable` arrête la boucle, `unparseable` passe au suivant.
- [ ] MemoryPanel ne passe plus `apiKey`.
- [ ] Tests verts. Commit.

### Task B2 : L0 avec contexte, plus riche, et fils ouverts en L1/L2

**Files :** Modify `hierarchical-summarizer.ts`, `src/types/rag.ts`. Test `hierarchical-summarizer.test.ts`, `chronicle.test.ts`.

**Interfaces :**

- `MemorySummary.openThreads?: string[]`.
- `buildL0Prompt(messages, characterName, userName, previousFragment?: string)`.
- `parseSummarizationResponse` renvoie aussi `openThreads` : seulement des chaînes, 5 au maximum.

**Prompts :**

- **L0 :**
    - remplacer « Max 3-4 sentences » par « 5 to 8 sentences (about 100-150 words) » ;
    - remplacer « Do NOT repeat information already covered… » par « A PREVIOUS FRAGMENT may be given for continuity only: use it to know who is who; never summarize it again. » ;
    - dans le prompt utilisateur, ajouter le bloc `--- Previous fragment (context only) ---` quand il est fourni.
- **L1/L2 :**
    - ajouter le champ JSON `"openThreads": [...]` avec l'instruction « unresolved promises, threats, debts, injuries, secrets, questions at the END of this stretch, max 5 » ;
    - libellés via `rangeLabel()` au lieu des plages 0-based brutes (`:278`, `:292`).
- **Chronique :** `renderChronicle` termine par une ligne `Open threads: …`, tirée du L1 ou L2 de la branche dont `messageRange[1]` est le plus grand. Elle est comptée dans le budget et retirée si elle ne tient pas.

**Étapes :**

- [ ] Tests à écrire :
    - `buildL0Prompt includes the previous fragment block` ;
    - `L0 prompt no longer asks to avoid unseen summaries` ;
    - `parse keeps openThreads, drops non-strings, caps 5` ;
    - `L1 prompt labels ranges 1-based` ;
    - `chronicle ends with the latest open threads within budget`.
- [ ] Le pipeline passe `previousFragment.content` (venu de `planNextFragment`) et stocke `openThreads`.
- [ ] Tests verts. Commit.

### Task B3 : correspondance lexicale partagée (sans modèle)

**Files :** Create `src/lib/ai/lexical-match.ts`, test `src/lib/__tests__/lexical-match.test.ts`. On ne réutilise pas `STOP_WORDS` de `momentum.ts`, qui est en anglais seulement. `lexical-match.ts` définit son propre petit `NAME_STOP`, en français et en anglais : articles, pronoms et mots fréquents en début de phrase (le, la, les, il, elle, ils, elles, un, une, après, pendant, puis, alors, the, he, she, they, then…).

**Interfaces (produces) :**

- `export function foldText(text: string): string`. Étapes :
    - NFD puis suppression de `\p{M}` ;
    - minuscules ;
    - élisions `l' d' j' n' s' m' t' c' qu'` → espace ;
    - tout ce qui n'est pas `[\p{L}\p{N}]` → espace ;
    - espaces compactés.
- `export function textHasKey(foldedText: string, key: string): boolean`. Correspondance par mots entiers sur `foldText(key)`. Un mot de plus de 3 lettres est comparé sans `s` ou `x` final. Les clés de plusieurs mots doivent apparaître en mots consécutifs.
- `export function nameTerms(text: string): string[]` : mots qui commencent par une majuscule (`/\p{Lu}[\p{L}'-]{2,}/gu`), repliés, sans `NAME_STOP`.

**Étapes :**

- [ ] Tests :
    - `épée` correspond à « les Épées » ;
    - `academie` correspond à « l'Académie » ;
    - `chat` ne correspond pas à « château » ;
    - `Konoha` ne correspond pas à « Konohamaru » ;
    - `Grand Prêtre` correspond à « le grand pretre » ;
    - `nameTerms("Elle confia l'épée à Sasuke")` donne `['sasuke']`.
- [ ] Implémenter. Commit.

### Task B4 : rappel des faits clés anciens

**Files :** Modify `hierarchical-summarizer.ts` (`buildChronicle`, `ChronicleStats`) et ses 3 appelants (`useChatGeneration.ts` vers `:567`, `conversation-context.ts` `buildRetrievalStack`, `page.tsx` prévisualisation). Test `chronicle.test.ts`.

**Interfaces (produces) :**

- `export function selectRecallFacts(summaries: MemorySummary[], p: { scanText: string; excludeNames: string[]; evictedMessageCount: number; budgetTokens: number }): string[]`. Règles :
    - candidats : `keyFacts` des résumés de la branche dont `messageRange[1] ≤ evictedMessageCount`, dédoublonnés par texte replié (un L1 reprend souvent les faits de ses L0) ;
    - un fait est retenu si l'un de ses `nameTerms`, hors `excludeNames` repliés, apparaît dans `foldText(scanText)` ;
    - tri par nombre de termes trouvés, puis du plus récent au plus ancien ;
    - on remplit jusqu'au budget.
- `buildChronicle(conversationId, budget, evictedMessageCount, activeBranchMessageIds, recall?: { scanText: string; excludeNames: string[] })` ajoute en fin de bloc `[RECALL — older facts tied to this scene]`. Ses tokens réels (au plus `min(300, floor(budget * 0.15))`) sont pris sur le budget d'abord, et la Chronique se rend avec le reste. `ChronicleStats.recalledFacts: number`.
- Appelants : `scanText` = contenu des 4 derniers messages ; `excludeNames` = `[character.name, persona, ...activeCastNames]`.

**Étapes :**

- [ ] Tests à écrire :
    - `recall picks facts whose names appear in the scene` ;
    - `recall ignores always-present names` ;
    - `recall skips facts still in the verbatim window` ;
    - `recall respects its budget`.
- [ ] Implémenter.
- [ ] **Mini-évaluation manuelle, sur une copie de test, jamais sur les données de l'iPhone :**
    - choisir 10 faits précis dans les 200 premiers messages d'un export réel (un objet, une promesse, une blessure, un nom) ;
    - importer l'export dans le navigateur du PC et faire reconstruire la Chronique, avant puis après le lot ;
    - pour chaque fait, noter s'il apparaît dans la Chronique ou dans le bloc de rappel de la prévisualisation ;
    - cible : au moins 7 sur 10 après le lot, et mieux qu'avant ;
    - garder le résultat dans le message du commit.
- [ ] Lot B terminé : validation par lot. Commit et merge.

---

## Lot R — Retrait du mode Dirigé V1/V2

### Task R1 : archiver et supprimer le moteur

**Étapes :**

- [ ] Créer le tag local `git tag archive/directed-v2` sur `main` avant tout. On ne le pousse qu'avec l'accord de l'utilisateur.
- [ ] Supprimer :
    - `src/lib/ai/directed-scene.ts`, `directed-beat.ts`, `beat-auditor.ts`, `narrative-maintenance.ts`, `story-state.ts` ;
    - `src/lib/ai/evals/` ;
    - `src/components/chat/StoryStatePanel.tsx` ;
    - `Docs/directed-v2-replay.md` ;
    - les lignes `.replay/` de `.gitignore`.
- [ ] Supprimer les tests `directed-scene`, `directed-scene-corpus`, `directed-v2`, `directed-v2-fixes`, `directed-v2-review`, `directed-v2-review2`, `live-replay`, `narrative-maintenance`, `narrative-maintenance-epoch`, `story-state-resolution`, `stores/__tests__/directed-mode-default`.
- [ ] Découper :
    - `agent-shared-context.test.ts` : garder le bloc Troupe classique `:216-252` ;
    - `agent-request-body.test.ts` : garder `backgroundAICall` `:240-253`, retirer `callStructuredAgent`.
- [ ] Ajuster, sans supprimer :
    - `scene-beat-db.test.ts` : retirer les cas `commitSceneBeat`, garder le test d'upgrade du store `:96` ;
    - `chat-store-arc.test.ts:38` : retirer `applyCommittedSceneBeat` ;
    - `db-migration-preserves-data.test.ts` (`:8`, `:194`) et les 2 tests qui appellent `markRunningSceneBeatsInterrupted`.

### Task R2 : détacher le code partagé

**Files :** `useChatGeneration.ts`, `post-beat.ts`, `src/components/chat/SceneBar.tsx`, `src/app/chat/page.tsx`, `src/stores/settings-store.ts`, `src/stores/chat-store.ts`, `src/types/chat.ts`, `src/types/scene.ts`, `src/components/layout/SettingsPanel.tsx`, `src/lib/db.ts`, `src/hooks/useAppInitialization.ts`, `README.md`, `README.fr.md`.

**Étapes :**

- [ ] `SceneBar.persistRoster` → `useChatStore.getState().setSceneRoster(...)` seul.
- [ ] Retirer :
    - l'effet de `page.tsx:158-189` (le roster suivait les révisions de `story-state`) ;
    - ses lectures `:171` et `:701`.
- [ ] Dans `page.tsx`, la branche « beat » de `handleEditMessage` (`:604-680`, avec l'import dynamique de `narrative-maintenance`) et celle de la suppression (`:690-712`) disparaissent. Un message qui porte un `sceneBeatId` s'édite et se supprime comme un message normal.
- [ ] L'export « Coulisses » de `CharacterPanel.tsx` reste : les anciennes données doivent rester exportables.
- [ ] `useChatGeneration.ts` : retirer les éléments suivants.
    - `runDirectedSceneBeat`, `retrySceneBeat`, `sceneProgress`, `lastSceneBeat` ;
    - `activeBranchKey` et l'effet qui lit `sceneBeats` (`:140-191`) ;
    - `isDirectedV2`, `directedSolo` ;
    - les options `sceneComposition`, `bufferedOnly`, `requestController` ;
    - les branches `sceneBeatId` de `regenerate` et `continueMessage`, qui suivent désormais le chemin normal.
- [ ] Garder ce que la Troupe utilise : `sceneRetrievalCacheRef`, `retrievalCacheKey`, `frozenWindow`, `agentContract`.
- [ ] `post-beat.ts` : retirer `maintainNarrativeAfterBeat`, `sceneContext` et `:154-171`. `stalled` reste.
- [ ] Retirer les réglages, setters et l'interface du mode Dirigé :
    - `settings-store` `enableDirectedSceneMode` et ses voisins (le rapport d'exploration liste les lignes) ; `maxSceneSpeakers` reste ;
    - `chat-store` `applyCommittedSceneBeat`, `setSceneCharacterOverride`, `setDirectedNarrativeVersion` (et l'appel `conversation-transfer.ts:319`), `setDirectedSceneSuggestionDismissed`, `applyStoryStateRevision` ;
    - l'interface de `SettingsPanel` et `SceneBar` ;
    - `SceneGenerationProgress` dans `types/scene.ts`.
- [ ] Les champs facultatifs des types restent, pour lire les anciennes données.
- [ ] `db.ts` : retirer `commitSceneBeat` et `markRunningSceneBeatsInterrupted`, ainsi que son appel dans `useAppInitialization.ts:27`.
- [ ] Ce qui reste dans `db.ts` : le schéma, `DB_VERSION`, le nettoyage à la suppression d'une conversation (`:394-410`), et les helpers lus et écrits par `conversation-transfer.ts`. Les autres helpers devenus inutilisés (par exemple `getSceneBeat`, `getStoryState`) sont supprimés, après un grep.
- [ ] `payload-builder.projectSceneBeatsForContext` reste, pour les anciennes conversations.
- [ ] Vérifications :
    - `grep -rE "directed-|story-state|narrative-maintenance|beat-auditor|markRunningSceneBeats" src` ne renvoie rien ;
    - `conversation-transfer`, `global-backup*` et `scene-beat-db` (test d'upgrade du store, `:96`) restent verts ;
    - à la main : ouvrir une conversation qui contient des beats Dirigés, régénérer le dernier message, exporter.
- [ ] README et README.fr : retirer la ligne « Directed mode (experimental) ».
- [ ] Validation par lot. Commit et merge.

---

## Lot D — Dérives des points d'appel et ménage

### Task D1 : une seule pile de récupération

**Files :** `useChatGeneration.ts` (`triggerAiReponse` `:455-504`, Troupe `unified` vers `:1393`), `page.tsx` (`handleContextPreview` `:416-527`), `conversation-context.ts`. Test `agent-shared-context.test.ts`.

**Étapes :**

- [ ] `triggerAiReponse` appelle `buildRetrievalStack({ ..., persistSticky: true })` au lieu du code recopié ; le cache de récupération par beat est conservé.
- [ ] La prévisualisation appelle `buildRetrievalStack({ persistSticky: false })`. Elle reçoit donc `extraScanText`, comme la génération.
- [ ] Dans `buildRetrievalStack`, remplacer `${d.backstory}` par `${d.backstory ?? ''}` (sinon le texte « undefined » peut apparaître).
- [ ] Troupe `unified` :
    - remplir `sceneRetrievalCacheRef` avec la pile déjà construite pour le directeur ;
    - passer `retrievalCacheKey: beatId` à `triggerAiReponse`, ce qui supprime le second calcul.
- [ ] **Décalage d'un tour de la Chronique** (signalé par Neon ; le code le confirme). Le `evicted` de la Chronique est calculé avec l'ancien `historyCutMessageId`, avant que la fenêtre de ce tour ne décide la coupe. Cela vaut pour `buildRetrievalStack` (`:126-131`) comme pour le code recopié de `triggerAiReponse` (`:574-581`).
    - Correctif : `RetrievalStack.chronicle` devient `(budget: number, evictedCount?: number) => Promise<ChronicleResult>`.
    - `buildConversationPayload` (`payload-builder.ts`, appel de `retrieveChronicle`) passe la position de coupe qu'il vient de décider. À défaut, la valeur actuelle est gardée.
- [ ] Tests à écrire :
    - `retrieval stack scans canon text for lorebook keys` ;
    - `backstory-less dossier never renders "undefined"` ;
    - `chronicle covers messages evicted by this turn's cut` : la coupe passe de N à M pendant ce tour, donc la Chronique reçoit `evictedMessageCount === M`.
- [ ] Commit.

### Task D2 : tout appel de fond via `backgroundAICall`

**Files :** `src/components/lorebook/LorebookEditor.tsx` (`handleSummarize` `:142-229`), `src/lib/ai/style-analyzer.ts` (`:72-110`). Test nouveau `style-analyzer.test.ts`.

**Étapes :**

- [ ] `handleSummarize` :
    - appeler `backgroundAICall({ systemPrompt, userPrompt, temperature: 0.3, maxTokens: 2000, disableReasoning: true, thinkTagStrategy: 'strict-remove-blocks' })` ;
    - supprimer le `fetch` direct, l'analyse SSE et le modèle `deepseek-r1-0528:free`.
- [ ] style-analyzer : supprimer la garde « clé OpenRouter » et le paramètre `apiKey`.
- [ ] Test : `extractRepeatedPhrases calls backgroundAICall with only a NanoGPT key`.
- [ ] Commit.

### Task D3 : petites corrections

**Étapes :**

- [ ] **Réglages fantômes.** Supprimer `promptNote`, `promptNoteDepth`, `includeNames`, `banEmojis` et `useAutoSummarization` :
    - dans l'interface de `PresetEditor.tsx` (`:355-367`, `:696-745`) ;
    - dans le mapping d'import `names_in_completion` (`:161`) ;
    - dans `types/preset.ts` (champs et valeurs par défaut).
      Les presets déjà enregistrés gardent ces clés, inoffensives.
- [ ] **`<think>` une seule fois.** Dans `src/app/api/chat/route.ts:177-194`, un état `inThink` :
    - ouvrir `<think>` au premier delta de raisonnement ;
    - fermer `</think>` avant le premier delta de contenu, ou à la fin du flux ;
    - retirer le recollage `replace(/<\/think><think>/g, '')` de `cot-middleware.ts:156`.
    - Test sur la route avec un flux simulé : `reasoning stream yields exactly one <think> block`.
- [ ] **Impersonation interruptible.** `impersonate()` crée un `AbortController`, l'affecte à `abortControllerRef` et passe `signal` au `fetch` (`:1682`). Ainsi, Stop l'arrête.
- [ ] **Code mort et texte périmé.**
    - supprimer la branche morte de `message-quality.ts:208` ;
    - remplacer la ligne d'autorité de `context-builder.ts:568` par `CANON > IN THIS RP > Chronicle > Lorebook`.
- [ ] **Tests lents.** `agent-request-body.test.ts` : réinitialiser la fenêtre du planificateur de fond (`background-scheduler.ts:133-139`) avec `vi.useFakeTimers()` et `vi.advanceTimersByTimeAsync`. Cible : moins d'une seconde pour ce fichier.
- [ ] Validation par lot. Commit et merge.

---

## Lot C — Cache et coûts

### Task C1 : dossiers canon hors du préfixe système

**Files :** `context-builder.ts` (`buildSystemPrompt` `:419-441`, `buildDynamicContextBlock`), `src/lib/ai/canon-context.ts` (`buildCanonOptions`). Test `prompt-cache.test.ts`, `canon-injection.test.ts`.

**Étapes :**

- [ ] Le bloc canon quitte `buildSystemPrompt` et ouvre `buildDynamicContextBlock`, avant le journal. Il n'est pas injecté pendant une impersonation (comportement actuel).
- [ ] Un seul en-tête : `[CANON — ground truth for the characters below, each as of their timeline cap. RP events layer on top and never overwrite it. Never contradict their personality, voice or canonical relationships, and never use knowledge from beyond their cap.]`. Puis, par dossier, `### ${character} (as of ${timelineCap})\n${body}`.
- [ ] Budget de 1200 tokens, en-têtes compris.
- [ ] `buildCanonOptions` trie les dossiers par `stickyCast[name]`, du plus récent au plus ancien (à égalité, par nom). L'ordre alphabétique disparaît.
- [ ] Tests à écrire :
    - `system prompt is byte-identical when the sticky cast changes` ;
    - `canon renders in the dynamic block with one shared header` ;
    - `canon budget counts headers` ;
    - `most recently seen dossier wins when over budget`.
- [ ] Commit.

### Task C2 : mesurer le cache réel

**Files :** `src/lib/ai/usage-sentinel.ts`, `src/components/chat/ContextPreviewPanel.tsx`, `src/app/api/chat/route.ts` (branche NanoGPT `:112-135`).

**Interfaces :** `export function cacheHitRatio(messages: Message[], last = 10): number | null` : somme des `usage.cachedTokens` divisée par la somme des `usage.promptTokens` sur les `last` derniers messages assistant ayant un usage réel (non `estimated`). Renvoie `null` s'il n'y en a aucun.

**Étapes :**

- [ ] Tests à écrire :
    - `cacheHitRatio averages real usages and ignores estimated ones` ;
    - `null without data`.
- [ ] La prévisualisation affiche « Cache (10 derniers messages) : N % », ou « non mesuré ».
- [ ] NanoGPT : ajouter `stream_options: { include_usage: true }`. Si `create` échoue avec le statut 400, réessayer une fois sans l'option.
    - Test : route avec un client OpenAI simulé qui rejette `stream_options` → second appel sans l'option, réponse diffusée normalement.
- [ ] Commit.

### Task C3 : modèles par défaut vivants

**Files :** `background-ai.ts` (`FREE_MODELS` `:51-56`, `pickNanogptBackgroundModel` `:134-144`), `settings-store.ts` (`:42-57`, `:239`), `src/lib/ai/canon-retrieval.ts:63`. Test `background-ai*.test.ts`.

**Étapes :**

- [ ] Lire les identifiants réels avec `curl -s https://openrouter.ai/api/v1/models` (public, sans clé) au moment de l'exécution.
- [ ] Changements :
    - `FREE_MODELS = ['openrouter/free']` ;
    - `activeModel` par défaut : `'openrouter/free'`, ajouté à `DEFAULT_MODELS` sous le nom « Gratuit (routeur OpenRouter) », `isFree: true`, pour que le sélecteur le connaisse ;
    - canon : `'google/gemini-3.8-flash'`, si présent dans la liste ;
    - `DEFAULT_MODELS` : remplacer `gemini-3.1-pro-preview` par le Gemini Pro listé, s'il a changé.
- [ ] Les réglages déjà enregistrés ne changent pas.
- [ ] `pickNanogptBackgroundModel` ignore `/thinking/i` en choix automatique.
- [ ] Tests à écrire :
    - `auto-pick skips thinking variants` ;
    - `free chain is the openrouter/free router`.
- [ ] Validation par lot. Commit et merge.

---

## Lot L — Lorebooks v2

### Task L1 : correspondance lexicale à la place des embeddings

**Files :** `context-builder.ts` (`getActiveLorebookEntries` `:36-142`), `src/lib/ai/rag-service.ts`, appelants de `resolveActiveLorebookEntries`, `package.json`, `src/hooks/useAppInitialization.ts`. Delete `src/lib/ai/embedding-service.ts` et `embedding-service.test.ts`.

**Étapes :**

- [ ] La correspondance passe par `foldText` et `textHasKey` (B3) sur le texte scanné. Les entrées `case_sensitive: true` gardent le `includes` brut.
- [ ] Retirer l'option `matchWholeWords` de l'interface : la correspondance se fait toujours par mots entiers. Le champ stocké est ignoré.
- [ ] Supprimer :
    - `hybridLorebookSearch` ;
    - les paramètres `hybrid` et `queryText` ;
    - `@xenova/transformers` (`npm uninstall @xenova/transformers`) ;
    - les réglages de seuils sémantiques éventuels (faire un grep de `getSimilarityThresholds` et `semantic`).
- [ ] Au démarrage, appeler une seule fois `caches.delete('transformers-cache')`, dans un try/catch, pour libérer les ~118 Mo déjà téléchargés sur l'iPhone.
- [ ] Tests :
    - `keyword entry fires on accented plural` ;
    - `recursive scanning still chains`.
    - Les tests existants de `context-builder` et `rag-service` restent verts une fois les cas hybrides retirés.
- [ ] Commit.

### Task L2 : entrées du monde propres à la conversation

**Files :** `src/types/character.ts` (`LorebookEntry`), `src/types/chat.ts` (`Conversation`), `chat-store.ts`, `rag-service.ts`, `conversation-context.ts`. Test `conversation-transfer.test.ts`, `rag-data-loader.test.ts`.

**Interfaces (produces) :**

- `LorebookEntry` reçoit `title?: string; source?: 'auto' | 'manual'; updatedAt?: number`.
- `Conversation.worldEntries?: LorebookEntry[]`.
- `chat-store.setWorldEntries(conversationId: string, entries: LorebookEntry[]): void`. Elle persiste par `saveConversation`, comme `setRpJournalForCharacter`.
- `resolveActiveLorebookEntries` prend `extraEntries?: LorebookEntry[]`, ajoutées aux entrées de la carte. `buildRetrievalStack` et l'impersonation passent `conversation.worldEntries`.

**Pourquoi par conversation :** c'est la même séparation que canon / journal. Ce que découvre une partie ne doit pas réécrire la carte partagée par les autres parties.

**Étapes :**

- [ ] Tests à écrire :
    - `world entries fire like card entries` ;
    - `worldEntries survive export/import` ;
    - `worldEntries survive a global backup round-trip`.
- [ ] Implémenter. Commit.

### Task L3 : extracteur unique, automatique et meilleur

**Files :** `src/lib/lorebook-extractor.ts`, `useChatGeneration.ts` (`send` `:1477-1511`), `src/stores/lorebook-store.ts`. Test nouveau `story-developments.test.ts`.

**Interfaces (produces) :**

- `export interface WorldUpsert { title: string; keys: string[]; content: string; category?: LorebookCategory }`.
- `export interface StoryDevelopments { characterNotes: { character: string; note: string }[]; world: WorldUpsert[] }`.
- `export async function extractStoryDevelopments(aiResponse: string, ctx: { roster: string[]; userName: string; existing: LorebookEntry[]; cardKnown: string[] }): Promise<StoryDevelopments>`. Fonctionnement :
    - un seul `backgroundAICall` : temperature 0,2, `maxTokens` 2000, `disableReasoning` ;
    - `existing` = les `worldEntries` de la conversation, seules cibles des mises à jour. Le modèle reçoit le contenu de celles dont une clé apparaît dans `aiResponse` (via `textHasKey`), et seulement les titres des autres, 40 au maximum ;
    - `cardKnown` = la première clé de chaque entrée de la carte, présentée comme « déjà connu, ne pas recréer ». Les entrées de la carte ne sont jamais modifiées ;
    - en cas d'échec, il renvoie des listes vides.
- `export function applyWorldUpserts(existing: LorebookEntry[], upserts: WorldUpsert[], excludeNames: string[]): LorebookEntry[]`. Règles :
    - une entrée correspond si son titre replié est le même, ou si elle partage une clé repliée ;
    - si elle correspond : contenu remplacé, clés fusionnées et dédoublonnées, `source: 'auto'`, `updatedAt` mis à jour ;
    - **une entrée `source: 'manual'` n'est jamais écrasée** ;
    - un titre égal à un nom du roster ou du persona est ignoré ;
    - sinon l'entrée est ajoutée avec `enabled: true`.

**Prompt :** monde uniquement : lieux, factions, objets, règles ou magie, événements marquants. Jamais un personnage du roster ni le joueur. Contenu de 80 mots au plus, au présent, dans la langue du RP. Clés : 1 à 5 alias. Mettre à jour plutôt que dupliquer.

**Étapes :**

- [ ] Tests à écrire :
    - `upsert merges by accent-folded title` ;
    - `upsert never overwrites manual entries` ;
    - `upsert skips roster names` ;
    - `keys are merged without duplicates` ;
    - `malformed model JSON yields empty developments` ;
    - `extractor runs with only a NanoGPT key` (`backgroundAICall` mocké, sans `apiKey` passé).
- [ ] Dans `send()` :
    - un seul appel pour toutes les cartes quand `lorebookAutoExtract` est actif ;
    - `characterNotes` → `appendRpJournal`, uniquement pour les cartes canon ;
    - `world` → `setWorldEntries(applyWorldUpserts(...))`.
- [ ] **Consolidation du journal** (remplace le plafond retiré du lot A3) : `export async function consolidateJournal(character: string, notes: string[]): Promise<string[] | null>` dans `lorebook-extractor.ts`.
    - Déclenchée après l'ajout des `characterNotes`, quand un personnage dépasse 12 notes.
    - Un `backgroundAICall` réécrit toutes les notes sauf les 4 plus récentes en 6 faits durables au plus : encore vrais maintenant, sans les épisodes résolus ou passagers, dans la langue du RP.
    - Résultat : `[...faits durables, ...4 plus récentes]`, via `setRpJournalForCharacter`. En cas d'échec : `null`, le journal ne change pas.
    - L'injection retrouve ensuite un plafond de 12 notes par personnage et 800 tokens (comme l'ancien A3), sans perte, puisque l'ancien est consolidé.
    - Tests : `consolidation keeps the 4 newest notes verbatim`, `failure leaves the journal unchanged`, `durable facts survive later injection caps`.
- [ ] Supprimer `extractLorebookEntries`, `extractRpDevelopments`, ainsi que la file de suggestions (`addSuggestions`, `acceptSuggestion` et son interface). Les données déjà stockées ne sont pas effacées.
- [ ] Commit.

### Task L4 : édition simple sur mobile + « Ajouter au lorebook »

**Files :** `LorebookEditor.tsx`, `src/components/chat/ChatBubble.tsx` (menu d'actions), `lorebook-store.ts` (`updateLorebook` `:63`).

**Étapes :**

- [ ] L'éditeur montre deux listes : « Ce RP (auto) » (`worldEntries`) et « Carte » (`character_book`). Badge « auto » ou « modifié ».
- [ ] Formulaire d'une entrée en mode simple : Titre, Texte, Mots-clés en puces, préremplis. Si les clés sont vides, `[titre]`.
- [ ] Tous les autres champs (priorité, ordre, position, sensible à la casse, catégorie) passent sous « Avancé », replié.
- [ ] Une modification manuelle passe l'entrée en `source: 'manual'`.
- [ ] Plein écran sous 640 px, avec le même schéma que les autres éditeurs plein écran (`useMobileViewport`, `Sheet` ou `EditorOverlay`).
- [ ] `ChatBubble` reçoit l'action « Ajouter au lorebook » :
    - `extractStoryDevelopments` sur ce message, partie monde seulement, puis `applyWorldUpserts`, puis `setWorldEntries` ;
    - notification « N entrée(s) ajoutée(s) ou mise(s) à jour ».
- [ ] Correctif : l'import de l'éditeur passe par `updateLorebook`, qui ne sauvegarde pas. Le faire persister comme `addEntry`.
- [ ] Si le preset actif a `useLorebooks: false`, l'éditeur affiche en tête « Les lorebooks sont désactivés dans ton preset » avec un bouton « Activer ». Les `worldEntries` obéissent au même réglage. Sans ce bandeau, l'utilisateur, qui ne s'en servait plus, pourrait avoir des entrées qui ne se déclenchent jamais sans le savoir.
- [ ] Vérification à la main en 390 px :
    - créer une entrée en 3 gestes au plus ;
    - le clavier ne masque pas le champ actif ;
    - l'action de la bulle crée une entrée.
- [ ] Validation par lot. Commit et merge.

---

## Lot M — Mode MJ (remplace le mode Dirigé)

**Principe.** Le joueur n'attend pas plus qu'en mode normal. L'écrivain reste le modèle principal, en streaming, avec le preset de l'utilisateur : la qualité d'écriture est donc celle du mode normal. La mise en scène vient d'un plan du MJ, calculé en arrière-plan juste après chaque beat, pendant que le joueur lit. Ce plan contient :

- les intentions de chaque personnage présent ;
- la pression du monde ;
- les fils ouverts de la Chronique (B2) ;
- le personnage canon dont c'est le moment d'entrer en scène.

Au tour suivant, l'écrivain fait d'abord réagir le monde à l'action du joueur, puis utilise le plan. Sans plan frais (premier beat, plan en retard ou en échec), on garde le directeur synchrone actuel. C'est le style `unified` de la Troupe, renommé « MJ ». Le style « Tours » ne change pas.

### Task M1 : module `gm-plan.ts`

**Files :** Create `src/lib/ai/gm-plan.ts`, test `src/lib/__tests__/gm-plan.test.ts`.

**Interfaces (produces) :**

```ts
export interface GmPlan {
    forMessageId: string;
    createdAt: number;
    sceneGoal?: string;
    agendas: { name: string; intent: string }[]; // ≤ 5, noms du roster (ou entrants)
    pressure?: string;
    threads: string[]; // threads ≤ 4
    introduce?: string;
    sceneChange?: SceneChange; // SceneChange de scene-orchestrator.ts
}
export function buildGmPlannerContract(p: {
    roster: string[];
    userName: string;
    dueToAppear?: string[];
    openThreads?: string[];
    arcNextBeat?: string;
}): string;
export function parseGmPlan(raw: string, forMessageId: string, roster: string[]): GmPlan | null;
export function freshPlan(
    plan: GmPlan | undefined,
    lastAssistantId: string | undefined
): GmPlan | null;
export function planToEnsemble(plan: GmPlan): {
    sceneGoal?: string;
    directions: { name: string; direction: string }[];
    pressure?: string;
    threads?: string[];
    introduce?: string;
};
```

**Contrat (anglais) :**

- « You prepare the NEXT beat BEFORE the player acts. »
- JSON attendu `{sceneGoal, agendas, pressure, threads, introduce, sceneChange}`.
- `agendas` : ce que chaque personnage présent veut maintenant, et ce qu'il fera si le joueur ne fait rien.
- `pressure` : la prochaine chose que fait le monde.
- `threads` : au plus 4 fils, choisis parmi ceux qu'on lui donne.
- `introduce` : seulement parmi `dueToAppear`.
- « Never decide the player's actions, words or feelings. »

**Étapes :**

- [ ] Tests à écrire :
    - `parseGmPlan returns null on garbage` ;
    - `drops agendas for unknown names` ;
    - `caps agendas 5 / threads 4 / strings 300 chars` ;
    - `freshPlan null when the last assistant id differs` ;
    - `planToEnsemble maps agendas to directions`.
- [ ] Implémenter. Le parse réutilise l'extracteur JSON tolérant existant (celui de `parseDirectorResponse`, `scene-orchestrator.ts:110`). Commit.

### Task M2 : planifier après chaque beat MJ

**Files :** `gm-plan.ts` (`planNextBeat`), `post-beat.ts`, `chat-store.ts`, `src/types/chat.ts`. Test `gm-plan.test.ts`.

**Interfaces :**

- `Conversation.gmPlan?: GmPlan`.
- `chat-store.setGmPlan(conversationId: string, plan: GmPlan | undefined): void`.
- `export async function planNextBeat(p: { character: CharacterCard; conversationId: string; afterMessageId: string; history: Message[] }): Promise<GmPlan | null>`. Fonctionnement :
    - `buildRetrievalStack` puis `buildAgentPayload` avec le contrat ;
    - `backgroundAICall({ messages, disableReasoning: true, priority: 'background' })`, ce qui consomme le quota NanoGPT ;
    - ne lève jamais d'erreur et journalise `[GM] plan ready for <id>` ;
    - preset, lorebook, persona et réglage de la mémoire sont lus dans les stores (`getState()`), comme le fait déjà `post-beat.ts` ;
    - `dueToAppear` vient de `buildCanonOptions` ;
    - `openThreads` est celui du dernier L1 ou L2 de la branche (B2).

**Étapes :**

- [ ] `runPostBeatAnalyses` appelle `planNextBeat` si :
    - la conversation a `sceneMode` et `(sceneStyle ?? 'turns') === 'unified'` ;
    - ce n'est pas une impersonation ;
    - `finalContent` n'est pas vide.
      Les régénérations comptent aussi (hors garde `skipBeatAnalyses`).
- [ ] Le plan est enregistré par `setGmPlan`.
- [ ] Tests à écrire :
    - `planNextBeat returns null and does not throw when the route fails` ;
    - `works with only a NanoGPT key` (`backgroundAICall` mocké).
- [ ] Commit.

### Task M3 : l'écrivain utilise le plan

**Files :** `useChatGeneration.ts` (`runSceneBeat`, branche `unified`), `src/lib/ai/payload-builder.ts` (type `sceneEnsemble` `:114-121`, bloc `:475-490`), `SceneBar.tsx`. Test `gm-plan.test.ts`, `preset-injection.test.ts`.

**Interfaces :**

- `sceneEnsemble` reçoit `pressure?: string; threads?: string[]; introduce?: string`.
- `export async function resolveUnifiedDecision(plan: GmPlan | null, fallback: () => Promise<DirectorDecision>): Promise<DirectorDecision>` dans `gm-plan.ts`. Avec un plan : `sceneChange`, les directions et `sceneGoal` viennent du plan, sans appel. Sinon : `fallback()`.

**Bloc ENSEMBLE, lignes ajoutées :**

- « The player's latest action comes first: make the world and the characters react to it; adapt or drop the directions below when they no longer fit. Never act, speak or decide for {{user}}. » (toujours en mode MJ) ;
- « World pressure (use it if the player's action leaves room): … » ;
- « Open threads to keep alive: … » ;
- « May enter the scene now: … ».

**Étapes :**

- [ ] Tests à écrire :
    - `resolveUnifiedDecision does not call the fallback with a fresh plan` ;
    - `calls it without one` ;
    - `ensemble block carries pressure, threads and the player-first rule`.
- [ ] `runSceneBeat` `unified` :
    - `lastAssistantId` = dernier message assistant de la branche avant le nouveau message du joueur ;
    - `freshPlan(conv.gmPlan, lastAssistantId)` puis `resolveUnifiedDecision(plan, () => directorDecide(...))` ;
    - si le plan est frais, `sceneEnsemble` reçoit aussi `pressure`, `threads` et `introduce` de `planToEnsemble(plan)` ;
    - le roster est mis à jour par `applySceneChange` comme aujourd'hui.
- [ ] **Limites connues, acceptées :**
    - régénérer un beat MJ repasse par le directeur synchrone, car le plan a déjà été remplacé par celui du beat régénéré ;
    - si le joueur répond avant la fin du plan, même chose.
      Dans les deux cas, ça fonctionne, c'est seulement plus lent.
- [ ] **Coût :** quand le plan est frais, le planificateur remplace l'appel du directeur. Le nombre d'appels par beat ne change pas, et le planificateur consomme le quota NanoGPT plutôt que de l'attente.
- [ ] `SceneBar` : le bouton du style `unified` s'appelle « MJ », avec l'info-bulle « Un seul passage, mis en scène par le MJ, aussi rapide qu'une réponse normale ».
- [ ] Vérification à la main sur une carte canon réelle :
    - le temps jusqu'au premier mot en MJ est comparable au mode normal à partir du 2e beat ;
    - la console affiche `[GM] plan ready` après chaque beat ;
    - en coupant le réseau du fond, le beat part quand même.
- [ ] Validation par lot. Commit et merge.

---

## Lot E — Hygiène open source et mises à jour mineures

### Task E1 : compatibilité fournisseurs

**Étapes :**

- [ ] `route.ts`, branche OpenAI : `max_completion_tokens` remplace `max_tokens`.
    - Test : `openai body uses max_completion_tokens`.
- [ ] Prefill Claude :
    - vérifier d'abord dans la documentation Anthropic, avec le skill `claude-api`, quels modèles Claude refusent le prefill d'assistant ;
    - si c'est confirmé, `supportsPrefill` exclut `/claude/i` (`useChatGeneration.ts:1783`), et `continue` passe par la continuation sur place.
- [ ] `openrouter-request.ts` `applyClaudeCacheBreakpoints` : `ttl: '1h'` sur le point d'arrêt 0 (système) seulement. Commentaire : une écriture à 1 h coûte environ 2 fois l'entrée.
    - Test : `system breakpoint carries ttl 1h`.
- [ ] `tsconfig.json` : `"typeRoots": ["./node_modules/@types"]`. On garde quand même `@types/minimatch`.

### Task E2 : mises à jour mineures

- [ ] `npm i next@16.5.1 eslint-config-next@16.5.1 react@19.3.1 react-dom@19.3.1`, puis validation par lot et démarrage rapide de `npm run dev`. Pas de version majeure (openai 7, lucide 1, framer-motion 15, vitest 5) sans besoin réel.

### Task E3 (conditionnelle) : sortir le transport de `useChatGeneration.ts`

- [ ] Seulement si le fichier dépasse encore 1 200 lignes après les lots R et D.
- [ ] Déplacer `runBatchedGeneration`, `resumeBatchReply`, `postProcessReply` et la lecture du flux vers `src/lib/ai/chat-transport.ts` (fonctions pures, sans React), avec un test du découpage du flux.
- [ ] Validation par lot. Commit et merge.

## Lot F — Documentation finale

- [ ] `Docs/RAG_System_Documentation.md` : à réécrire.
    - **Sections à mettre à jour :**
        - DB v10 avec les ancres ;
        - fils ouverts et rappel des faits ;
        - canon en zone dynamique ;
        - lorebooks lexicaux et `worldEntries` ;
        - plus d'embeddings ;
        - Mode MJ ;
        - routage NanoGPT / OpenRouter ;
        - Batch.
    - **Nouvelle section « Un tour = quels appels » :**
        - _Normal :_ 1 appel principal en streaming ; 1 extracteur ; 1 analyse des relations (cartes canon) ; 0 à 3 résumés quand ils sont dus ; récupération web d'un dossier quand un nouveau PNJ apparaît.
        - _MJ :_ la même chose, plus 1 planificateur en arrière-plan. Le directeur ne tourne que sans plan frais.
- [ ] README et README.fr :
    - Mode MJ ;
    - lorebooks sans modèle ;
    - retirer la ligne sur multilingual-e5 et le remerciement à Transformers.js.
- [ ] `AGENTS.md` :
    - les ancres de résumé ;
    - `worldEntries` par conversation ;
    - le canon dans le bloc dynamique ;
    - `gmPlan`.
- [ ] Commit et merge.

## Vérification de bout en bout

- **À chaque lot :** `npm run format:check && npm run lint && npm run type-check && npm test && npm run build`, tout vert.
- **Avant le lot A :** faire une sauvegarde globale de l'iPhone. Après les lots A, L et M, sur l'iPhone :
    - ouvrir la plus longue conversation ;
    - vérifier que le panneau Mémoire montre tous les résumés ;
    - créer une branche et vérifier qu'aucun résumé ne fuit ;
    - jouer 3 tours en MJ ;
    - ajouter une entrée de lorebook depuis une bulle ;
    - lancer une sauvegarde globale puis une restauration en mode vérification (sans écriture).
- **Revue :** Claude relit chaque lot (diff complet, validations relancées) avant le merge.

## Exécution (choix de l'utilisateur, 15/12)

**Neon code, Claude orchestre et corrige.** L'usage de Claude coûte plus cher que celui d'Antigravity, donc Claude ne tape pas le code des lots.

Pour chaque lot, dans l'ordre du tableau :

1. **Claude** écrit un brief court dans `.brainstorm/lot-<X>.md`. Il pointe vers la section du lot dans `Docs/superpowers/plans/2026-12-15-review-fixes.md` et précise : la branche `review/lot-<X>` partie de `main` à jour, le TDD, les validations, un commit par tâche, aucun push, aucun merge.
2. **Neon** (Orca, `--agent antigravity --model gemini-4-neon-high`) implémente le lot sur cette branche, puis rend la main avec `worker_done` et un résumé.
3. **Claude** relit le diff entier et relance la validation par lot. Les petits écarts, il les corrige lui-même dans un commit à part. Les gros, il les renvoie à Neon avec la liste précise. Points relus en priorité : les données (migration v10, import et export, sauvegarde), puis le respect des interfaces du plan.
4. Quand tout est vert, **Claude** fait `git fetch` et merge `origin/main` dans la branche, revalide, puis avance `main` en local. Le push reste soumis à l'accord de l'utilisateur.

**Ce que fait l'utilisateur :**

- approuver dans le terminal de Neon ses demandes de permission (option « toujours autoriser dans cette conversation ») ;
- faire les vérifications à la main sur l'iPhone aux étapes indiquées ;
- autoriser les pushs.

Les vérifications dans le navigateur du PC sont faites par Claude. Neon peut les préparer, par exemple avec un fichier d'export de test.
