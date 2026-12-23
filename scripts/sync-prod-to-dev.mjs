#!/usr/bin/env node
/**
 * Copy a relaykit instance's services into this dev setup: same compose, same config, same software. Data is
 * left behind unless asked for, because volumes on prod run to tens of gigabytes.
 *
 *   node scripts/sync-prod-to-dev.mjs --dry-run                 # list what would be copied, with data sizes
 *   node scripts/sync-prod-to-dev.mjs --only blossom.example.com             # one service, by its exact hostname, service only
 *   node scripts/sync-prod-to-dev.mjs --only blossom.example.com --with-data # the same, with its data
 *   node scripts/sync-prod-to-dev.mjs                           # everything not copied yet, service only
 *   node scripts/sync-prod-to-dev.mjs --refresh                 # copy again, replacing the dev copies
 *
 * The source is DEPLOY_HOST from .env (prod) over ssh, or `--source local` for this machine's docker. It is only
 * ever read: composes and env come from dokploy's API through the relaykit container, volumes are tarred straight
 * off the docker directory, and images built on the source (blossom, grasp) are `docker save`d and run here under
 * emulation (`platform: linux/amd64`), so an old server stays the old server.
 *
 * Each service is recreated in dev as a custom service with its prod compose and env. Hostnames become
 * `<name>.local` and are added to scripts/dev-domains.txt (then certs and Caddy are regenerated); the lines for
 * /etc/hosts are printed at the end (or written with --write-hosts). Path-routed apps are skipped: install those
 * from the catalog.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

// --- options -------------------------------------------------------------------------------------

const usage = () => console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 18).join('\n'))
const fail = (message) => { console.error(`error: ${message}`); process.exit(1) }

const opts = { source: null, only: [], dryRun: false, refresh: false, suffix: '', withData: false, writeHosts: false, yes: false }
const raw = process.argv.slice(2)
for (let i = 0; i < raw.length; i += 1) {
  const arg = raw[i]
  const next = () => { i += 1; return raw[i] ?? fail(`${arg} needs a value`) }
  if (arg === '--source') opts.source = next()
  else if (arg === '--only') opts.only.push(next().toLowerCase())
  else if (arg === '--dry-run') opts.dryRun = true
  else if (arg === '--refresh') opts.refresh = true
  else if (arg === '--with-data') opts.withData = true
  else if (arg === '--suffix') opts.suffix = next()
  else if (arg === '--write-hosts') opts.writeHosts = true
  else if (arg === '--yes') opts.yes = true
  else if (arg === '-h' || arg === '--help') { usage(); process.exit(0) }
  else fail(`unknown option ${arg}`)
}

const repoRoot = resolve(new URL('.', import.meta.url).pathname, '..')
const envFile = join(repoRoot, '.env')
const dotEnv = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, 'utf8').split('\n').filter((line) => /^[A-Z_]+=/.test(line)).map((line) => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1).replace(/^["']|["']$/g, '')] })) : {}
const localSource = opts.source === 'local'
const host = localSource ? null : (opts.source ?? dotEnv.DEPLOY_HOST ?? fail('no source: set DEPLOY_HOST in .env or pass --source <ssh target> | local'))
if (localSource && !opts.suffix) opts.suffix = '-copy' // never collide with the services being copied

// --- running things ------------------------------------------------------------------------------

const run = (command, { input, cwd } = {}) => execFileSync('sh', ['-c', command], { input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit'], cwd })
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean)
const source = (command, { input } = {}) => localSource
  ? run(command, { input })
  : execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', host, command], { input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit'] })
/** A command on the source whose stdout is a binary stream. */
const sourceStream = (command) => localSource ? spawn('sh', ['-c', command]) : spawn('ssh', ['-o', 'BatchMode=yes', host, command])
const collect = (child) => new Promise((ok, failPromise) => {
  const chunks = []
  child.stdout.on('data', (chunk) => chunks.push(chunk))
  child.stderr.on('data', (chunk) => process.stderr.write(chunk))
  child.on('close', (code) => (code === 0 ? ok(Buffer.concat(chunks)) : failPromise(new Error(`${child.spawnargs.at(-1)} exited ${code}`))))
})
const toFile = (child, file) => new Promise((ok, failPromise) => {
  const out = createWriteStream(file)
  child.stdout.pipe(out)
  child.stderr.on('data', (chunk) => process.stderr.write(chunk))
  child.on('close', (code) => (code === 0 ? ok() : failPromise(new Error(`${child.spawnargs.at(-1)} exited ${code}`))))
})
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
const ask = (question) => new Promise((ok) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); rl.question(question, (answer) => { rl.close(); ok(answer.trim().toLowerCase()) }) })

