# changelog

## 1.4.0 — 2026-12-31
a maintenance release: nothing changes on your server. an npanel site can now be developed against relays and blossom servers running on your own machine.

## 1.3.7 — 2026-12-23
updates read the same everywhere now: the badge shows the version you would get, and you see the changelog before anything is applied.

## 1.3.6 — 2026-12-23
toast text can be selected and copied, and a blossom running an older server now says so on its card.

## 1.3.5 — 2026-12-23
a blossom running an older server now says so in one line, on its card and in the explorer, instead of showing errors. toast text can be selected and copied.

## 1.3.4 — 2026-12-21
the "data" button on a blossom is a split button now: clicking it opens the blossom explorer as before, and the arrow next to it links to the server's own admin console.

## 1.3.3 — 2026-12-20
the blossom explorer could no longer list your files once apps moved to their own address: it was asking relaykit at its own address instead of the dashboard's. the dashboard now tells an app where relaykit answers, and an app opened in its own tab is lent the session like an embedded one. the app's half of the fix is the blossom explorer's 1.0.1 release.

## 1.3.2 — 2026-12-20
a service installed from a preset that is no longer in the catalog is flagged "preset unavailable" (no longer a red "misconfigured" error) and shows its real status, since nothing is wrong with the service itself. its card stays dimmed as before, but its menu is live and now carries config, so details and logs are reachable.

## 1.3.1 — 2026-12-20
a service whose preset can't be found opens as normal again, with config, logs and actions reachable, and says why it is flagged. strfry relays get their own colour and sort correctly when adding a service.

## 1.3.0 — 2026-12-20
apps are catalog presets now: each app (explorers, pulse, hello world) is its own versioned nostr release you install and update from the apps page — same events, signing and update flow as services, just with an interface attached. apps install with one click (no domains needed) and each runs on its own address, kept apart from the dashboard and from other apps: they only get what their release explicitly grants them. an install shows its progress, a failed one shows why and can be retried, and an update shows what changes before you apply it. every service and app release is now pinned to the exact software it shipped with, so a version always means the same thing.

## 1.2.0 — 2026-12-09
the blossom explorer is a real file explorer now, styled like the rest of relaykit. two tabs: your blossoms (every file on services you deploy here — search, sort, paging, owner filter, preview, delete, upload, no password or login) and other servers (verify any file by hash or link, plus your own files where that server lists them). the server picker is shared with the relay explorer, and service cards show the file count and size each blossom holds.

## 1.1.1 — 2026-11-30
catalog relays are now fully user-managed in settings — relaykit's relay is the seed default, not a forced entry; relay changes apply instantly.

## 1.1.0 — 2026-11-30
the sidebar is now grouped: services, apps and create together, insights/settings/debug under system.

## 1.0.3 — 2026-11-30
npanel services keep their site-domain behavior consistent across edits and updates; code cleanup — the whole codebase typechecks clean again.

## 1.0.2 — 2026-11-30
updates now tidy up after themselves — nothing removed from relaykit leaves stray containers or data on your disk.

## 1.0.1 — 2026-11-30
the preset catalog is now the only source for services — the temporary migration worksheet and bundled preset folders are gone.

## 1.0.0 — 2026-11-29
services can now come from anyone: install presets from the nostr catalog, see update badges with a full diff before applying, and author your own — test-run them on your instance, then publish. settings page holds your key's catalog relays.

## 0.3.9 — 2026-11-29
the installer now sets up docker for you on fresh servers — a clean ubuntu box can go straight to ./scripts/install.sh.

## 0.3.8 — 2026-11-11
security updates across relaykit's core — updated underlying node and dokploy deps.

## 0.3.7 — 2026-09-28
storage sizes and server stats now update immediately after you delete something, no waiting. deleting a group or environment also frees its services' data from disk.

## 0.3.6 — 2026-09-28
deleting a service now frees its data from disk too (it used to linger). new 'clear data' action wipes a service's data and restarts it fresh — config and domains kept, sizes shown before you confirm.


## 0.3.5 — 2026-09-04
self-update race-proofed: 'updating' state in every tab (survives mid-update refresh), page self-heals and reloads when the helper exits; update button can't double-fire

## 0.3.4 — 2026-09-04
real disk accounting: per-service data (exclusive) vs footprint (incl. shared image) on cards/details, debug disk breakdown + top consumers. mit license

## 0.3.3 — 2026-09-04
perf: insights polling backed off (60s/30s) with cached app names and details-only disk-size — dashboard stops hammering the box. npanel app relay queries bounded (8s max wait, 1 retry) so slow relays can't hang site opens

## 0.3.2 — 2026-09-04
routing health tooling: ghost router detection + dns check on the debug page, invalid hostnames rejected at deploy/save, tls retry behind a reconnect modal (no more dashboard hang)

## 0.3.1 — 2026-09-04
fix: services could silently lose ssl (traefik default cert, never healed on redeploy). domain rows now reconcile with configured hosts on every deploy, config save and domain edit

## 0.3.0 — 2026-09-01
insights: warn/critical results now show a top-level banner; changelog fixes

## 0.2.5 — 2026-08-31
fix self-update: bake release.yml into the image (0.2.4's update failed on a missing file)

## 0.2.4 — 2026-08-31
in-app changelog

## 0.2.3 — 2026-08-31
hello-world: ui fix when reusing a post with images

## 0.2.2 — 2026-08-31
hello-world: image previews keep aspect ratio (uniform height, natural width)

## 0.2.1 — 2026-08-31
fix services list with dokploy 0.30; rubix loader while updating

## 0.2.0 — 2026-08-30
handle degraded services & smoother updates

## 0.1.1 — 2026-08-30
refreshed update dialog: release notes, status badges
