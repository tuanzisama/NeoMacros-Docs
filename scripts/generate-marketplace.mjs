#!/usr/bin/env node
// Generates public/marketplace/ — the static NeoMacros Marketplace v1 source
// hosted at https://neomacros.tuanzi.ink/marketplace/index.json.
//
// Reads curated scripts from marketplace/registry.json and marketplace/scripts/<id>/,
// packs each folder into a deterministic POSIX ustar .tar.gz archive (zero npm deps),
// copies preview text files + README, computes SHA-256 digests, and writes
// public/marketplace/index.json. Output lives under public/marketplace/ (gitignored,
// deploy-time artifact matching public/update/updates.json).
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const MARKETPLACE_SRC = resolve(process.env.MARKETPLACE_SRC ?? 'marketplace')
const MARKETPLACE_OUT = resolve(process.env.MARKETPLACE_OUT ?? 'public/marketplace')

const TEXT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.yml', '.yaml', '.json', '.md', '.txt', '.properties', '.lang',
])
const PACKAGE_ID_RE = /^[a-z0-9_]{1,64}\.[a-z0-9_]{1,64}$/

function main() {
  const registryPath = join(MARKETPLACE_SRC, 'registry.json')
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'))

  rmSync(MARKETPLACE_OUT, { recursive: true, force: true })
  mkdirSync(join(MARKETPLACE_OUT, 'packages'), { recursive: true })
  mkdirSync(join(MARKETPLACE_OUT, 'src'), { recursive: true })

  const scripts = []
  for (const meta of registry.scripts ?? []) {
    if (!PACKAGE_ID_RE.test(meta.id ?? '')) {
      throw new Error(`Invalid script package_id in registry.json: ${meta.id}`)
    }
    const scriptDir = join(MARKETPLACE_SRC, 'scripts', meta.id)
    if (!existsSync(scriptDir)) {
      throw new Error(`Missing script directory: ${scriptDir}`)
    }

    const files = collectFiles(scriptDir)
    const manifestFile = files.find((f) => f.rel === 'neomacro.yml' || f.rel === 'neomacro.json')
    if (!manifestFile) {
      throw new Error(`Missing neomacro.yml/json in ${scriptDir}`)
    }
    const manifestFields = parseTopFields(manifestFile.buf.toString('utf8'))
    if (manifestFields.package_id !== meta.id) {
      throw new Error(
        `Manifest package_id '${manifestFields.package_id}' does not match registry id '${meta.id}'`,
      )
    }
    const version = manifestFields.version
    if (!version) {
      throw new Error(`Manifest missing version in ${scriptDir}`)
    }

    // Wrap files inside <package_id>/ so standalone extraction produces the canonical folder name.
    const tarEntries = files.map((f) => ({
      name: `${meta.id}/${f.rel}`,
      buf: f.buf,
    }))
    const tarGz = buildDeterministicTarGz(tarEntries)
    const archiveRel = `packages/${meta.id}-${version}.tar.gz`
    writeFileSync(join(MARKETPLACE_OUT, archiveRel), tarGz)
    const sha256 = createHash('sha256').update(tarGz).digest('hex')

    const previewFiles = []
    let readmeUrl = ''
    for (const f of files) {
      const ext = extname(f.rel).toLowerCase()
      if (!TEXT_EXTS.has(ext)) continue
      const destRel = `src/${meta.id}/${version}/${f.rel}`
      const destAbs = join(MARKETPLACE_OUT, destRel)
      mkdirSync(dirname(destAbs), { recursive: true })
      copyFileSync(f.abs, destAbs)
      previewFiles.push({ path: f.rel, url: destRel })
      if (f.rel.toLowerCase() === 'readme.md') {
        readmeUrl = destRel
      }
    }

    scripts.push({
      id: meta.id,
      title: meta.title || manifestFields.name || meta.id,
      summary: meta.summary || manifestFields.description || '',
      author: manifestFields.author || meta.id.split('.')[0],
      category: meta.category,
      tags: meta.tags ?? [],
      license: manifestFields.license || '',
      homepage: manifestFields.homepage || '',
      supportURL: manifestFields.supportURL || '',
      icon: meta.icon || '',
      readmeUrl,
      downloads: meta.downloads ?? 0,
      rating: meta.rating ?? null,
      updatedAt: meta.releasedAt || new Date().toISOString(),
      latestVersion: version,
      versions: [
        {
          version,
          releasedAt: meta.releasedAt || new Date().toISOString(),
          changelog: meta.changelog || '',
          minModVersion: meta.minModVersion || '0.1.0',
          mcVersions: meta.mcVersions ?? [],
          permissions: manifestFields.permissions ?? [],
          downloadUrl: archiveRel,
          sha256,
          size: tarGz.length,
          previewFiles,
        },
      ],
    })
  }

  const index = {
    schema: 1,
    id: registry.id || 'neomacros-official',
    name: registry.name || 'NeoMacros Official',
    description: registry.description || '',
    homepage: registry.homepage || '',
    icon: registry.icon || '',
    updated: new Date().toISOString(),
    capabilities: {
      searchEndpoint: null,
      scriptEndpoint: null,
    },
    scripts,
  }

  const indexPath = join(MARKETPLACE_OUT, 'index.json')
  writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8')
  console.log(`marketplace index.json -> ${indexPath} (${scripts.length} scripts)`)
}

