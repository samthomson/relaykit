import { X509Certificate } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import os from 'os'
import { NSITE_RELAY_ENV_KEYS } from '../../shared/nsite'
import { dockerSocketGetJson } from './dockerSocket'

// Dev only. The npanel gateway must reach this dev stack's own relay and blossom names (relay.test,
// blossom.test, …), which exist only in the Mac's hosts file and are signed by its mkcert root. Inside
// Docker such a name resolves to the container's own loopback and its certificate is untrusted, so the
// gateway's compose service is patched to map those names to the host gateway and to trust the dev root.
// Production is never patched: public names resolve and verify on their own.

/** The gateway's compose service: the only Deno process in the stack. */
const GATEWAY_SERVICE = 'nsite-gateway'
/** docker-compose.yml mounts the dev certs dir (next to the compose project dir) here for relaykit-dev. */
const DEV_CERTS_DIR = '/dev-certs'
/** The dev cert. Its subject alternative names are the names the dev stack answers for. */
const DEV_CERT_FILE = `${DEV_CERTS_DIR}/cert.pem`
/** The mkcert root that signed it; scripts/gen-dev-certs.sh copies it next to it. */
const DEV_ROOT_CA_FILE = 'rootCA.pem'
/** Where the gateway reads the dev root. Deno trusts the roots DENO_CERT points at. */
const GATEWAY_CA_PATH = '/relaykit/dev-root-ca.pem'
/** Docker's name for the host, as seen from a container. */
const HOST_GATEWAY = 'host-gateway'
/** Compose label carrying the directory a project was started from, as the Docker daemon sees it. */
const COMPOSE_WORKING_DIR_LABEL = 'com.docker.compose.project.working_dir'

/** The names the dev stack answers for, wildcards included. */
const readDevNames = (): string[] => {
  if (!existsSync(DEV_CERT_FILE)) throw new Error(`Dev certificate missing at ${DEV_CERT_FILE}: run scripts/gen-dev-certs.sh`)
  const names = new X509Certificate(readFileSync(DEV_CERT_FILE)).subjectAltName
  if (!names) throw new Error(`Dev certificate ${DEV_CERT_FILE} lists no subject alternative names`)
  return names
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith('DNS:'))
    .map((entry) => entry.slice(4).toLowerCase())
}

/** The exact name, or a single label under a `*.domain` name. */
const matchesDevName = (host: string, name: string): boolean => {
  if (!name.startsWith('*.')) return host === name
  const suffix = name.slice(1)
  return host.endsWith(suffix) && !host.slice(0, -suffix.length).includes('.')
}

/** Hosts of the service's relay and blossom URLs that the dev stack serves itself. */
const localRelayHosts = (envVars: Record<string, string>, devNames: string[]): string[] => {
  const hosts = new Set<string>()
  for (const key of NSITE_RELAY_ENV_KEYS) {
    for (const entry of (envVars[key] ?? '').split(',')) {
      const value = entry.trim()
      if (!URL.canParse(value)) continue
      const host = new URL(value).hostname.toLowerCase()
      if (devNames.some((name) => matchesDevName(host, name))) hosts.add(host)
    }
  }
  return [...hosts].sort()
}

/** The dev certs dir as the Docker daemon sees it: relaykit's own compose project dir + dev-certs. */
const getDevCertsHostDir = async (): Promise<string> => {
  const self = (await dockerSocketGetJson(`/containers/${os.hostname()}/json`)) as { Config?: { Labels?: Record<string, string> } }
  const workingDir = self.Config?.Labels?.[COMPOSE_WORKING_DIR_LABEL]
  if (!workingDir) throw new Error('relaykit dev has no compose project directory: it must run under docker compose')
  if (!existsSync(`${DEV_CERTS_DIR}/${DEV_ROOT_CA_FILE}`)) {
    throw new Error(`Dev root CA missing at ${DEV_CERTS_DIR}/${DEV_ROOT_CA_FILE}: run scripts/gen-dev-certs.sh`)
  }
  return `${workingDir}/dev-certs`
}

const indentOf = (line: string): number => line.length - line.trimStart().length

/** End (exclusive) of the indented block that follows lines[start]: the first later line indented no deeper. */
const blockEnd = (lines: string[], start: number): number => {
  const indent = indentOf(lines[start])
  let end = start + 1
  while (end < lines.length && (lines[end].trim() === '' || indentOf(lines[end]) > indent)) end++
  return end
}

