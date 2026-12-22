# AGENTS.md — Guide NexusAI

## Commandes

- `npm run dev` — serveur de développement Next.js
- `npm run type-check` — vérification TypeScript (`tsc --noEmit`)
- `npm run lint` — ESLint
- `npm test` — suite Vitest (`vitest run`)
- `npm run format:write` / `npm run format:check` — Prettier
- `npm run build` — build de production Next.js

Validation par tâche : `npm run type-check && npm run lint && npm test`.
Validation par lot : ajouter `npm run format:write && npm run format:check && npm run build`.

## Règles maison

- **Données (IndexedDB, ~30 000 messages sur iPhone) :** ne jamais faire `getAll` sur un store entier — toujours passer par un index ou un curseur. Ne jamais supprimer un store dans une migration. Les restaurations restent additives. Utiliser la constante `DB_VERSION` (`src/lib/db.ts`), jamais une valeur en dur dans les tests.
- **Langues :** textes d'interface en français ; prompts aux modèles en anglais.
- **Fins de ligne :** le dépôt est en CRLF ; garder Prettier en `endOfLine: auto` (`.prettierrc`).
- **Dépendance `@types/minimatch` :** doit rester dans `package.json` pour masquer le stub ancêtre `C:\Users\noahc\node_modules\@types\minimatch`.
- **Git & `main` :** l'utilisateur pousse sur `main` en parallèle. Toujours `git fetch` et merger `origin/main` dans la branche avant d'avancer `main`. Aucun `git push` sans accord explicite.

## Carte de l'architecture

- **Prompt en 3 zones :**
    1. Préfixe système stable (optimisé pour le prompt caching).
    2. Historique glissant (messages de la branche active dans la fenêtre de contexte).
    3. Bloc dynamique en fin de contexte (dossiers/contexte dynamique, Chronique, journal RP, lorebook, directives).
- **Chronique L0 / L1 / L2 :** résumés hiérarchiques — Fragments L0 (~10 msgs) → Sections L1 (~50 msgs) → Arcs L2 (~150 msgs), rattachés à leur branche via une ancre (`anchorMessageId`) et stockés dans `summaries`.
- **Ancres de résumé (DB v10) :** chaque résumé porte `anchorMessageId` (dernier message couvert) ; `isSummaryOnBranch` le rattache à la branche active. `branchPath` n'existe plus que dans les anciens fichiers importés.
- **Séparation canon / journal :** le canon (store `canon`, par œuvre et personnage) porte la vérité d'origine partagée ; le journal (`rpJournal`, par conversation) enregistre les évolutions propres à chaque partie sans réécrire la carte.
- **Canon dans le bloc dynamique :** les dossiers canon ne sont plus dans le préfixe système (le cache ne casse plus quand la distribution change).
- **Lorebooks :** correspondance lexicale sans modèle (`lexical-match.ts`). Les entrées de la carte sont partagées ; `Conversation.worldEntries` porte celles de la partie, remplies par `extractStoryDevelopments`. Une entrée `source: 'manual'` n'est jamais écrasée.
- **Mode MJ :** style `unified` de la Troupe. `planNextBeat` prépare en fond `Conversation.gmPlan` après chaque beat ; un plan frais remplace le directeur, sinon le directeur synchrone sert de repli. Un plan n'ajoute que des entrées au roster, jamais de sortie.
- **Choix du modèle :** toujours passer par `selectModel` (fournisseur et modèle ensemble, 5 récents). `favoriteModels` et `recentModels` sont facultatifs dans les réglages enregistrés. Le panneau « IA » du téléphone (`AiSheet`) et la liste complète partagent `model-list.ts`.
- **Effort de réflexion :** une seule source, `useReasoningEffort` ; `effortOptions` ne propose que ce que `clampReasoningEffort` enverrait vraiment.
- **Discussions :** `lastExcerpt` (extrait affiché dans la liste) est écrit par `setConversationExcerpt` sans toucher `updatedAt`. `titleEdited` marque un titre choisi. `removeConversation` bloque toute écriture tardive dans la discussion supprimée.
- **Carte des branches :** `buildBranchMap` replie l'histoire en passages sans choix, `branchRows` donne les lignes à dessiner (`branch-map.ts`, sans récursion le long de l'histoire). `openBranch` affiche une version et sa suite ; `navigateToMessage` arrête l'histoire à un message, la suite reste « masquée ».
- **Images du README :** `Docs/images`, faites avec une histoire et des portraits inventés ; jamais de vraies données ni de personnages protégés.
- **Défilement :** `nextStick` (`stick-to-bottom.ts`) décide si la liste suit la réponse ; le geste du lecteur passe avant la distance. Toute descente automatique passe par `scrollToBottom`, qui mémorise la position.
- **Photo de persona :** 128 px et 12 000 caractères au plus (`PERSONA_AVATAR`), car les réglages vivent dans `localStorage` avec 5 copies d'historique.
- **Appels de fond :** tout appel auxiliaire passe par `backgroundAICall` (`src/lib/ai/background-ai.ts`). Routage : NanoGPT d'abord, puis repli sur OpenRouter. Aucun composant n'appelle un fournisseur directement.

## Pièges connus

- `loadConversations` doit rester un spread pour préserver l'ensemble des champs de chaque conversation.
- **Gemini ≥ 3.6** renvoie `400` si le dernier tour est un tour modèle : le prefill est envoyé comme instruction finale (tour utilisateur), jamais en tour assistant terminal.
- **`openrouter:web_search`** expire (`504`) quand `service_tier: flex` est activé.
- **Récupération du cast :** n'utilise jamais la recherche web (pour préserver les fan-fictions et univers personnalisés).
- **DeepSeek** recrache l'outil serveur web dans sa sortie : utiliser le plugin `web` à la place.
- **API Batch :** respecter l'ordre des clés `endpoint`, `model`, `requests`.
- **NanoGPT :** le quota compte les tokens d'entrée par semaine ; `/api/v1/models` répond sans valider la clé API.
- **Niveau de raisonnement :** l’effort choisi dans le preset est ajusté par modèle (`clampReasoningEffort`, d’après les métadonnées des listes de modèles OpenRouter et NanoGPT) ; `none` n’est jamais envoyé à un modèle dont la réflexion est obligatoire, et les appels de fond ne reçoivent pas l’effort du preset.
