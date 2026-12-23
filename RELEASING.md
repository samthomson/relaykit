# Releasing: relaykit, apps and services

Three different things get versioned, each in its own place. Check which one you are doing before touching a version.

| | what it is | where its version lives | how it reaches users |
|---|---|---|---|
| relaykit | the dashboard + backend | `app/version.json` | CI moves the `beta` image tag on every push to master; `scripts/release.sh` cuts a stable release |
| app | a preset with a UI, code in `app/apps/<id>` (the explorers, hello world, notif-hub) | `app/apps/<id>/package.json` → image `ghcr.io/samthomson/relaykit-app-<id>:<version>` | CI builds the image and writes the release from the app's own files; the publisher signs it on the publish page; users update on the apps page |
| service | a preset without a UI (strfry, blossom, nostr-rs-relay, grasp, chapar, npanel) | only in its nostr release | a nostr release published from the create page; users update from the service card |

A nostr release is the version users see. An image version only says which build it is. The two must agree: a release's compose has to point at the image of the same version.

A version is a one-off. CI never rebuilds a version that exists, and the create page refuses to publish a version that is already published. A bad release is fixed by shipping the next version, not by reusing the number.

## Working on an app in dev

- `yarn dev` runs the dashboard at `https://localhost:25173` and every app's dev server: relay-explorer 25174, blossom-explorer 25175, nsite-explorer 25176, hello-world 25177, grasp-explorer 25178, notif-hub 25179.
- To open the code you are editing: apps page → the app's card → "open dev server" (dev only).
- "open" on that card, and "data" on a service card, run the *installed* release, at `https://localhost:<app port>/apps/<id>/`. They change only after a release is published and applied.

## Releasing an app

An app's release lives in the repo next to its code: `app/apps/<id>/preset.json` (everything the release event carries: the compose, the config fields, the catalog listing), `package.json` (the version) and `CHANGELOG.md` (the notes). CI builds the image and writes the release from these files, so a version, an image tag and a changelog can never disagree.

1. Test it through "open dev server" first.
2. Start the release from `app/`: `yarn release-app <id> <patch|minor|major> --notes "what changed"`. It bumps the version, writes the changelog entry, and checks that CI will accept the files.
3. Commit and push to master. CI validates the release, builds `ghcr.io/samthomson/relaykit-app-<id>:<version>` (a version is built exactly once), and writes the unsigned release to the `releases` branch (build output, like the images; never committed to master).
4. Sign it on the publish page, https://samt.st/relaykit/publish/ (GitHub Pages serving `docs/` on master); when CI has written a release, the Actions run links to it. `yarn publish-page` (from `app/`) opens the same page on localhost instead. The page lists every built release that is not on nostr yet, with its notes and its compose change; "sign and publish" signs with your browser extension. CI never holds a key.
5. Check it before anyone updates: apps page → the installed app shows the update → "review update". The diff must show the image line change.
6. "apply update", then "open". Dev first, then prod.

To change what an app ships without touching its code (compose, config fields, catalog listing), edit `app/apps/<id>/preset.json` and release a new version the same way: a version always means one image and one release payload.

## Releasing a service

1. If the service builds from your own repo (blossom → `bs-dokploy`, grasp → `grasp-dokploy`), commit and push there first and note the commit sha.
2. Create page → "prefill from existing" → the service. Bump `version`, change the compose or config, write the `changelog`, then "publish to nostr".
3. Every image and build must be pinned: a full version tag or a digest (`name:1.2.3`, `name@sha256:…`), and a git build at a commit or a version tag (`…git#<sha>`). Publishing refuses anything that moves (`latest`, `master`, `alpine`).
4. Service cards show "update → v<version>"; "apply update" applies it and keeps the data.

## Releasing relaykit

- **Beta:** bump `version` and `notes` in `app/version.json`, and add the entry at the top of `app/CHANGELOG.md` (`## X.Y.Z — YYYY-MM-DD`, then the notes). Push to master; CI moves `beta`. Without the bump the new build still reports the old version and nobody is offered it.
- **Stable:** `./scripts/release.sh` validates everything, tags `vX.Y.Z` and pushes; CI moves `stable`.
- `notes` are for users: one or two short sentences on what changed and why they care, relaykit concepts only (services, data, domains, disk space).

## Before publishing anything

- [ ] The image exists: the CI run is green and the tag is on ghcr.
- [ ] Release version = image tag = `package.json` version.
- [ ] Every image in a Dockerfile or compose file carries a full version or a digest; CI refuses `latest`, `master`, `alpine`, `3.12-alpine` and the like (`node scripts/check-pinned-images.mjs`).
- [ ] `changelog`, `notes` and `CHANGELOG.md` describe what is actually in it.
