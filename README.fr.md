<div align="center">

<img src="Docs/images/banner.fr.webp" alt="NexusAI : des histoires de roleplay qui se souviennent, bifurquent et restent fidèles aux personnages. Trois écrans de téléphone montrent la bibliothèque, une discussion et la carte des branches." />

<br />

**Une app de roleplay pour les longues histoires à plusieurs personnages.**<br />
Apporte tes cartes de personnages et ta clé API. Tes histoires restent sur ton appareil.

[![CI](https://github.com/NoahCherel/NexusAI/actions/workflows/ci.yml/badge.svg)](https://github.com/NoahCherel/NexusAI/actions/workflows/ci.yml)
[![Licence : MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React 19](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-iPhone%20%26%20Android-5a0fc8)

[**Essayer en ligne**](https://nexus-ai-ecru-xi.vercel.app) · [**Lancer chez toi**](#essayer) · [**Fonctionnalités**](#fonctionnalités) · [English](README.md)

</div>

## Pourquoi NexusAI

La plupart des apps de roleplay sont faites pour une courte discussion avec un seul personnage.
NexusAI vise l'inverse : des milliers de messages, plusieurs personnages en scène, et des cartes
qui décrivent un univers entier.

- **Elle se souvient.** Les anciens messages sont condensés en résumés que tu peux lire et
  modifier, au lieu de disparaître quand le modèle manque de contexte.
- **Elle bifurque.** Chaque réponse régénérée est gardée. Une carte montre où ton histoire s'est
  séparée, et tu peux reprendre n'importe quelle
  version.
- **Elle reste fidèle aux personnages.** Pour une carte tirée d'une œuvre, les faits sur ses
  personnages sont rangés à part de ce qui se passe dans _ton_ histoire : l'un n'écrase jamais
  l'autre.
- **Elle t'appartient.** Pas de compte, pas de base de données sur un serveur. Ta bibliothèque vit
  dans ton navigateur, et tes clés API y sont chiffrées.

## Aperçu

<table>
<tr>
<td width="33%" align="center" valign="top"><img src="Docs/images/chat.webp" alt="Discussion avec la narration en italique et les dialogues en texte droit" /><br /><b>Discussion</b><br />La narration et les dialogues se distinguent. Jetons et coût sous chaque réponse.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/branches.webp" alt="Carte des branches : une ligne violette pour l'histoire affichée, avec les autres versions sur le côté" /><br /><b>Carte des branches</b><br />Suis la ligne violette. Ouvre n'importe quelle autre version, même s'il y en a beaucoup.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/memory.webp" alt="Écran Mémoire avec un arc déplié en sections" /><br /><b>Mémoire</b><br />Les arcs contiennent des sections, elles-mêmes faites de fragments. Tout est modifiable.</td>
</tr>
<tr>
<td width="33%" align="center" valign="top"><img src="Docs/images/model-picker.webp" alt="Panneau avec les niveaux d'effort et les modèles favoris" /><br /><b>Modèle et effort</b><br />Change de modèle ou d'effort en deux touches, avec tes favoris en premier.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/relations.webp" alt="Écran Relations avec quatre jauges" /><br /><b>Relations</b><br />Confiance, affection, respect et attirance, dans chaque sens, avec la raison de chaque changement.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/library.webp" alt="Bibliothèque de personnages avec un dossier" /><br /><b>Bibliothèque</b><br />Importe des cartes, range-les dans des dossiers, reprends où tu en étais.</td>
</tr>
</table>

<sub>Histoire et portraits créés pour cette page. Ils ne sont pas fournis avec l'app.</sub>

## Essayer

**Il te faut** une clé API [OpenRouter](https://openrouter.ai/keys), NanoGPT ou OpenAI. Avec
OpenRouter, tu peux commencer avec des modèles gratuits : l'app choisit son routeur gratuit par
défaut.

**En ligne.** Ouvre la [version en ligne](https://nexus-ai-ecru-xi.vercel.app) et suis l'écran de bienvenue : ajoute ta clé,
importe un personnage, joue. Ta clé passe par ce serveur avant d'arriver au fournisseur : pour un
usage régulier, [héberge ta propre copie](#héberger-ta-propre-instance). C'est gratuit avec
l'offre hobby de Vercel.

**Sur ton ordinateur.** Avec Node.js 22 (20 et plus fonctionnent) :

```bash
git clone https://github.com/NoahCherel/NexusAI.git
cd NexusAI
npm install
npm run dev
```

Ouvre <http://localhost:3000>. Il n'y a rien à configurer. Pour une version de production :
`npm run build && npm start`.

**Premiers pas dans l'app**

1. **Réglages → Connexions** : ajoute ta clé API.
2. **Importer** : choisis un fichier de carte, colle un lien, ou parcours le catalogue Chub.
3. Touche le personnage et écris ton premier message.

## Fonctionnalités

### Personnages

- Importe des fichiers **Character Card V2** (PNG ou JSON), ou colle un lien **Chub.ai /
  CharacterHub, JannyAI, Pygmalion, RisuAI Realm ou AICharacterCards**.
- Parcours le **catalogue Chub** depuis l'app : recherche, tri, filtres par tags, aperçu complet
  avant import.
- Range tes personnages dans des dossiers ; modifie la carte, y compris ses exemples de dialogue
  et son prompt système.

### Conversations

- **Branches** : régénère, passe d'une version à l'autre, et vois-les toutes sur une **carte des
  branches** qui reste lisible avec des centaines d'embranchements. Reviens à n'importe quel
  message sans perdre la suite.
- Modifie, continue, réessaie, ou laisse l'IA **rédiger ton prochain message** avec la voix de ta
  persona.
- Renomme tes discussions et reconnais-les à leur dernière phrase.
- Des **personas** attachées à chaque message : changer de persona ne réécrit jamais
  l'historique.
- **Aperçu du contexte** : vois exactement ce qui sera envoyé au modèle, zone par zone, avec le
  nombre de jetons.

### Scènes à plusieurs personnages

- **Mode Troupe** : un réalisateur IA choisit qui parle et donne une direction à chaque
  personnage, une bulle par personnage.
- **Mode MJ** : toute la scène en un seul passage, aussi vite qu'une réponse normale. Pendant
  que tu lis, un maître du jeu prépare la suite en arrière-plan (ce que veut chaque
  personnage, ce que fait le monde ensuite, les fils ouverts, qui doit entrer en scène). Ton
  action passe toujours en premier ; le plan s'y adapte.

### Mémoire et continuité

- **Chronique** : des résumés faits en arrière-plan, regroupés en fragments, sections et arcs,
  chacun lié aux messages qu'il couvre et modifiable à la main.
- **Lorebooks** sans modèle à télécharger : les mots-clés se déclenchent sur des mots entiers,
  sans tenir compte des accents, de la casse ni des élisions. Chaque partie remplit son propre
  lorebook automatiquement (lieux, factions, objets, événements) sans toucher à la carte
  partagée ; une entrée modifiée à la main n'est jamais écrasée. Éditeur pensé pour le mobile,
  et action « Ajouter au lorebook » sur chaque message.
- **Univers canon** : pour les cartes « œuvre entière », des fiches canoniques des personnages
  récupérées sur le web et arrêtées au moment de l'histoire, un casting, et une boussole d'arc
  qui suit où en est le récit.
- **Relations** : des liens orientés (A→B n'est pas B→A) sur quatre axes — confiance, affection,
  respect, attirance — mis à jour après chaque scène, par petites étapes justifiées.
- **Anti-enlisement** : repère les scènes qui tournent en rond et relance le tour suivant.
- Un bloc-notes de travail et des notes par conversation.

### Modèles et coûts

- **OpenRouter**, **NanoGPT** (modèles de l'abonnement et quota en direct) et **OpenAI**.
- Modèles favoris et récents, et un réglage d'**effort de réflexion** qui ne propose que les
  niveaux acceptés par le modèle.
- Avec OpenRouter : modèles **Batch** (`:batch`, moitié prix), palier flex, coût réel par message
  et **budget hebdomadaire** optionnel.
- **Cache de prompt** : le prompt est découpé en un début stable, une fenêtre d'historique et un
  bloc dynamique, pour que les fournisseurs réutilisent le début en cache d'un tour à l'autre.
- Presets d'échantillonnage, avec import de presets JSON au format SillyTavern et prise en charge
  du prefill.

### Tes données

- Stockées dans **IndexedDB** et **localStorage** ; les clés API sont chiffrées en AES-GCM avec
  une clé non exportable qui ne quitte jamais l'appareil.
- **Sauvegarde globale** dans un seul fichier compressé `.json.gz`, lue par petits paquets pour
  fonctionner même avec des dizaines de milliers de messages. Enregistrée via le menu Partager
  du système (Fichiers, iCloud Drive…).
- La **restauration** vérifie tout le fichier avant d'écrire quoi que ce soit, puis n'ajoute que
  ce qui manque : elle ne supprime et n'écrase jamais rien.
- Installable en **PWA** sur iPhone et Android.

## Comment ça marche

```
 Navigateur (ton appareil)                Routes serveur Next.js            Fournisseurs
┌──────────────────────────────┐        ┌───────────────────────┐        ┌────────────┐
│ Interface React · stores      │ ─────▶ │ /api/chat (streaming) │ ─────▶ │ OpenRouter │
│ IndexedDB : cartes, chats,    │        │ /api/batch            │        │ NanoGPT    │
│   mémoire, canon, scènes      │        │ /api/validate         │        │ OpenAI     │
│ Lorebooks lexicaux            │        │ /api/import           │ ─────▶ │ sites de   │
│ Clés API chiffrées            │        │ /api/marketplace      │        │ cartes     │
└──────────────────────────────┘        └───────────────────────┘        └────────────┘
```

Le serveur ne garde **rien** : il relaie les requêtes (pour contourner les limites CORS du
navigateur) et c'est tout. Chaque personnage, message et réglage vit dans le navigateur qui l'a
créé.

## Héberger ta propre instance

NexusAI tourne sur tout hébergeur Node qui gère Next.js. Sur **Vercel**, aucune
configuration n'est nécessaire :

[![Déployer avec Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FNoahCherel%2FNexusAI)

- Les clés API sont chiffrées dans le navigateur, mais chaque requête passe par les routes
  serveur de ton déploiement avant d'arriver au fournisseur. Héberge ta propre instance plutôt
  que d'utiliser celle de quelqu'un d'autre.
- Certains sites de cartes sont protégés par Cloudflare et peuvent refuser les serveurs cloud ;
  l'importeur retente alors le téléchargement depuis le navigateur.

### Installer sur un téléphone

Ouvre ton instance dans Safari (iOS) ou Chrome (Android) et choisis **Sur l'écran d'accueil**.

> [!IMPORTANT]
> Sur iOS, une app de l'écran d'accueil a son **propre stockage**, séparé de celui de Safari.
> Les données créées dans l'app installée ne sont pas visibles dans un onglet Safari, et
> inversement. Fais tes sauvegardes depuis l'app.

## Sauvegardes

**Réglages → Sauvegardes**

- **Télécharger une sauvegarde globale** écrit conversations, personnages, mémoires et réglages
  dans un seul fichier `.json.gz`. Garde-en une copie en dehors du navigateur.
- **Restaurer un fichier de sauvegarde globale** vérifie le fichier et affiche son contenu avant
  d'écrire quoi que ce soit ; annule à cette étape pour contrôler une sauvegarde sans toucher à
  tes données.
- Les clés API ne font jamais partie d'une sauvegarde : ressaisis-les sur un nouvel appareil.

## Questions

**C'est gratuit ?** L'app, oui. Tu paies ton fournisseur de modèles selon ton usage, ou rien avec
des modèles gratuits. Le coût réel peut s'afficher sous chaque réponse, et tu peux fixer un budget
hebdomadaire.

**Qui peut lire mes histoires ?** Elles sont enregistrées dans ton navigateur. Pour obtenir une
réponse, les messages nécessaires passent par le serveur qui héberge l'app, puis par le fournisseur
que tu as choisi, selon ses propres règles de confidentialité. Le code du serveur n'enregistre
rien.

**Que se passe-t-il si j'efface les données de mon navigateur ?** Ta bibliothèque part avec. Fais
une [sauvegarde](#sauvegardes) de temps en temps.

**Je peux reprendre mes cartes et presets SillyTavern ?** Oui : les fichiers Character Card V2 (PNG
ou JSON) et les presets JSON.

## Organisation du code

```
src/
├── app/            Pages Next.js (/chat, /rescue) et routes API (/api/*)
├── components/     Interface : chat, personnages, canon, réglages, mise en page, primitives
├── hooks/          Génération, mémoire en arrière-plan, initialisation
├── lib/
│   ├── ai/         Construction du prompt, fournisseurs, mémoire (Chronique, RAG), canon, scènes
│   ├── import/     Détection des liens de sites de cartes et client Chub
│   ├── db.ts       Schéma IndexedDB et accès aux données
│   └── global-backup.ts   Sauvegarde et restauration par flux
├── stores/         Stores zustand (chat, personnages, réglages, lorebooks)
└── types/          Types partagés
Docs/               Notes de conception (mémoire, sécurité des données, plans)
```

Le fonctionnement de la mémoire et du contexte est décrit dans
[`Docs/RAG_System_Documentation.md`](Docs/RAG_System_Documentation.md) (en anglais).

## Développement

| Commande               | Rôle                                              |
| ---------------------- | ------------------------------------------------- |
| `npm run dev`          | Serveur de développement                          |
| `npm run build`        | Version de production                             |
| `npm test`             | Tests unitaires (Vitest)                          |
| `npm run lint`         | ESLint                                            |
| `npm run type-check`   | Vérification TypeScript                           |
| `npm run format:check` | Vérification Prettier (`format:write` la corrige) |

Les tests utilisent [fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB) pour faire
tourner le vrai code de stockage. La CI lance formatage, lint, types, tests et compilation à
chaque push et pull request sur `main`.

## Contribuer

Les issues et pull requests sont les bienvenues.

1. Fork le dépôt et crée une branche depuis `main`.
2. Fais ta modification, avec un test dès qu'elle touche à la logique ou aux données stockées.
3. Lance `npm run format:check && npm run lint && npm run type-check && npm test`.
4. Ouvre une pull request qui explique ce qui change et pourquoi.

Quelques règles de la maison :

- **Les données des utilisateurs d'abord.** Ne jamais lire tout un store IndexedDB d'un coup
  (une bibliothèque peut contenir des dizaines de milliers de messages), ne jamais supprimer un
  store dans une migration, et garder les restaurations additives.
- Les textes de l'interface sont en français.
- Des modifications petites et ciblées ; réutilise les fonctions qui existent déjà.

## Remerciements

- [SillyTavern](https://github.com/SillyTavern/SillyTavern), dont l'écosystème a défini le format
  des cartes de personnages, les conventions de presets et les importeurs de sites de cartes que
  ce projet suit.
- La [spécification Character Card V2](https://github.com/malfoyslastname/character-card-spec-v2).

## Licence

[MIT](LICENSE) © 2026 Noah Cherel

NexusAI n'est affilié à aucun fournisseur de modèles ni à aucun site de cartes. Tu es
responsable du contenu que tu crées et de ton usage des API tierces.
