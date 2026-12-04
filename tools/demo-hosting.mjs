// Cloudflare Pages deploys the static game only. Pairing belongs to the separate match host.
import { rm, writeFile } from 'node:fs/promises'

const output = new URL('../apps/web/dist/', import.meta.url)
await rm(new URL('handset/', output), { recursive: true, force: true })
await writeFile(new URL('_headers', output), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Content-Security-Policy: base-uri 'self'; object-src 'none'; form-action 'none'; connect-src 'self' blob: data:
`)
// A real 404 also prevents Pages from serving the game shell on private-service paths.
await writeFile(new URL('404.html', output), '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found · Rookie Pool</title><h1>Page not found</h1><p><a href="/">Play Rookie Pool</a></p></html>\n')
