<div align="center">

<img src="Docs/images/banner.webp" alt="NexusAI: roleplay stories that remember, branch and stay in character. Three phone screens show the character library, a chat and the branch map." />

<br />

**A roleplay app for long stories with a whole cast.**<br />
Bring your character cards and your own API key. Your stories stay on your device.

[![CI](https://github.com/NoahCherel/NexusAI/actions/workflows/ci.yml/badge.svg)](https://github.com/NoahCherel/NexusAI/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React 19](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-iPhone%20%26%20Android-5a0fc8)

[**Try it online**](https://nexus-ai-ecru-xi.vercel.app) · [**Run it locally**](#try-it) · [**Features**](#features) · [Français](README.fr.md)

</div>

> [!NOTE]
> The interface is in **French**. You can write and play in any language your model speaks.

## Why NexusAI

Most roleplay apps are built for a short chat with one character. NexusAI is built for the
opposite: thousands of messages, several characters on stage, and cards that describe an entire
world.

- **It remembers.** Old messages are folded into summaries you can read and edit, instead of
  vanishing when the model runs out of context.
- **It branches.** Every reroll is kept. A map shows where your story split, and you can bring
  any version back.
- **It stays in character.** For cards based on an existing work, the facts about its characters
  are kept apart from what happens in _your_ story, so neither overwrites the other.
- **It is yours.** No account and no database on a server. Your library lives in your browser and
  your API keys are encrypted there.

## A look inside

<table>
<tr>
<td width="33%" align="center" valign="top"><img src="Docs/images/chat.webp" alt="Chat screen with narration in italics and dialogue in plain text" /><br /><b>Chat</b><br />Narration and dialogue are told apart. Tokens and cost show under each reply.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/branches.webp" alt="Branch map: a violet line for the story shown, with side branches" /><br /><b>Branch map</b><br />Follow the violet line. Open any other version, however many there are.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/memory.webp" alt="Memory screen with an arc unfolding into sections" /><br /><b>Memory</b><br />Arcs hold sections, sections hold fragments. All of them can be edited.</td>
</tr>
<tr>
<td width="33%" align="center" valign="top"><img src="Docs/images/model-picker.webp" alt="Panel with reasoning effort buttons and favourite models" /><br /><b>Model and effort</b><br />Change model or reasoning effort in two taps, with your favourites on top.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/relations.webp" alt="Relationship screen with four gauges" /><br /><b>Relationships</b><br />Trust, affection, respect and attraction, each way, with the reason for every change.</td>
<td width="33%" align="center" valign="top"><img src="Docs/images/library.webp" alt="Character library with a folder of characters" /><br /><b>Library</b><br />Import cards, sort them into folders, pick up where you left off.</td>
</tr>
</table>

<sub>Demo story and portraits made for this page. They are not included in the app.</sub>

## Try it

**You need** an API key from [OpenRouter](https://openrouter.ai/keys), NanoGPT or OpenAI. With
OpenRouter you can start on free models: the app selects its free router by default.

**On the web.** Open the [online version](https://nexus-ai-ecru-xi.vercel.app), then follow the welcome screen: add your key,
import a character, play. Your key passes through that server on its way to the provider, so for
regular use [deploy your own copy](#deploy-your-own). It is free on Vercel's hobby plan.

**On your computer.** With Node.js 22 (20+ works):

```bash
git clone https://github.com/NoahCherel/NexusAI.git
cd NexusAI
npm install
npm run dev
```

Open <http://localhost:3000>. There is nothing to configure. For a production build:
`npm run build && npm start`.

**First steps in the app**

1. **Réglages → Connexions**: add your API key.
2. **Importer**: choose a card file, paste a link, or browse the Chub catalogue.
3. Tap the character and write your first message.

## Features

### Characters

- Import **Character Card V2** files (PNG or JSON), or paste a link from **Chub.ai /
  CharacterHub, JannyAI, Pygmalion, RisuAI Realm or AICharacterCards**.
- Browse the **Chub catalogue** inside the app: search, sort, tag filters, full preview before
  importing.
- Organise characters in folders; edit the card, including its example dialogue and system
  prompt.

### Conversations

- **Branching**: regenerate, swipe between versions, and see them all on a **branch map** that
  stays readable with hundreds of forks. Go back to any message without losing what follows.
- Edit, continue, retry, or let the AI **draft your next message** in your persona's voice.
- Rename your discussions and recognise them by their last line.
- **Personas** attached to each message, so switching persona never rewrites history.
- **Context preview**: see exactly what will be sent to the model, zone by zone, with token
  counts.

### Multi-character scenes

- **Troupe mode**: an AI director picks who speaks next and gives each character a direction,
  one bubble per character.
- **GM mode**: the whole scene in one passage, as fast as a normal reply. While you read, a
  game master plans the next beat in the background (what each character wants, what the world
  does next, open threads, who should enter). Your action always comes first; the plan adapts
  to it.

### Memory and continuity

- **Chronicle**: background summaries folded into fragments, sections and arcs, each tied to the
  message range it covers and editable by hand.
- **Lorebooks** without any model to download: keywords match whole words, ignoring accents,
  case and French elisions. Each playthrough fills its own lorebook automatically (places,
  factions, objects, events) without touching the shared card; entries you edit by hand are
  never overwritten. Mobile-friendly editor, and « Ajouter au lorebook » on any message.
- **Canon layer** (« Univers canon »): for whole-work cards, canonical character dossiers fetched from the web and
  capped at the story's point in the timeline, a casting roster, and an arc compass that tracks
  where the story stands.
- **Relationships**: directional bonds (A→B is not B→A) on four axes — trust, affection,
  respect, attraction — updated after each beat with capped, justified changes.
- **Momentum**: detects scenes that go in circles and nudges the next turn forward.
- A scratchpad and per-conversation notes for working memory.

### Models and costs

- **OpenRouter**, **NanoGPT** (subscription models and live quota) and **OpenAI**.
- Favourite and recent models, and a **reasoning effort** setting that only offers the levels the
  model accepts.
- OpenRouter extras: **Batch API** models (`:batch`, half price), flex tier, real per-message
  cost and an optional **weekly budget**.
- **Prompt caching**: the prompt is split into a stable prefix, a history window and a dynamic
  block, so providers can reuse the cached prefix turn after turn.
- Sampler presets, with import of SillyTavern-style JSON presets and prefill support.

### Your data

- Stored in **IndexedDB** and **localStorage**; API keys are encrypted with AES-GCM using a
  non-extractable key that never leaves the device.
- **Global backup** to a single compressed `.json.gz` file, read page by page so it works on
  libraries of tens of thousands of messages. Saved through the system share sheet (Files,
  iCloud Drive…).
- **Restore** checks the whole file before writing anything, then only adds what is missing —
  it never deletes or overwrites.
- Installable as a **PWA** on iPhone and Android.

## How it works

```
 Browser (your device)                    Next.js server routes             Providers
┌──────────────────────────────┐        ┌───────────────────────┐        ┌────────────┐
│ React UI · zustand stores     │ ─────▶ │ /api/chat (streaming) │ ─────▶ │ OpenRouter │
│ IndexedDB: cards, chats,      │        │ /api/batch            │        │ NanoGPT    │
│   memory, canon, scenes       │        │ /api/validate         │        │ OpenAI     │
│ Lexical lorebook matching     │        │ /api/import           │ ─────▶ │ card sites │
│ Encrypted API keys            │        │ /api/marketplace      │        └────────────┘
└──────────────────────────────┘        └───────────────────────┘
```

The server is **stateless**: it relays requests (so they avoid browser CORS limits) and keeps
nothing. Every character, message and setting lives in the browser that created it.

## Deploy your own

NexusAI runs on any Node host that supports Next.js. On **Vercel**, no configuration is
needed:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FNoahCherel%2FNexusAI)

- API keys are stored encrypted in the browser, but each request passes through your
  deployment's server routes on its way to the provider. Host your own instance rather than
  using someone else's.
- Some card sites sit behind Cloudflare and may refuse requests from cloud servers; the importer
  then retries the download from the browser.

### Install on a phone

Open your instance in Safari (iOS) or Chrome (Android) and choose **Add to Home Screen**.

> [!IMPORTANT]
> On iOS, a home-screen app has its **own storage**, separate from Safari's. Data created in the
> installed app is not visible in a Safari tab, and vice versa. Back up from inside the app.

## Backups

**Réglages → Sauvegardes**

- **Télécharger une sauvegarde globale** writes conversations, characters, memories and settings
  into one `.json.gz` file. Keep a copy outside the browser.
- **Restaurer un fichier de sauvegarde globale** verifies the file and shows what it contains
  before writing anything; cancel at that step to check a backup without touching your data.
- API keys are never part of a backup: enter them again on a new device.

## Questions

**Is it free?** The app is. You pay your model provider for what you use, or nothing on free
models. The real cost can be shown under each reply, and you can set a weekly budget.

**Who can read my stories?** They are stored in your browser. To get a reply, the messages needed
go through the server that hosts the app, then to the model provider you chose, under that
provider's privacy policy. The server code stores nothing.

**What happens if I clear my browser data?** Your library goes with it. Make a
[backup](#backups) from time to time.

**Can I bring my SillyTavern cards and presets?** Yes: Character Card V2 files (PNG or JSON) and
JSON presets.

**Will there be an English interface?** Not yet. Help with translation is welcome:
[open an issue](https://github.com/NoahCherel/NexusAI/issues).

## Project structure

```
src/
├── app/            Next.js pages (/chat, /rescue) and API routes (/api/*)
├── components/     UI: chat, characters, canon, settings, layout, ui primitives
├── hooks/          Generation flow, background memory pipeline, app init
├── lib/
│   ├── ai/         Prompt building, providers, memory (Chronicle, RAG), canon, scenes
│   ├── import/     Card-site URL detection and Chub client
│   ├── db.ts       IndexedDB schema and data access
│   └── global-backup.ts   Streamed backup and restore
├── stores/         zustand stores (chat, characters, settings, lorebooks)
└── types/          Shared types
Docs/               Design notes (memory system, data safety, plans)
```

The memory and context pipeline is documented in
[`Docs/RAG_System_Documentation.md`](Docs/RAG_System_Documentation.md).

## Development

| Command                | What it does                          |
| ---------------------- | ------------------------------------- |
| `npm run dev`          | Development server                    |
| `npm run build`        | Production build                      |
| `npm test`             | Unit tests (Vitest)                   |
| `npm run lint`         | ESLint                                |
| `npm run type-check`   | TypeScript, no emit                   |
| `npm run format:check` | Prettier check (`format:write` fixes) |

Tests use [fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB) to exercise the real
storage code. CI runs format, lint, type-check, tests and build on every push and pull request
to `main`.

## Contributing

Issues and pull requests are welcome.

1. Fork the repository and create a branch from `main`.
2. Make your change, with a test when it touches logic or stored data.
3. Run `npm run format:check && npm run lint && npm run type-check && npm test`.
4. Open a pull request describing what changed and why.

A few house rules:

- **User data comes first.** Never read a whole IndexedDB store at once (libraries can hold tens
  of thousands of messages), never drop a store in a migration, and keep restores additive.
- UI text is written in French.
- Keep changes small and focused; prefer the helpers that already exist.

## Acknowledgements

- [SillyTavern](https://github.com/SillyTavern/SillyTavern), whose ecosystem defined the
  character-card format, the preset conventions and the card-site importers this project follows.
- The [Character Card V2 specification](https://github.com/malfoyslastname/character-card-spec-v2).

## License

[MIT](LICENSE) © 2026 Noah Cherel

NexusAI is not affiliated with any model provider or character-card site. You are responsible
for the content you create and for your use of third-party APIs.