/** The relaykit container on a host: the one plain `relaykit` image (not an app, not the dokploy stack). */
const relaykitContainer = (list) => lines(list).find((name) => /relaykit/.test(name) && !/app-|notif|dokploy|caddy|postgres|traefik|self-update|hello-world/.test(name))
const sourceRelaykit = relaykitContainer(source("docker ps --format '{{.Names}}'")) ?? fail('could not find the relaykit container on the source')
const devRelaykit = relaykitContainer(run("docker ps --format '{{.Names}}' | grep -i dev || true")) ?? fail('could not find the dev relaykit container (is `yarn dev` running?)')
const localArch = run('uname -m').trim() === 'arm64' ? 'arm64' : 'amd64'

// --- reading the source --------------------------------------------------------------------------

/** Composes as dokploy holds them, read with the same dokploy key relaykit uses (the key never leaves the container). */
const readComposes = () => JSON.parse(source(`docker exec -i ${sourceRelaykit} node -`, { input: `
const fs = require('fs')
const key = fs.readFileSync('/app/.relaykit/bootstrap-key', 'utf8').trim().split(/\\r?\\n/)[0]
const get = async (path) => {
  const response = await fetch('http://dokploy:3000' + path, { headers: { 'x-api-key': key } })
  if (!response.ok) throw new Error(path + ' ' + response.status)
  return response.json()
}
const main = async () => {
  const rows = []
  for (const project of await get('/api/project.all')) {
    for (const environment of project.environments ?? []) {
      for (const { composeId } of environment.compose ?? []) {
        const one = await get('/api/compose.one?composeId=' + composeId)
        rows.push({
          composeId,
          name: one.name,
          appName: one.appName,
          description: one.description,
          env: one.env,
          composeFile: one.composeFile,
          domains: (one.domains ?? []).map((domain) => ({ host: domain.host, https: domain.https })),
        })
      }
    }
  }
  console.log(JSON.stringify(rows))
}
main().catch((error) => { console.error(error.message); process.exit(1) })
` }))

const parseEnv = (text) => Object.fromEntries((text ?? '').split('\n').filter((line) => line.includes('=')).map((line) => { const at = line.indexOf('='); return [line.slice(0, at).trim(), line.slice(at + 1).trim()] }))
const serviceBlocks = (compose) => Object.fromEntries(compose.split(/^ {2}(?=[a-z0-9_-]+:$)/m).slice(1).map((block) => [/^([a-z0-9_-]+):$/m.exec(block)?.[1] ?? '', block]))

