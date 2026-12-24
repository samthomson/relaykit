/**
 * Publish page: lists the app releases CI built (the repo's `releases` branch) and that are not on nostr yet,
 * with their notes and the compose change, and signs them with the publisher's browser extension (NIP-07). The
 * release files are produced by scripts/write-release-file.ts; this page only signs and broadcasts.
 *
 * The URL can override where the releases are read from, and who publishes to where (for a scratch test):
 *   ?source=https://host/branch-root&relays=wss://some-relay&publisher=npub…
 */
import { nip19, verifyEvent } from 'https://esm.sh/nostr-tools@2.23.3'
import { SimplePool } from 'https://esm.sh/nostr-tools@2.23.3/pool'

const RELEASE_KIND = 30063
const LISTING_KIND = 32267

const params = new URLSearchParams(location.search)
const config = await (await fetch('./config.json')).json()
const publisherNpub = params.get('publisher') ?? config.publisherNpub
const relays = params.get('relays')?.split(',').filter(Boolean) ?? config.relays
// where CI writes the releases: the `releases` branch of the repo, as plain files
const source = params.get('source') ?? `https://raw.githubusercontent.com/${config.repo}/${config.branch}`
const publisher = nip19.decode(publisherNpub).data
const pool = new SimplePool()

document.getElementById('publisher').textContent = publisherNpub
document.getElementById('relays').textContent = relays.join(', ')

/** Every release of one app that is on nostr: version → event. */
const publishedReleases = async (app) => {
  const events = await pool.querySync(relays, { kinds: [RELEASE_KIND], authors: [publisher], '#i': [app] })
  return new Map(events.map((event) => [event.tags.find(([name]) => name === 'version')?.[1], event]))
}

const compareVersions = (a, b) => {
  const parts = (version) => version.split('.').map(Number)
  const left = parts(a)
  const right = parts(b)
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

/** Line diff of two texts, as rows of `[prefix, line]`. */
const diffLines = (before, after) => {
  const a = before.split('\n')
  const b = after.split('\n')
  const common = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) {
    common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
  }
  const rows = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { rows.push([' ', a[i]]); i += 1; j += 1 } else if (common[i + 1][j] >= common[i][j + 1]) { rows.push(['-', a[i]]); i += 1 } else { rows.push(['+', b[j]]); j += 1 }
  }
  while (i < a.length) { rows.push(['-', a[i]]); i += 1 }
  while (j < b.length) { rows.push(['+', b[j]]); j += 1 }
  return rows
}

const element = (html) => {
  const template = document.createElement('template')
  template.innerHTML = html.trim()
  return template.content.firstElementChild
}

const text = (value) => { const span = document.createElement('span'); span.textContent = value ?? ''; return span }

const showSigner = async () => {
  const line = document.getElementById('signer')
  if (!window.nostr) { line.textContent = 'no signer extension found: install or enable one, then reload.'; return false }
  const signer = nip19.npubEncode(await window.nostr.getPublicKey())
  if (signer !== publisherNpub) { line.textContent = `this signer (${signer}) is not the publisher (${publisherNpub}), so it cannot publish these releases.`; return false }
  line.textContent = `signing as ${signer}`
  return true
}

const signAndPublish = async (file, button) => {
  button.disabled = true
  const status = button.parentElement.querySelector('.status')
  status.textContent = 'waiting for the signature…'
  try {
    const created = Math.floor(Date.now() / 1000)
    const release = await window.nostr.signEvent({ ...file.release, created_at: created })
    if (!verifyEvent(release)) throw new Error('the signer returned a release event with an invalid signature')
    // the listing points at the release just signed; its id only exists now
    const listingTemplate = { ...file.listing, tags: file.listing.tags.map((tag) => tag[0] === 'e' ? ['e', release.id, relays[0]] : tag) }
    const listing = await window.nostr.signEvent({ ...listingTemplate, created_at: created })
    if (!verifyEvent(listing)) throw new Error('the signer returned a listing event with an invalid signature')
    await Promise.all([pool.publish(relays, release), pool.publish(relays, listing)])
    // sending is not storing: "published" only once a relay actually holds the release
    let stored = false
    for (let attempt = 0; attempt < 10 && !stored; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 700))
      stored = (await pool.querySync(relays, { kinds: [RELEASE_KIND], authors: [publisher], ids: [release.id] })).length > 0
    }
    if (!stored) throw new Error('no relay stored the release, so nothing was published. Check the relays in the footer.')
    status.textContent = `published · release ${release.id.slice(0, 8)} · listing ${listing.id.slice(0, 8)}`
    status.className = 'status ok'
    return release
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error)
    status.className = 'status error'
    button.disabled = false
    return null
  }
}

