# Parley (working name): Office Voice Assistant, Windows MVP

A voice-first desktop assistant built from *Office Voice Assistant — Project Documentation v0.1*.
A small island sits at the top centre of the screen. Hold a key and talk to dictate into any app,
give commands (open apps and sites, reminders, to-dos), and work with Outlook mail through Microsoft Graph.

"Parley" and the speech-bubble mascot "Pip" are placeholders made for this project. Check the
name for trademarks before any external use (Section 18).

## Quick start

> Keep the project in a short folder such as `C:\dev\office-assistant`. Electron cannot load its
> own files from paths longer than 260 characters, and the NSIS installer step fails the same way.

```powershell
pnpm install
pnpm test          # 53 unit/integration tests (parser regression suite, pipeline, Graph client, cleanup, logger)
pnpm typecheck
pnpm dev           # run with hot reload
pnpm dist          # build the Windows installer: apps/desktop/release/Parley Setup 0.1.0.exe
pnpm dist:dir      # portable build only: apps/desktop/release/win-unpacked/Parley.exe
```

If `node_modules/electron/dist/electron.exe` is missing after install, run `node node_modules/electron/install.js`.

### Connect Microsoft 365 / Outlook.com (Section 9.1)

1. In Entra ID, open App registrations, then New registration.
   - Supported accounts: *personal Microsoft accounts and organizational accounts*.
   - Platform: *Mobile and desktop applications*, redirect URI `http://localhost`.
   - Authentication: *Allow public client flows* = Yes. No client secret.
   - API permissions (delegated): `User.Read`, `Mail.ReadWrite`, `Tasks.ReadWrite` (+ `offline_access`).
2. Copy `.env.example` to `.env` and set `PARLEY_CLIENT_ID`, **or** paste the ID in Settings > Account.
3. Sign in from Settings > Get started. Sign-in uses your browser (auth code + PKCE).

Without a client ID the app still works: to-dos and reminders are kept on this computer, and mail is unavailable.

### Speech model and natural voice

Settings > Get started has two downloads. Each runs once, into the app data folder, and then works offline:

- **Speech recognition (Whisper).** Choose under Settings > Voice & listening > *Speech model*:

  | Model | Download | Notes |
  |---|---|---|
  | Base (English) | ~290 MB | Fastest (about 1 s per command); fine in a quiet room |
  | Small (English) | ~510 MB | Default (about 3 s); better with names, accents and background noise |
  | Large Turbo | ~1.1 GB | Best with strong accents; about 8 s per command |

- **Natural voice (Kokoro-82M, Apache 2.0, ~330 MB).** Replies are spoken by a neural voice that runs on this computer
  instead of the Windows David/Zira voices. Nine English voices, adjustable speed. Until it's downloaded, or if it fails,
  Parley falls back to the Windows voice.

### Personalities and conversation

Settings > **Personality** picks how Parley talks: in spoken replies, in the chat, and in the words around every
command. Each personality comes with a matching natural voice (you can change it afterwards).

| Personality | Style | Voice |
|---|---|---|
| Classic | Polite, attentive, apologises when something goes wrong | Emma (British) |
| Friendly | Warm, upbeat, casual | Heart (American) |
| Chad | Cocky gym-bro best friend: swears, roasts you, still gets it done. **Allow swearing** off gives a clean version | Fenrir (American, deep) |

Facts are never changed by a personality: times, names and what was done are always stated plainly, and the
card headline stays factual. **Keep the conversation going** (on by default) makes Parley listen again after it
answers a spoken question, so you can just talk back.

Open conversation needs a chat model (Settings > **AI provider**):

- **Gemma 3 1B on this computer** (default, ~860 MB, private and offline). Good for chatting and quick ideas, but it's a
  small model: it can get facts wrong, and a reply takes about 3 to 6 seconds on a laptop CPU. Its built-in safety
  training tones swearing down, so Chad's openers and sign-offs are added by Parley.
- **OpenAI-compatible service**: OpenAI, Azure OpenAI, Groq, OpenRouter, or Ollama / LM Studio on this PC (presets
  for OpenAI and Ollama). Much smarter and usually faster. The API key is encrypted with Windows (safeStorage).
  With an online service, what you say in chat is sent there. If it's unreachable, Parley falls back to the local model.

Time, date, arithmetic and "help" are always answered exactly by the built-in logic, never by a model.

### Getting the best recognition

- Settings > Voice & listening > **Test microphone** records a sentence and shows exactly what Parley heard.
- Add people, companies and jargon under **Names and words**. They are passed to Whisper as context, so it spells them your way.
- Leave **Background noise filter** off unless the room is loud: the filter can blur quiet words.
- **Keep microphone ready** (on by default) keeps the microphone open for 90 seconds after use and keeps the last 0.6 s
  of audio, so a word spoken at the same moment as the key press isn't lost.

## Default shortcuts

| Feature | Shortcut | Behaviour |
|---|---|---|
| Dictation | Ctrl + Win | Hold to dictate at the cursor; double-tap to lock on, press again to stop |
| Talk to Parley | Win + Alt | Hold for a command or question; tap once to talk hands-free (stops after a pause) |

