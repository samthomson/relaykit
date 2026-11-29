# Presets as nostr events (NIP-82)

Relaykit becomes a runner; services (presets) are nostr events authored by anyone.
We adopt draft **NIP-82 "Software Applications"** (nostr-protocol/nips#2526, superseding
#1336; live in zapstore, ngit, cyberspace-mcp) instead of inventing custom kinds.

| NIP-82 concept | kind | relaykit meaning |
|---|---|---|
| Software application | 32267 (addressable) | **service** — catalog entry (was "head") |
| Software release | 30063 (addressable, `d = app-id@version`) | **preset version** — one event per version |
| Software asset | 3063 (regular) | optional tarball blob for big presets (blossom) |
| App catalog relays | — | local relaykit setting (NIP-65 relays offered as suggestions) |

Platform dimension: presets publish **two** `f` tags — `relaykit` (the profile's runner:
JSON payload, config schema, `{{DEPLOY_SUFFIX}}` templating) and `docker-compose` (the
underlying runtime, for ecosystem tools). Our catalog filters on the precise one:
`{kinds:[32267], "#f":["relaykit"]}`.

## Sample events (strfry), in publication order

> `id` = sha256 of the serialized event; hex values below are stand-ins. `pubkey` = sam's.
> `content` is one JSON string, pretty-printed here.

### 1. Release 1.0.0 — kind 30063 (first release)

```json
{
  "id": "cc33…",
  "pubkey": "99ff…",
  "created_at": 1771990000,
  "kind": 30063,
  "tags": [
    ["d", "stirfry@1.0.0"],
    ["i", "stirfry"],
    ["version", "1.0.0"],
    ["c", "stable"],
    ["f", "relaykit"]
    ["f", "docker-compose"]
  ],
  "content": "{ \"notes\": \"initial release\", \"files\": { \"docker-compose.yml\": \"…\", \"strfry.conf\": \"…\" }, \"config\": [ …requiredConfig schema… ], \"internalPort\": 7777, \"serviceName\": \"strfry\", \"domainConfigKey\": null }",
  "sig": "…"
}
```

| field | meaning |
|-------|---------|
| `d` | `app-id@version` — per-version address; republishing same version overwrites a bad release (NIP-82 design) |
| `i` | the app-id of the 32267 this release belongs to — **the one linking tag** |
| `version` | semver of this release |
| `c` | release channel (`stable`) |
| `f` | platforms — `relaykit` (catalog filter key) + `docker-compose` (runtime signal) |
| `content` | relaykit payload: `notes` (changelog), `files` (path → verbatim text, nesting ok), `config` (schema), scalar wiring (`internalPort`, `serviceName`, `domainConfigKey`, …). Specced extension: NIP-82 says content is release notes; we ship JSON carrying them. Presets ≤ ~8KB; big presets later switch to a 3063 tarball asset (`e` tag) — spec's escape hatch. |
| `min_allowed_version` | optional extension tag (cyberspace-mcp precedent): security floor; relaykit warns below it |

### 2. Release 1.1.0 — kind 30063

```json
{
  "id": "bb22…",
  "pubkey": "99ff…",
  "created_at": 1772099000,
  "kind": 30063,
  "tags": [
    ["d", "stirfry@1.1.0"],
    ["i", "stirfry"],
    ["version", "1.1.0"],
    ["c", "stable"],
    ["f", "relaykit"]
    ["f", "docker-compose"]
  ],
  "content": "{ …same shape, updated files… \"notes\": \"bump strfry image\" }",
  "sig": "…"
}
```

| field | meaning |
|-------|---------|
| — | No `e` chain needed: versions are siblings under `i`, not a linked list. History = `{#i}` query. |

### 3. Application — kind 32267 (catalog entry; updated at will)

```json
{
  "id": "aa11…",
  "pubkey": "99ff…",
  "created_at": 1772100000,
  "kind": 32267,
  "tags": [
    ["d", "stirfry"],
    ["name", "Strfry Relay"],
    ["f", "relaykit"]
    ["f", "docker-compose"]
    ["summary", "A high-performance Nostr relay written in C++"],
    ["icon", "https://…/icon.png"],
    ["emoji", "⚡"],
    ["t", "relay"],
    ["repository", "https://github.com/hoytech/strfry"]
    ["e", "bb22…", "wss://relay.relayk.it"]
  ],
  "content": "## Strfry Relay\n\nFull description, markdown…",
  "sig": "…"
}
```

| field | meaning |
|-------|---------|
| `d` | app-id — any string, reverse-domain recommended; identity is `(pubkey, d)`, per-author namespace |
| `name` | mutable display name; `d` stays fixed |
| `f` | platforms — `relaykit` + `docker-compose` (multiple `f` tags allowed by spec) |
| `icon` | image URL (blossom recommended, per spec) |
| `emoji` | our extension: text glyph for bundled presets (renders without fetch; `icon` wins if both) |
| `t` | type taxonomy (relay, blossom, …) — was `type` |
| `repository`, `content` | upstream repo; markdown description |
| `e` | our extension: id (+ relay hint) of the current 30063 release → O(1) update check. Spec clients ignore it and derive latest from `{#i}` + `version`. |

```
32267 (stirfry) ◀── i ── 30063 stirfry@1.1.0   30063 stirfry@1.0.0   (siblings, not a chain)
```

## Queries

- catalog: `{kinds:[32267], "#f":["relaykit"]}` — relays from the instance's local setting ∪ defaults
- versions: `{kinds:[30063], authors:[pk], "#i":["stirfry"]}`
- update check: fetch the 32267 → its `e` ≠ installed event id → fetch only that release. Fallback: the `{#i}` query above.

## Install record (existing construct: the dokploy compose row)

Relaykit already persists its service knowledge in Dokploy itself — `compose.description`
holds the presetId, config values live in the compose env vars (see `trpc.ts` deploy +
`NSITE_MANIFEST_EVENT_ID` precedent). Nostr installs ride the same record: on install we
write `RELAYKIT_PRESET_PUBKEY / _APPID / _EVENT_ID / _VERSION` env vars on the compose.
Update check = query `(pubkey, #i)` → highest `version` ≠ installed → offer diff →
redeploy (volumes persist via `{{DEPLOY_SUFFIX}}`). Nothing new to store elsewhere.

## Consumption rules (from cyberspace-mcp's reviewer-hardened reader)

- Verify signature; author must equal the install record's pinned pubkey.
- Strict shape validation; malformed events ignored whole.
- Tell, never auto-install. Updates follow the same `(pubkey, app-id)` only.

## Rules

- Inline content ≤ ~50KB; tags stay tiny (strfry defaults: event ≤ 65536B normalized JSON,
  tag values ≤ 1024B each, ws frame 128KB; NIP-01 sets no limit). Oversize → 3063 tarball.
- Templating (`{{DEPLOY_SUFFIX}}`, config injection) applied by relaykit at deploy time.
- Bad release: republish same `d` (overwrite) or deletion request + newer version.

## Coverage of existing presets

All 7 live presets (blossom, notif-hub, grasp, chapar, npanel, nostr-rs-relay, stirfry)
are metadata.json + docker-compose.yml (+ extras) ≤ ~8KB — inline content covers them;
scalar metadata rides in content. `nsite/`, `nogringo-nostr-relay/`, `dvm-compute/` are
empty dirs — not migrated.


## Field mapping: preset dir → old custom design → NIP-82

| preset field (today) | old custom (32069 head + 2069 version) | NIP-82 (32267 + 30063) |
|---|---|---|
| `id` | `d` slug (both kinds) | 32267 `d` app-id |
| `name` / `label` | head `name` | 32267 `name` |
| `description` | head content `about` | 32267 `content` (markdown) + `summary` |
| `icon` (emoji) | head `icon` | 32267 `emoji` (our ext) |
| icon image URL | head `icon` | 32267 `icon` (spec, blossom recommended) |
| `repo` | head `repository` | 32267 `repository` |
| `type` | head `type` | 32267 `t` |
| `version` | version `version` tag | 30063 `version` + embedded in `d` (`id@ver`) |
| files (compose, strfry.conf, …) | version content `files` | 30063 content `files` (same) |
| `requiredConfig[]` | version content `config` | 30063 content `config` |
| `internalPort`, `serviceName`, `domainConfigKey`, `extraDomains` | version content scalars | 30063 content scalars |
| changelog | version content `changelog` | 30063 content `notes` |
| "latest version" | head `e` pointer | `e` ext tag on 32267 (spec-pure: compute from `{#i}`) |
| namespace/discovery | `L: relaykit/preset` | `f: relaykit` |
| — (new capability) | — | `c` release channel, `min_allowed_version` floor, 3063 blob escape hatch |
## Build order (implemented)

1. ✅ `app/shared/preset-events.ts` — kinds, tags, strict parsers, semver, authoring templates, API response types
2. ✅ backend: `app/backend/src/presetNostr.ts` (relay fetch via SimplePool, sig verify, TTL-cached catalog, update checks) + trpc procedures (`presetCatalog`, `presetReleases`, `checkPresetUpdates`, `getPresetUpdateDiff`, `updatePreset`, `getCatalogSettings`, `deployCustomService`; `deployService` takes optional `source`)
3. ✅ bundled presets stay dir-based and flow through the same resolution layer (`getPresetMetadata`: disk → custom env meta → pinned release → catalog latest) — no signing key infra needed
4. ✅ UI: catalog entries merge into the add-service picker (publisher npub + version badges), update badge on service cards → diff modal (PresetUpdateModal) → apply
5. ✅ authoring: CreatePage — compose editor, "deploy & test here" (custom services carry metadata in env `RELAYKIT_CUSTOM_META`), "publish to nostr" via NIP-07 (30063 then 32267, both f-tagged relaykit + docker-compose)
6. ✅ SettingsPage: owner npub + catalog relay list (local instance setting; nip-65 read relays as suggestions)

## Seeding your own catalog relay

The bundled presets can be recreated as nostr events under any key and published to any relay:
`app/scripts/seed-presets.ts` builds the same 32267 + 30063 pair per preset (via
`buildMigrationEvents` in `app/shared/preset-events.ts`).

```sh
# inspect: writes seed-presets.json (unsigned events) next to the script
cd app/backend && yarn tsx ../scripts/seed-presets.ts

# publish signed to your own relay
cd app/backend && yarn tsx ../scripts/seed-presets.ts --nsec nsec1… --relays wss://your.relay
```

Then point a RelayKit instance at that relay (settings → catalog relays) and the presets
appear in its add-service picker like any other catalog entry.
