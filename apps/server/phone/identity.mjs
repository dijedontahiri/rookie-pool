import { X509Certificate, randomBytes } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rename,
  rm,
} from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isIPv4 } from 'node:net'
const run = promisify(execFile)

// A per-address authority signs just one leaf. Its signing key is never retained or served.
export async function cameraIdentity(
  address,
  directory = process.env.ROOKIE_PHONE_IDENTITY_DIR,
) {
  if (!isIPv4(address)) throw Error('Expected a local IPv4 address')
  directory ??= path.join(
    homedir(),
    platform() === 'darwin' ? 'Library/Application Support' : '.local/share',
    'ROOKIE',
    'Phone camera',
  )
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, address + '.json')
  function readIdentity(data) {
    const leaf = new X509Certificate(data.cert),
      root = new X509Certificate(data.root)
    if (
      !leaf.checkIP(address) ||
      Date.parse(leaf.validTo) - Date.now() < 86400_000 ||
      !leaf.verify(root.publicKey)
    )
      throw Error('Renew camera identity')
    return { ...data, der: root.raw, fingerprint: root.fingerprint256 }
  }
  try {
    return readIdentity(JSON.parse(await readFile(file, 'utf8')))
  } catch {}
  const work = await mkdtemp(path.join(directory, '.issue-'))
  try {
    const label =
      'ROOKIE Camera ' + randomBytes(3).toString('hex').toUpperCase()
    const cfg = `[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=${label}\n[issuer]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nnameConstraints=critical,permitted;IP:${address}/255.255.255.255,excluded;DNS:.\n[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:${address}\nauthorityKeyIdentifier=keyid\n`
    await writeFile(path.join(work, 'cert.cnf'), cfg, { mode: 0o600 })
    const openssl = (...args) =>
      run('openssl', args, { cwd: work, timeout: 20_000, maxBuffer: 65536 })
    await openssl(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-sha256',
      '-days',
      '365',
      '-config',
      'cert.cnf',
      '-extensions',
      'issuer',
      '-keyout',
      'issuer.key',
      '-out',
      'issuer.pem',
    )
    await openssl(
      'req',
      '-new',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=ROOKIE local cue',
      '-keyout',
      'server.key',
      '-out',
      'server.csr',
    )
    await openssl(
      'x509',
      '-req',
      '-in',
      'server.csr',
      '-CA',
      'issuer.pem',
      '-CAkey',
      'issuer.key',
      '-set_serial',
      '0x' + randomBytes(16).toString('hex'),
      '-sha256',
      '-days',
      '180',
      '-extfile',
      'cert.cnf',
      '-extensions',
      'server',
      '-out',
      'server.pem',
    )
    const [key, cert, root] = await Promise.all(
      ['server.key', 'server.pem', 'issuer.pem'].map((n) =>
        readFile(path.join(work, n), 'utf8'),
      ),
    )
    const record = { key, cert, root, label }
    const result = readIdentity(record)
    // Concurrent native and browser hosts must present the same trusted identity.
    const tmp = path.join(work, 'identity.json')
    await writeFile(tmp, JSON.stringify(record), { mode: 0o600 })
    const { link } = await import('node:fs/promises')
    try {
      await link(tmp, file)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try {
        return readIdentity(JSON.parse(await readFile(file, 'utf8')))
      } catch {
        await rename(tmp, file)
      }
    }
    return result
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