function collectFiles(rootDir, prefix = '') {
  const out = []
  const entries = readdirSync(rootDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )
  for (const ent of entries) {
    const abs = join(rootDir, ent.name)
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name
    if (ent.isDirectory()) {
      out.push(...collectFiles(abs, rel))
    } else if (ent.isFile()) {
      out.push({ abs, rel, buf: readFileSync(abs) })
    }
  }
  return out
}

function parseTopFields(yamlText) {
  const unquote = (s) => {
    const t = s.trim().replace(/\s+#.*$/, '').trim()
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1)
    }
    return t
  }
  const fields = { permissions: [] }
  const lines = yamlText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = /^(package_id|name|version|author|description|license|homepage|supportURL)\s*:\s*(.*)$/.exec(line)
    if (m) {
      fields[m[1]] = unquote(m[2])
      continue
    }
    const pm = /^permissions\s*:\s*(.*)$/.exec(line)
    if (pm) {
      const rest = pm[1].trim()
      if (rest.startsWith('[')) {
        fields.permissions = rest
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((x) => unquote(x).toLowerCase())
          .filter(Boolean)
      } else {
        for (let j = i + 1; j < lines.length; j++) {
          const item = /^\s+-\s*(.+)$/.exec(lines[j])
          if (!item) break
          fields.permissions.push(unquote(item[1]).toLowerCase())
        }
      }
    }
  }
  return fields
}

/** Builds a deterministic POSIX ustar (with PAX x header for long/non-ASCII paths) tar.gz. */
function buildDeterministicTarGz(entries) {
  const chunks = []
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const needsPax = nameBuf.length > 100 || /[^\x00-\x7f]/.test(entry.name)
    if (needsPax) {
      const paxPayload = encodePaxRecord('path', entry.name)
      chunks.push(makeTarHeader('PaxHeaders/entry', paxPayload.length, 'x'))
      chunks.push(padBlock(paxPayload))
    }
    const headerName = needsPax ? 'entry' : entry.name
    chunks.push(makeTarHeader(headerName, entry.buf.length, '0'))
    chunks.push(padBlock(entry.buf))
  }
  chunks.push(Buffer.alloc(1024)) // EOF two 512-byte zero blocks
  return gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 })
}

function makeTarHeader(name, size, typeFlag) {
  const header = Buffer.alloc(512)
  header.write(name.slice(0, 100), 0, 'ascii')
  header.write('0000644\0', 100, 'ascii')
  header.write('0000000\0', 108, 'ascii')
  header.write('0000000\0', 116, 'ascii')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii')
  header.write('00000000000\0', 136, 'ascii')
  header.fill(0x20, 148, 156)
  header.write(typeFlag, 156, 'ascii')
  header.write('ustar\0', 257, 'ascii')
  header.write('00', 263, 'ascii')
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii')
  return header
}

function padBlock(buf) {
  const rem = buf.length % 512
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(512 - rem)])
}

function encodePaxRecord(key, value) {
  const body = ` ${key}=${value}\n`
  const bodyLen = Buffer.byteLength(body, 'utf8')
  let total = bodyLen + String(bodyLen).length
  while (total !== bodyLen + String(total).length) {
    total = bodyLen + String(total).length
  }
  return Buffer.from(`${total}${body}`, 'utf8')
}

main()