/** Containers of one compose project on the source: image, volume names, state. No env, no secrets. */
const readContainers = (appName) => lines(source(`ids=$(docker ps -aq --filter label=com.docker.compose.project=${appName}); [ -n "$ids" ] && docker inspect --format '{{.Name}}|{{.Config.Image}}|{{.Image}}|{{.State.Running}}|{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}},{{end}}{{end}}' $ids || true`))
  .map((line) => { const [name, image, imageId, running, volumes] = line.split('|'); return { name: name.replace(/^\//, ''), image, imageId, running: running === 'true', volumes: volumes.split(',').filter(Boolean) } })
/** Sizes in bytes of several volumes at once: one round trip. */
const volumeSizes = (volumes) => {
  if (volumes.length === 0) return {}
  const rows = localSource
    ? volumes.flatMap((volume) => run(`docker run --rm -v ${volume}:/v:ro alpine du -sk /v`).trim().split('\n').map((row) => `${Number(row.split('\t')[0]) * 1024}\t${volume}`))
    : source(`du -s --block-size=1 ${volumes.map((volume) => `/var/lib/docker/volumes/${volume}/_data`).join(' ')}`).trim().split('\n')
  return Object.fromEntries(rows.map((row) => { const [size, path] = row.split('\t'); return [path.replace(/^.*\/volumes\//, '').replace(/\/_data$/, '').replace('/v', ''), Number(size)] }))
}
const imageArches = (images) => {
  if (images.length === 0) return {}
  const rows = localSource
    ? run(`docker image inspect --format '{{index .RepoTags 0}} {{.Architecture}}' ${images.join(' ')}`).trim().split('\n')
    : source(`docker image inspect --format '{{index .RepoTags 0}} {{.Architecture}}' ${images.join(' ')}`).trim().split('\n')
  return Object.fromEntries(rows.map((row) => row.trim().split(' ')))
}
const exportVolume = (volume, file) => toFile(sourceStream(localSource
  ? `docker run --rm -v ${volume}:/from:ro alpine tar czf - -C /from .`
  : `tar czf - -C /var/lib/docker/volumes/${volume}/_data .`), file)
const exportImage = (image) => new Promise((ok, failPromise) => {
  const save = sourceStream(`docker save ${image}`)
  const load = spawn('docker', ['load'], { stdio: ['pipe', 'inherit', 'inherit'] })
  save.stdout.pipe(load.stdin)
  save.stderr.on('data', (chunk) => process.stderr.write(chunk))
  save.on('close', (code) => (code === 0 ? ok() : failPromise(new Error(`docker save ${image} exited ${code}`))))
})

// --- writing dev ---------------------------------------------------------------------------------

const mintToken = () => run(`docker exec ${devRelaykit} node -e "
const { nip19 } = require('/app/node_modules/nostr-tools')
const jwt = require('/app/node_modules/jsonwebtoken')
const npub = require('fs').readFileSync('/app/.relaykit/owner-npub', 'utf8').trim()
console.log(jwt.sign({ npub: nip19.decode(npub).data }, process.env.JWT_SECRET, { expiresIn: '2h' }))
"`).trim()
/** One tRPC call the way the dashboard makes it: a query with no input, or a batched mutation. */
const trpc = async (procedure, input, token) => {
  const headers = { Authorization: `Bearer ${token}` }
  const response = input === undefined
    ? await fetch(`http://localhost:4000/trpc/${procedure}`, { headers })
    : await fetch(`http://localhost:4000/trpc/${procedure}?batch=1`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ 0: input }) })
  const payload = await response.json()
  const first = Array.isArray(payload) ? payload[0] : payload
  if (!first?.result) throw new Error(first?.error?.message ?? `${procedure} failed (${response.status})`)
  return first.result.data
}

const domainsFile = join(repoRoot, 'scripts', 'dev-domains.txt')
const addDevDomains = (hosts) => {
  const current = readFileSync(domainsFile, 'utf8').split('\n')
  const missing = hosts.filter((name) => !current.includes(name))
  if (missing.length === 0) return []
  const at = current.lastIndexOf('localhost')
  current.splice(at >= 0 ? at : current.length, 0, ...missing)
  writeFileSync(domainsFile, current.join('\n'))
  return missing
}

// --- the plan ------------------------------------------------------------------------------------

const TYPE_BY_PRESET = { strfry: 'relay', 'nostr-rs-relay': 'relay' }
/** The compose service a container belongs to: `<project>-<service>-<n>`, longest service name wins. */
const serviceOf = (containerName, blocks) => Object.keys(blocks).filter((name) => containerName.includes(`-${name}-`)).sort((a, b) => b.length - a.length)[0] ?? ''
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** A service's compose with the `build:` of a from-source service replaced by the image it runs on the source. */
const withSavedImage = (compose, service, image, platform) => {
  const blocks = serviceBlocks(compose)
  const block = blocks[service]
  if (!block) return compose
  const rows = block.split('\n')
  const at = rows.findIndex((row) => /^\s+build:/.test(row))
  if (at < 0) return compose
  const indent = /^\s*/.exec(rows[at])[0]
  let end = at + 1
  while (end < rows.length && rows[end].trim() && /^\s*/.exec(rows[end])[0].length > indent.length) end += 1
  rows.splice(at, end - at, `${indent}image: ${image}`, ...(platform ? [`${indent}platform: ${platform}`] : []))
  return compose.replace(block, rows.join('\n'))
}

const main = async () => {
  const scratch = join(tmpdir(), `relaykit-sync-${Date.now()}`)
  mkdirSync(scratch, { recursive: true })
  const token = mintToken()
  const devServices = await trpc('listServices', undefined, token)
  const devAppIds = new Set(devServices.map((service) => service.presetId))

  // --only takes exact hostnames, the one identifier the dashboard shows for a service
  const rowsIn = readComposes().filter((row) => opts.only.length === 0 || (row.domains ?? []).some((domain) => opts.only.includes((domain.host ?? '').toLowerCase())))
  if (opts.only.length > 0 && rowsIn.length === 0) fail(`no service has the hostname ${opts.only.map((host) => `"${host}"`).join(', ')} (run with --dry-run and no --only to list them)`)
  const everyVolume = new Set()
  const everyImage = new Set()
  const plan = []
  for (const row of rowsIn) {
    const env = parseEnv(row.env)
    const hosts = row.domains.map((domain) => domain.host).filter((name) => name && !name.startsWith('*'))
    const skip = (why) => plan.push({ row, env, hosts, skip: why })
    if (env.RELAYKIT_APP_PORT) { skip('path-routed app: install it from the catalog'); continue }
    if (!row.appName) { skip('no containers on the source'); continue }

    const containers = readContainers(row.appName)
    const volumes = [...new Set(containers.flatMap((container) => container.volumes))]
    const blocks = serviceBlocks(row.composeFile ?? '')
    const built = containers.filter((container) => /^\s+build:/m.test(blocks[serviceOf(container.name, blocks)] ?? ''))
    for (const volume of volumes) everyVolume.add(volume)
    for (const container of built) everyImage.add(container.image)
    // `<first label>-<second label>.local`: the first label alone collides (relay.x, relay.y)
    const devHosts = hosts.map((name) => `${slug(name.split('.').length > 2 ? name.split('.').slice(0, 2).join('-') : name.split('.')[0])}${opts.suffix}.local`)
    const rewrite = (textValue) => hosts.reduce((out, name, index) => out.split(name).join(devHosts[index]), textValue)
    const appId = slug(`${row.description ?? 'service'}-${devHosts[0]?.replace(/\.local$/, '').replace(/-copy$/, '') ?? 'service'}${localSource && !devHosts.length ? opts.suffix : ''}`)
    const suffix = /-(\d+)$/.exec(row.name ?? '')?.[1]
    let template = suffix ? (row.composeFile ?? '').split(suffix).join('{{DEPLOY_SUFFIX}}') : (row.composeFile ?? '')
    template = rewrite(template)
    const routable = Object.values(blocks).find((block) => block.includes('dokploy-network') && /expose:/.test(block)) ?? Object.values(blocks).find((block) => /expose:/.test(block)) ?? ''
    const serviceName = /^([a-z0-9_-]+):$/m.exec(routable)?.[1] ?? ''
    const internalPort = Number(/expose:\s*\n\s*-\s*"?(\d+)/.exec(routable)?.[1] ?? 0)
    // relaykit routes a service by the host in its config (and falls back to RELAY_HOST when none is named), so the
    // config and the registered domains have to agree before anything is copied
    const hostKeys = hosts.map((name) => Object.keys(env).find((key) => env[key] === name) ?? '')
    const stray = Object.entries(env).filter(([, value]) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value) && !hosts.includes(value))
    if (stray.length > 0 || hostKeys.some((key) => !key)) {
      skip(`its config and its registered domains disagree (config: ${stray.map(([key, value]) => `${key}=${value}`).join(', ') || 'none stray'}; domains: ${hosts.join(', ') || 'none'})`)
      continue
    }
    const domainConfigKey = hostKeys[0] ?? ''
    plan.push({
      row, env, hosts, devHosts, containers, volumes, appId, built, template, serviceName, internalPort, domainConfigKey,
      existing: devAppIds.has(appId),
      skip: !internalPort ? 'could not read its port from the compose' : !row.composeFile ? 'no compose file' : null,
    })
  }

  // names must not collide either: a second service with the same id gets -2, -3…
  const seen = new Map()
  for (const item of plan) {
    if (item.skip) continue
    const count = seen.get(item.appId) ?? 0
    seen.set(item.appId, count + 1)
    if (count > 0) item.appId = `${item.appId}-${count + 1}`
  }
  const sizesOf = volumeSizes([...everyVolume])
  const archesOf = imageArches([...everyImage])
  for (const item of plan) {
    if (item.skip) continue
    for (const container of item.built) {
    const emulated = localSource ? null : archesOf[container.image] === 'amd64' && localArch === 'arm64' ? 'linux/amd64' : null
    const service = serviceOf(container.name, serviceBlocks(item.template))
    item.template = withSavedImage(item.template, service, container.image, emulated)
    }
  }

  // report
  let total = 0
  for (const item of plan) {
    if (item.skip) { console.log(`skip   ${item.row.name}: ${item.skip}`); continue }
    if (item.existing && !opts.refresh) { console.log(`keep   ${item.row.name}: already copied as ${item.appId} (--refresh replaces it)`); continue }
    const sizes = item.volumes.map((volume) => ({ volume, size: sizesOf[volume] ?? 0 }))
    item.sizes = sizes
    total += sizes.reduce((sum, entry) => sum + entry.size, 0)
    const data = sizes.map((entry) => `${entry.volume.replace(/_\d+$/, '')} ${(entry.size / 1024 ** 2).toFixed(0)}M`).join(', ') || 'no volumes'
    const images = item.built.length > 0 ? `, image ${item.built.map((container) => container.image).join(', ')} (saved)` : ''
    console.log(`copy   ${item.row.name}: ${item.row.description ?? ''} ${item.hosts.join(', ') || 'no domain'} → ${item.devHosts.join(', ') || '-'}; ${data}${opts.withData ? '' : ' (not copied without --with-data)'}${images}`)
  }
  const count = plan.filter((item) => !item.skip && !(item.existing && !opts.refresh)).length
  console.log(opts.withData
    ? `\n${count} to copy with ${(total / 1024 ** 3).toFixed(2)} GB of data (plus a few minutes of setup; roughly a minute per GB over the network).`
    : `\n${count} to copy, service only (${(total / 1024 ** 3).toFixed(2)} GB of data left behind; add --with-data to copy it, roughly a minute per GB).`)
  if (opts.dryRun) return

  const todo = plan.filter((item) => !item.skip && !(item.existing && !opts.refresh))
  if (todo.length === 0) return console.log('nothing to do.')
  if (!opts.yes && (await ask('\ncopy these? [y/N] ')) !== 'y') return console.log('aborted.')

  const newHosts = addDevDomains(todo.flatMap((item) => item.devHosts))
  for (const item of todo) {
    console.log(`\n→ ${item.row.name}`)
    if (item.existing) {
      const existing = devServices.find((service) => service.presetId === item.appId)
      await trpc('deleteService', { composeId: existing.composeId }, token)
    }
    for (const container of item.built) if (!localSource) { process.stdout.write(`  saving image ${container.image}… `); await exportImage(container.image); console.log('loaded') }
    await trpc('deployCustomService', {
      appId: item.appId,
      label: `${item.row.description ?? 'service'} ${item.hosts[0]?.split('.')[0] ?? ''}${opts.suffix}`.trim(),
      composeFile: item.template,
      internalPort: item.internalPort,
      type: TYPE_BY_PRESET[item.row.description] ?? item.row.description,
      serviceName: item.serviceName,
      ...(item.domainConfigKey ? { domainConfigKey: item.domainConfigKey } : {}),
      config: Object.fromEntries(Object.entries(item.env).map(([key, value]) => [key, item.hosts.reduce((out, name, index) => out.split(name).join(item.devHosts[index]), value)])),
    }, token)
    if (!opts.withData || item.volumes.length === 0) { console.log(`  deployed (${opts.withData ? 'no data to restore' : 'service only, no data'})`); continue }

    // wait for the deploy to create the volumes, then fill them from the source
    let project = ''
    for (let attempt = 0; attempt < 180 && !project; attempt += 1) {
      await sleep(5000)
      project = lines(run(`docker ps -a --filter label=com.docker.compose.project --format '{{.Label "com.docker.compose.project"}}'`)).find((name) => name.startsWith(`${item.appId}-`) && lines(run(`docker volume ls -q --filter label=com.docker.compose.project=${name}`)).length > 0) ?? ''
    }
    if (!project) { console.log('  deployed, but its volumes never appeared: data not restored'); continue }
    const devVolumes = lines(run(`docker volume ls -q --filter label=com.docker.compose.project=${project}`))
    const containers = lines(run(`docker ps -a --filter label=com.docker.compose.project=${project} --format '{{.Names}}'`))
    run(`docker stop ${containers.join(' ')}`)
    for (const volume of item.volumes) {
      const base = volume.replace(`${item.row.appName}_`, '').replace(/_\d+$/, '') // `<project>_<name>_<suffix>` on the source
      const target = devVolumes.find((name) => name.replace(`${project}_`, '').replace(/_\d+$/, '') === base)
      if (!target) { console.log(`  no dev volume matches ${volume}: its data was not restored`); continue }
      const file = join(scratch, `${volume}.tgz`)
      process.stdout.write(`  ${base}: copying… `)
      await exportVolume(volume, file)
      run(`docker run --rm -v ${target}:/to -v ${scratch}:/backup:ro alpine sh -c 'find /to -mindepth 1 -delete && tar xzf /backup/${volume}.tgz -C /to'`)
      console.log('restored')
    }
    run(`docker start ${containers.join(' ')}`)
  }
  rmSync(scratch, { recursive: true, force: true })

  if (newHosts.length > 0) {
    run('./scripts/gen-dev-certs.sh', { cwd: repoRoot })
    run('docker compose --profile dev restart caddy dokploy-traefik-dev', { cwd: repoRoot })
  }
  const hostsBlock = todo.flatMap((item) => item.devHosts).map((name) => `127.0.0.1 ${name}`)
  if (opts.writeHosts) for (const line of hostsBlock) run(`grep -q '^${line}$' /etc/hosts || sudo sh -c 'echo ${line} >> /etc/hosts'`)
  console.log(`\ndone. ${opts.writeHosts ? 'hosts written.' : 'add to /etc/hosts if they are not there yet:'}${opts.writeHosts ? '' : `\n${hostsBlock.join('\n')}`}`)
}

main().catch((error) => { console.error(error.message); process.exit(1) })