const renderRelease = (file, published, previous) => {
  const previousCompose = previous ? JSON.parse(previous.content).files['docker-compose.yml'] : ''
  const compose = JSON.parse(file.release.content).files['docker-compose.yml']
  const card = element(`<section class="release ${published ? 'done' : ''}">
    <header>
      <h2></h2>
      <div class="meta"></div>
    </header>
    <p class="notes"></p>
    <div class="change"><div class="label status"></div><pre class="diff"></pre></div>
    <details><summary>release event (kind ${RELEASE_KIND})</summary><pre class="release-event"></pre></details>
    <details><summary>listing event (kind ${LISTING_KIND})</summary><pre class="listing-event"></pre></details>
    <div class="actions"><button></button> <span class="status"></span></div>
  </section>`)
  card.querySelector('h2').append(text(`${file.app} ${file.version}`))
  card.querySelector('.meta').append(text(`${file.image} · built ${file.writtenAt.slice(0, 10)} from ${file.commit}`))
  card.querySelector('.notes').append(text(file.notes))
  const diff = card.querySelector('.diff')
  card.querySelector('.change .label').append(text(previous ? `compose change since ${previous.tags.find(([name]) => name === 'version')?.[1]}` : 'compose (first release on nostr)'))
  for (const [prefix, lineText] of diffLines(previousCompose, compose)) {
    diff.append(Object.assign(document.createElement(prefix === '+' ? 'ins' : prefix === '-' ? 'del' : 'span'), { className: prefix === '+' ? 'add' : prefix === '-' ? 'del' : '', textContent: `${prefix} ${lineText}\n` }))
  }
  card.querySelector('.release-event').textContent = JSON.stringify({ ...file.release, created_at: '<set when signed>' }, null, 2)
  // the listing's `e` tag points at the release event, whose id only exists once it is signed; the preview
  // shows the tag as it will be signed (id, then the relay hint)
  const signedListing = { ...file.listing, tags: file.listing.tags.map((tag) => tag[0] === 'e' ? ['e', '<id of the release event, once signed>', relays[0]] : tag) }
  card.querySelector('.listing-event').textContent = JSON.stringify(signedListing, null, 2)
  const button = card.querySelector('button')
  const status = card.querySelector('.actions .status')
  if (published) {
    button.remove()
    status.textContent = `published · ${published.id.slice(0, 12)}`
    status.className = 'status ok'
  } else {
    button.textContent = 'sign and publish'
    button.disabled = true
    button.addEventListener('click', async () => {
      const release = await signAndPublish(file, button)
      if (release) renderRelease(file, release, previous).replace(card)
    })
  }
  return card
}

const main = async () => {
  const canSign = await showSigner()
  const index = await (await fetch(`${source}/index.json`)).json().catch(() => [])
  const files = (await Promise.all(index.map((entry) => fetch(`${source}/${entry.app}/${entry.version}.json`).then((response) => (response.ok ? response.json() : null)))))
    .filter(Boolean)
  const main = document.getElementById('releases')
  main.replaceChildren()
  if (files.length === 0) { main.append(text('no releases built yet.')); return }
  const perApp = new Map()
  for (const app of new Set(files.map((file) => file.app))) perApp.set(app, await publishedReleases(app))
  const cards = files.map((file) => {
    const published = perApp.get(file.app)
    // the release this one replaces on nostr: the highest published version below it
    const previous = [...published.keys()].filter((version) => compareVersions(version, file.version) < 0).sort(compareVersions).at(-1)
    return { file, card: renderRelease(file, published.get(file.version), previous ? published.get(previous) : null) }
  })
  const pending = cards.filter(({ file, card }) => !card.classList.contains('done'))
  const done = cards.filter(({ card }) => card.classList.contains('done'))
  if (pending.length > 0 && canSign) for (const { card } of pending) card.querySelector('button').disabled = false
  main.replaceChildren(...pending.map(({ card }) => card), ...(done.length > 0 ? [element('<h2>already published</h2>')] : []), ...done.map(({ card }) => card))
}

main().catch((error) => {
  const main = document.getElementById('releases')
  main.replaceChildren(text(`could not load the releases: ${error instanceof Error ? error.message : String(error)}`))
})
