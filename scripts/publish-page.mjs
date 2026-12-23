#!/usr/bin/env node
/**
 * Open the publish page on this machine: serves docs/publish on localhost and opens it in the default browser.
 * The release files are read from the repo's `releases` branch on GitHub, so after CI there is nothing else to
 * fetch or run.
 *
 *   yarn publish-page        (from app/)
 */
import { createServer } from 'node:http'
import { open } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pageDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'docs', 'publish')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' }

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname
  const file = join(pageDir, path === '/' ? 'index.html' : path)
  if (!file.startsWith(pageDir)) { response.writeHead(403).end() ; return }
  try {
    const body = await readFile(file)
    response.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream' }).end(body)
  } catch {
    response.writeHead(404).end('not found')
  }
})

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}/`
  console.log(`publish page: ${url}  (ctrl-c to stop)`)
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  open(opener, [url])
})
