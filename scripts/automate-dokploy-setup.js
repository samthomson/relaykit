#!/usr/bin/env node

/**
 * Provision relaykit's dokploy system account + bootstrap API key over better-auth's
 * REST endpoints — no browser automation, so dokploy UI changes can't break installs.
 *
 * The account itself is created/promoted by setup-relaykit-auth.sh beforehand; this
 * script signs in, scopes a fresh API key to the user's organization (dokploy's
 * api-key middleware rejects organization-less keys), verifies the key against the
 * admin API, and writes /app/.relaykit/{bootstrap-key,owner-npub}.
 */

const { writeFileSync, mkdirSync } = require('fs')

const DOKPLOY_URL = process.env.DOKPLOY_URL || 'http://dokploy:3000'

const main = async () => {
  const email = process.env.SYSTEM_EMAIL
  const password = process.env.SYSTEM_PASSWORD
  const ownerNpub = process.env.OWNER_NPUB
  if (!email || !password || !ownerNpub) {
    console.error('Missing required environment variables (SYSTEM_EMAIL, SYSTEM_PASSWORD, OWNER_NPUB)')
    process.exit(1)
  }
  // Sign in as the system account; on a fresh install it doesn't exist yet, so register
  // it first. better-auth's CSRF check requires a same-origin Origin header — browsers
  // send it automatically, node doesn't.
  const origin = DOKPLOY_URL
  const authHeaders = { 'Content-Type': 'application/json', Origin: origin }
  const creds = JSON.stringify({ email, password, name: 'System', lastName: 'User' })
  let signInRes = await fetch(`${DOKPLOY_URL}/api/auth/sign-in/email`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ email, password }) })
  if (signInRes.status === 401) {
    const registerRes = await fetch(`${DOKPLOY_URL}/api/auth/sign-up/email`, { method: 'POST', headers: authHeaders, body: creds })
    if (!registerRes.ok) {
      throw new Error(`registration failed: HTTP ${registerRes.status} ${(await registerRes.text()).slice(0, 200)}`)
    }
    signInRes = await fetch(`${DOKPLOY_URL}/api/auth/sign-in/email`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ email, password }) })
  }
  if (!signInRes.ok) {
    throw new Error(`sign-in failed: HTTP ${signInRes.status} ${(await signInRes.text()).slice(0, 200)}`)
  }
  const cookie = (signInRes.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(';')[0])
    .join('; ')
  if (!cookie) throw new Error('sign-in returned no session cookie')
  const authed = { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin }

  // The API key must carry an organizationId — dokploy rejects org-less keys outright.
  // Organizations live in dokploy's own tRPC (query → GET with a superjson input).
  const orgRes = await fetch(`${DOKPLOY_URL}/api/trpc/organization.all?input=${encodeURIComponent('{"json":null}')}`, {
    headers: authed,
  })
  const orgPayload = await orgRes.json().catch(() => null)
  const organization = orgPayload?.result?.data?.json?.[0]
  if (!organization?.id) {
    throw new Error(`could not resolve an organization for the system account: ${JSON.stringify(orgPayload).slice(0, 200)}`)
  }

  // Create the bootstrap key via dokploy's own tRPC (their UI path). The public
  // better-auth endpoint can't set rate limiting (server-only property) and its default
  // is 10 requests/day — which the app burns in one page load. This route accepts
  // rateLimitEnabled:false.
  const keyRes = await fetch(`${DOKPLOY_URL}/api/trpc/user.createApiKey`, {
    method: 'POST',
    headers: authed,
    body: JSON.stringify({
      json: {
        name: 'relaykit',
        metadata: { organizationId: organization.id },
        rateLimitEnabled: false,
      },
    }),
  })
  const keyBody = (await keyRes.json().catch(() => null))?.result?.data?.json
  if (!keyRes.ok || !keyBody?.key) {
    throw new Error(`api-key creation failed: HTTP ${keyRes.status} ${JSON.stringify(keyBody).slice(0, 200)}`)
  }

  // Verify the key actually authenticates the admin API before calling this a success.
  const probe = await fetch(`${DOKPLOY_URL}/api/project.all`, { headers: { 'x-api-key': keyBody.key } })
  if (!probe.ok) {
    throw new Error(`generated key failed verification against /api/project.all: HTTP ${probe.status}`)
  }

  mkdirSync('/app/.relaykit', { recursive: true })
  writeFileSync('/app/.relaykit/bootstrap-key', keyBody.key)
  writeFileSync('/app/.relaykit/owner-npub', ownerNpub.trim())
  console.log('✓ API key generated, verified, and saved')
  console.log('✓ Owner npub saved')
}

main().catch((error) => {
  console.error('Fatal error:', error.message)
  process.exit(1)
})