You can change shortcuts, turn them off, or pause them all (Settings > Shortcuts, or the tray menu).

## Island and Control Centre

- **Idle**: a thin bar at the top of the screen. Click it to open the **hub** (greeting, command box, Talk / Dictate / To-do / Mail buttons).
- **Scroll down** on the hub to open the **Control Centre**: Today, To-do, Mail, Chat, Apps, Power. Scroll up or press Esc to collapse it.
- Voice states: listening (level bars), thinking, result (with **Undo** for reversible actions), confirm, and error.

## Example commands

- "Remind me to send the report at 4 PM": creates a Microsoft To Do task with a reminder, plus a local notification. The reply echoes the time ("Reminder set for today 4:00 PM").
- "Add buy printer paper to my to-do list" / "What's on my to-do list?" / "Mark printer paper as done"
- "Open Teams" / "Open the company intranet" (add the site under Settings > Commands & sites) / "Open github dot com"
- "Search the web for quarterly planning templates"
- "Summarize my unread mail" / "Find emails from Priya"
- "Draft a reply to the last email from Priya saying I will review it tomorrow": creates an Outlook **draft**. It is never sent.
- "What is 12 times 7?" / "What time is it?": answered by the offline provider.

## How the spec maps to the code

```
office-assistant/
  apps/desktop/      Electron main: tray, windows, hotkeys (uiohook), services, typed IPC, preload
  apps/renderer/     React + Zustand UI: island, Control Centre, Settings and onboarding
  packages/shared    types, typed IPC contract, logger with redaction, defaults
  packages/commands  Intent schema (zod), rule parser + chrono-node dates, allow-list, risk tiers, pipeline
  packages/ai        AIProvider interface, personalities (lines, chat instructions, clean mode), chat engines
                     (local Gemma, OpenAI-compatible), MockProvider, Copilot / Azure OpenAI placeholders
  packages/graph     Graph client: mail, To Do, calendar; 401 refresh, 429 Retry-After, offline errors
  packages/auth      MSAL public client (PKCE, system browser), cache encrypted with safeStorage
  packages/platform  Windows adapter (Start-menu app lookup, https-only URLs, clipboard paste + restore, power) + small macOS adapter
  packages/speech    Whisper engine (vocabulary prompt, long-audio chunking), Kokoro voice engine, silence trimming, transcript cleanup
```

| Spec section | Where |
|---|---|
| 4.1 Auth | `packages/auth`, `apps/desktop/src/main/services.ts` |
| 4.2 Dictation | `hotkeys.ts`, `renderer/src/audio/recorder.ts`, `packages/speech`, `packages/platform` (paste, then restore the clipboard; on failure, clipboard fallback with a notice) |
| 4.3 / 8 Commands | `packages/commands` (rules, then provider JSON, then schema validation, then allow-list and tier, then confirm, then execute) |
| 4.4 Reminders | To Do task + local notification scheduler (fires after wake), offline queue that retries and then deletes |
| 4.5 Mail | unread list and summary, search, reply drafts; `send_mail` is in the schema but disabled |
| 4.7 Island | `renderer/src/island/*` |
| 4.8 Settings | `renderer/src/settings/Settings.tsx` (searchable, left menu, "what stays on this computer", delete all data) |
| Personality | `packages/ai/src/personality.ts`, `apps/desktop/src/main/conversation.ts`, `renderer/src/settings/PersonalitySettings.tsx` |
| 4.10 Conversation | Talk key hold or tap, reply speed (Patient/Balanced/Snappy), interrupt by talking, auto-close, natural voice (`packages/speech/src/voice.ts`, `apps/desktop/src/main/voice.ts`, `renderer/src/audio/tts.ts`) with Windows voices as fallback, 30-day memory (opt-in) |
| 12 Security | context isolation, sandbox, no node integration, strict CSP in builds, https-only external links, IPC origin check, redacted logs |

## Deviations from the spec (and why)

- **Whisper runtime.** The spec suggests whisper.cpp through a Node binding. This build runs the same Whisper
  models with ONNX Runtime through `@huggingface/transformers`, which ships prebuilt binaries. whisper.cpp bindings
  need Visual Studio Build Tools to compile. It still runs entirely on this computer. `WhisperEngine` is the only
  place to change if you switch back.
- **Paste simulation.** Uses `uiohook-napi`'s `keyTap` (already needed for hotkeys) instead of adding nut-js.
- **Extra intents.** `list_todos`, `complete_todo` and `search_mail` were added because Sections 4.4 and 4.5 need them.
- **Calendar.** The Graph client supports events, but no voice intent uses them yet. The feature is off by default.

## Not built yet (later phases)

- Copilot Chat provider (Phase 2) and Azure OpenAI provider (Phase 3): placeholders only.
- Circle-to-ask overlay (Phase 3), clipboard history and shelf.
- Code signing, auto-update and MDM packaging (Phase 4). Builds are unsigned, so SmartScreen will warn on first run.
- Playwright end-to-end tests and the per-OS manual checklist (Section 15).
- Full macOS onboarding for Accessibility and Input Monitoring.
