# Releasing: relaykit, apps and services

Three different things get versioned, each in its own place. Check which one you are doing before touching a version.

| | what it is | where its version lives | how it reaches users |
|---|---|---|---|
| relaykit | the dashboard + backend | `app/version.json` | CI moves the `beta` image tag on every push to master; `scripts/release.sh` cuts a stable release |
| app | a preset with a UI, code in `app/apps/<id>` (the explorers, hello world, notif-hub) | `app/apps/<id>/package.json` → image `ghcr.io/samthomson/relaykit-app-<id>:<version>` | a nostr release published from the create page; users update on the apps page |
| service | a preset without a UI (strfry, blossom, nostr-rs-relay, grasp, chapar, npanel) | only in its nostr release | a nostr release published from the create page; users update from the service card |

A nostr release is the version users see. An image version only says which build it is. The two must agree: a release's compose has to point at the image of the same version.

A version is a one-off. CI never rebuilds a version that exists, and the create page refuses to publish a version that is already published. A bad release is fixed by shipping the next version, not by reusing the number.

## Working on an app in dev

- `yarn dev` runs the dashboard at `https://localhost:25173` and every app's dev server: relay-explorer 25174, blossom-explorer 25175, nsite-explorer 25176, hello-world 25177, grasp-explorer 25178, notif-hub 25179.
- To open the code you are editing: apps page → the app's card → "open dev server" (dev only).
- "open" on that card, and "data" on a service card, run the *installed* release, at `https://localhost:<app port>/apps/<id>/`. They change only after a release is published and applied.

## Releasing an app

1. Test it through "open dev server" first.
2. Bump `version` in `app/apps/<id>/package.json`. CI builds a version exactly once, so any code change after a version is built needs a new version.
3. Commit, push to master, and wait for the "Build and Push RelayKit Image" run to go green. It publishes `ghcr.io/samthomson/relaykit-app-<id>:<version>`. A manual run on a branch builds app images too.
4. Create page → "prefill from existing" → the app. The form loads the *previous* release, so there are three edits to make:
   - `version`: the new version, the same number as in package.json. The form leaves it empty; type the number you built.
   - the compose `image:` line: `ghcr.io/samthomson/relaykit-app-<id>:<version>`
   - `changelog`: what changed; it is shown in the update dialog

   Then "publish to nostr" (your extension signs it).
5. Check it before anyone updates: apps page → the installed app shows "update available" → "update". The diff must show the image line change. If it does not, the compose is wrong: bump package.json, let CI build, and publish that new version with the image line fixed.
6. "apply update", then "open". Dev first, then prod.

## Releasing a service

1. If the service builds from your own repo (blossom → `bs-dokploy`, grasp → `grasp-dokploy`), commit and push there first and note the commit sha.
2. Create page → "prefill from existing" → the service. Bump `version`, change the compose or config, write the `changelog`, then "publish to nostr".
3. Every image and build must be pinned: a full version tag or a digest (`name:1.2.3`, `name@sha256:…`), and a git build at a commit or a version tag (`…git#<sha>`). Publishing refuses anything that moves (`latest`, `master`, `alpine`).
4. Service cards show "update available"; "update + redeploy" applies it and keeps the data.

## Releasing relaykit

- **Beta:** bump `version` and `notes` in `app/version.json`, and add the entry at the top of `app/CHANGELOG.md` (`## X.Y.Z — YYYY-MM-DD`, then the notes). Push to master; CI moves `beta`. Without the bump the new build still reports the old version and nobody is offered it.
- **Stable:** `./scripts/release.sh` validates everything, tags `vX.Y.Z` and pushes; CI moves `stable`.
- `notes` are for users: one or two short sentences on what changed and why they care, relaykit concepts only (services, data, domains, disk space).

## Before publishing anything

- [ ] The image exists: the CI run is green and the tag is on ghcr.
- [ ] Release version = image tag = `package.json` version.
- [ ] Every image in a Dockerfile or compose file carries a full version or a digest; CI refuses `latest`, `master`, `alpine`, `3.12-alpine` and the like (`node scripts/check-pinned-images.mjs`).
- [ ] `changelog`, `notes` and `CHANGELOG.md` describe what is actually in it.