/** Line index of `  <name>:` under `services:`, or -1 when the compose has no such service. */
const findServiceHeader = (lines: string[], service: string): number => {
  const services = lines.findIndex((line) => line.trim() === 'services:')
  if (services === -1) return -1
  const end = blockEnd(lines, services)
  const indent = indentOf(lines[services]) + 2
  const header = lines.findIndex(
    (line, i) => i > services && i < end && indentOf(line) === indent && line.trim() === `${service}:`,
  )
  if (header !== -1) return header
  // present, but not in the plain block form this patch is written for: say so instead of skipping it
  if (lines.slice(services + 1, end).some((line) => line.trimStart().startsWith(`${service}:`))) {
    throw new Error(`Cannot patch ${service} in the preset compose: its service header is not in plain block form`)
  }
  return -1
}

/** The block of `key` directly under the service header: [key line, end), or null when the key is absent. */
const serviceKeyBlock = (lines: string[], header: number, key: string): [number, number] | null => {
  const keyIndent = indentOf(lines[header]) + 2
  const end = blockEnd(lines, header)
  const keyLine = lines.findIndex(
    (line, i) => i > header && i < end && indentOf(line) === keyIndent && line.trimStart().startsWith(`${key}:`),
  )
  return keyLine === -1 ? null : [keyLine, blockEnd(lines, keyLine)]
}

/** Adds entries to the end of `key`'s block under the service header, creating the block when it is absent. */
const appendToServiceKey = (lines: string[], header: number, key: string, entries: string[]): string[] => {
  const keyIndent = indentOf(lines[header]) + 2
  const entryLines = entries.map((entry) => `${' '.repeat(keyIndent + 2)}${entry}`)
  const block = serviceKeyBlock(lines, header, key)
  if (!block) return [...lines.slice(0, header + 1), `${' '.repeat(keyIndent)}${key}:`, ...entryLines, ...lines.slice(header + 1)]
  const [keyLine, blockEndIdx] = block
  if (lines[keyLine].trim() !== `${key}:`) {
    throw new Error(`Cannot patch ${key} on ${GATEWAY_SERVICE}: it is not in plain block form`)
  }
  let insertAt = blockEndIdx
  while (insertAt > keyLine + 1 && lines[insertAt - 1].trim() === '') insertAt--
  return [...lines.slice(0, insertAt), ...entryLines, ...lines.slice(insertAt)]
}

/** Gives the npanel gateway what it needs to reach the dev stack's own names; any other compose comes back as is. */
export const applyDevGatewayNetwork = async (composeTemplate: string, envVars: Record<string, string>): Promise<string> => {
  if (process.env.NODE_ENV !== 'development') return composeTemplate
  const lines = composeTemplate.split('\n')
  const header = findServiceHeader(lines, GATEWAY_SERVICE)
  if (header === -1) return composeTemplate

  const environment = serviceKeyBlock(lines, header, 'environment')
  if (environment && lines.slice(environment[0], environment[1]).some((line) => line.trimStart().startsWith('DENO_CERT:'))) {
    throw new Error(`The preset compose already sets DENO_CERT on ${GATEWAY_SERVICE}; relaykit dev needs it for the dev root CA`)
  }
  const extraHostsBlock = serviceKeyBlock(lines, header, 'extra_hosts')
  const extraHosts = localRelayHosts(envVars, readDevNames())
    .map((host) => `${host}:${HOST_GATEWAY}`)
    .filter((entry) => !extraHostsBlock || !lines.slice(extraHostsBlock[0], extraHostsBlock[1]).some((line) => line.trim() === `- "${entry}"`))
  const rootCa = `${await getDevCertsHostDir()}/${DEV_ROOT_CA_FILE}`

  let patched = appendToServiceKey(lines, header, 'volumes', [`- ${JSON.stringify(`${rootCa}:${GATEWAY_CA_PATH}:ro`)}`])
  patched = appendToServiceKey(patched, header, 'environment', [`DENO_CERT: ${GATEWAY_CA_PATH}`])
  if (extraHosts.length > 0) patched = appendToServiceKey(patched, header, 'extra_hosts', extraHosts.map((entry) => `- "${entry}"`))
  return patched.join('\n')
}
