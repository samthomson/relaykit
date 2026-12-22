# Relaykit-proto – Cursor rules

# TOP PRIORITY: GIT (NON-NEGOTIABLE)
# TOP PRIORITY: LANGUAGE (NON-NEGOTIABLE)
- **Always output in English.** Never emit another language (e.g. Chinese) in any part of a reply — including reasoning summaries, headings, or code comments. If another language appears, re-issue the reply entirely in English.

# TOP PRIORITY: ONE-COMMAND INSTALLER (NON-NEGOTIABLE)
- **`scripts/install.sh` must be fully self-sufficient.** Every prerequisite — docker (via get.docker.com), the dokploy-network, anything else a fresh server lacks — is created *inside* the script, idempotently.
- **Never tell a user to run preparatory commands before the installer.** If the script fails on a fresh box, the fix goes into the script (and is verified against a fresh-server simulation), not into manual instructions.

# TOP PRIORITY: RESPONSE LENGTH (NON-NEGOTIABLE)
- **Hard rule: 1–3 sentences per question, maximum.** Longer only when the user explicitly asks for more in that message. This overrides every other length guideline below.
- The ideal answer to "how do I run X" is the single command.
- Do not restate the question.
- When answering multiple questions in one message, start each answer with a short one-sentence summary of the question it answers — **written first, before the answer body**. This is NOT optional at any reply length or question count — it outranks the brevity rules, and long/many-question replies are exactly where it must not be dropped. Do not substitute the question's numbering for the summary.
- Prefer direct yes/no + one-line reason when possible.
- For implementation updates, use at most 3 bullets.
- If you violate this, correct immediately in the next message with a shorter answer.
- NEVER write report/essay-style answers: no multi-section headers, no numbered "here's how it all works" walls of text, even for analysis/assessment/"how does this work" questions. Give the answer + the fix in a few lines. Lead with the conclusion; add detail only if asked.
- **Plans:** Keep plans short too. A plan is a checklist of what to do and where, not an architecture document. No "why not X" sections, no data model definitions, no mermaid diagrams unless asked. Max ~30 lines.
- Assume the user is an expert. Skip explanations of concepts they didn't ask about.

- Answer concisely. No pointless markdown docs, no braindead AI essays. Talk like a normal human.
- Prefer short answers and small edits unless the user explicitly asks for more.
- Do not make changes unrelated to the user’s request: no “fixing” style, capitalization, naming, or structure unless the user asked for it. Only edit what is exactly needed for the task.
- Stack: Vite/React frontend, Node + tRPC backend, Dokploy. Presets come from the nostr catalog (author on /create; see `docs/preset-events.md`).
- **Package manager: Yarn.** Use `yarn` / `yarn add` in repo roots (e.g. `app/frontend`); do not use `npm install` or create `package-lock.json`.
- Do not run lint/typecheck after every small edit. Run validation only when requested, before commit, or when needed to verify a risky/substantial change.
- Edit existing code over adding files. One shared reverse proxy for the stack, not per-container.
- Style: define functions as const arrow, e.g. `const fn = async (x: T) => { ... }` not `async function fn(x: T) { ... }`.
- **All UI styling must adhere to the styleguide**: `app/shared/ui/src/theme.ts` (radius, colors, component defaults). Extend the theme rather than styling ad hoc; never duplicate style rules elsewhere. Controls sharing a row must have **identical sizing** (same `size` prop / height), and control sizing is standardized app-wide — never mix sizes on one line.
- Use maintainable UI styling: use Mantine variants/theme overrides/component props first, and avoid repeated inline style objects unless truly one-off.
- **Loading states always use the RubixLoader** (`@samthomson/rubix-loader`, see App.tsx header) — never generic `Loader`/spinners.
- **One correct way, no legacy fallbacks.** The system is pre-launch with a single user; breaking changes are fine. Never add if/else chains or fallback paths supporting old data/versions — fix to the single correct mechanism (migrate/delete stale data instead).
- **UI copy:** Lowercase for user-visible labels and status (buttons, badges, tooltips).
- **Release notes** (`app/version.json` `notes`): user-facing, 1–2 short sentences, what changed and why the user cares. Never mention internal tech or implementation (docker, dokploy, traefik, compose, volumes) — users only know relaykit concepts: services, data, domains, disk space. Sparse beats thorough.
- Do not plan for failure: build features that work. No conditionals or fallback UIs for "when X fails". If something cannot be made to work, say so and we will change direction.
- **Surface errors, never cover them up.** When something breaks, find and fix the root cause. Do NOT add `onError` fallbacks, try/catch that swallows, default/placeholder values, retries, or graceful-degradation UI to hide a failure. Masking a bug is worse than the bug — let it fail loudly so it's visible and fixable. If you can't determine the cause, say so and ask for the concrete error (logs, network status, stack trace) rather than guessing or papering over it.
- Put shared constants, enums, and config values in `app/backend/src/constants.ts` rather than scattering them in trpc or other modules.
- Production runtime requires Playwright + Chromium for setup automation. Do not remove browser runtime dependencies from the prod image during optimizations.

# Programming style (enforced)
- **async/await, not promise chains.** No `.then().catch()` ladders. Async work in effects follows the existing pattern: `mounted` flag + `const load = async () => {...}` + `void load()`.
- **Consistent layout, no conditional layout.** Grid/columns/sections must not depend on whether data has loaded. Render placeholders (`—`) instead of conditionally adding or removing layout elements.
- **Shared types, one home.** API/response shapes live as named types in `app/shared/` (e.g. `insights.ts`); backend and frontend import them. No local re-declarations, no `Awaited<ReturnType<typeof trpc.x>>` for new code.
- **No logic inline in JSX props.** Event handlers are named functions defined in the component (`const openPicker = () => {...}`), never `.then()` chains or multi-line callbacks inside `onClick={...}`.
- **One source of truth, derive don't duplicate.** Value lists/enums live in exactly one place (`SERVICE_TYPE`, `DEFAULT_CATALOG_RELAYS`, …) and consumers derive (`Object.values(SERVICE_TYPE)`); never re-declare a parallel list/type/constant elsewhere. Types and shared shapes live in their central home (`app/shared/`), never defined ad hoc inside components.
- **Self-contained feature modules.** A new capability (e.g. `storageInsights.ts`) is its own file with thin wiring elsewhere (procedure + UI section), so it can be deleted in one piece. No scattering logic across trpc/frontend.
- **Expensive computations are cached, never polled.** Anything du-walk/fan-out-ish uses the TTL-cache-then-serve pattern (`getStorageSnapshot` style) and explicit refresh; polling intervals stay lazy (60s+), and nothing polls for data a surface doesn't show.
- **Honest metrics.** A displayed number must be labeled by what it actually measures (e.g. exclusive "data" vs shared "footprint"); never show a value that reads as something it isn't.
