# AGENTS.md

> Instructions for AI coding agents working on this repository.
> Read this file fully before making any changes.

---

## 1. Project Overview & Goals

### What the app is

A **client-side, in-browser audio-to-text transcription app**. Speech recognition happens **on-device** and audio stays on the user's machine. The optional rewrite sends only transcript text to the user-configured API after the user requests it.

### Core goals

| Goal                       | Detail                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Offline-first**          | The app must work without an internet connection after initial load. Never introduce a dependency that requires a server call for core transcription.                                  |
| **On-device processing**   | Run transcription models in the browser (e.g., WebAssembly/WebGPU). Do not send audio to any API.                                                                                      |
| **Persian TinyASR** | Bundle the pinned TinyASR `en-fa` model for all devices and set decoding to Persian. Keep language identification outside the app. |
| **Two input modes**        | (1) **Upload audio files** (e.g., mp3, wav, m4a). (2) **Record voice** via the microphone and transcribe the recording.                                                                |

### Explicit non-goals

- ❌ **No live/real-time streaming transcription.** This was intentionally excluded due to technical limitations. Do not add live transcription features or suggest them.
- ❌ No server-side processing, uploads, or cloud APIs for audio.

---

## 2. Design Rules

Apply these to **every UI element you create or modify**.

### Colors (use these exact values — no substitutions)

| Role                 | Hex       |
| -------------------- | --------- |
| Background / Neutral | `#F2F1EA` |
| Primary (accent)     | `#EE5110` |
| Secondary            | `#DCC8C6` |

### Visual style

- **Rounded corners** on all cards, buttons, inputs, and containers. No sharp corners.
- **Liquid Glass effect** on all box/panel surfaces (frosted, translucent, blurred backdrop with subtle border/highlight).
- **Living background gradient**: a slow, animated gradient using the background color (`#F2F1EA`) blended with an **orange shade close to the background color** (a muted/soft orange, _not_ the full-strength primary).
- The **secondary color (`#DCC8C6`)** should appear as a **slow "dancing" gradient** layer in the background — gently moving/shifting, never distracting or fast.

### Design guardrails

- Animations must be **subtle and slow** (ambient, not attention-grabbing).
- Maintain readable contrast against the liquid-glass surfaces.
- Keep the palette strictly to the three defined colors plus neutral tints/shades of them.

---

## 3. Coding Rules

### Versioning (required on every change)

- Display the **application version in the page footer**.
- Version format: **`AppVersion.MajorUpdate.MinorUpdate`** (e.g., `1.2.3`).
- **On every code change**, bump the version:
  - `MinorUpdate` → increment for small fixes/tweaks.
  - `MajorUpdate` → increment for significant features or breaking changes (reset `MinorUpdate` to `0`).
  - `AppVersion` → increment only for a full release/milestone (reset lower numbers to `0`).
- **Commit the version change together with the code change** — never leave the version stale.

### General expectations for the agent

- Keep all transcription logic **client-side only**.
- Do not add network calls for audio processing. Send text for rewriting only on explicit user action.
- When adding a feature, confirm it does not break offline functionality.
- Follow the design rules above for any UI you touch.
