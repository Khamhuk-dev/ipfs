// IPFS Hub — real core module
// This file is bundled with esbuild into js/ipfs-core.js. It boots one real,
// embedded IPFS node (Helia) per browser tab and exposes a small helper API
// that every page's js/<page>.js script imports and uses directly.
//
// Nothing here is simulated: `helia` is a real libp2p + UnixFS node, blocks
// and the node's identity key are stored in IndexedDB so they survive a
// reload, and CIDs are computed with the same algorithm (and therefore the
// same result) as Kubo or any other IPFS implementation.

import { createHelia } from 'helia'
import { unixfs } from '@helia/unixfs'
import { mfs } from '@helia/mfs'
import { IDBBlockstore } from 'blockstore-idb'
import { IDBDatastore } from 'datastore-idb'
import { CID } from 'multiformats/cid'
import { multiaddr } from '@multiformats/multiaddr'

export { CID, multiaddr }

const BLOCKSTORE_NAME = 'ipfs-hub-blocks'
const DATASTORE_NAME = 'ipfs-hub-data'
const HOME_DIR = '/my_stuff'

/** @type {Promise<{helia: any, fs: any, mf: any}>|null} */
let nodePromise = null

/**
 * Create (once) and return the shared Helia node for this tab, plus a
 * @helia/unixfs instance and a @helia/mfs instance built on top of it.
 * Every page that needs the real node calls this; the second and later
 * calls just return the same instance.
 */
export function openNode () {
  if (nodePromise == null) {
    nodePromise = createNode().catch(err => {
      // allow a failed boot to be retried on the next call instead of
      // permanently caching a rejected promise
      nodePromise = null
      throw err
    })
  }
  return nodePromise
}

async function createNode () {
  const blockstore = new IDBBlockstore(BLOCKSTORE_NAME)
  await blockstore.open()
  const datastore = new IDBDatastore(DATASTORE_NAME)
  await datastore.open()

  const helia = await createHelia({ blockstore, datastore })
  await helia.start()

  const fs = unixfs(helia)
  const mf = mfs(helia)

  await ensureDir(mf, HOME_DIR)
  await pinMfsRoot({ helia, mf })

  return { helia, fs, mf }
}

/**
 * @helia/mfs does not pin anything itself — unlike Kubo, which protects
 * MFS from garbage collection automatically, here that is the app's job.
 * Without this, `helia.gc()` deletes the (unpinned) MFS tree's own blocks,
 * including the ones the MFS root pointer still references, which then
 * makes every future read of that path hang trying to fetch a block that
 * no longer exists anywhere. We re-pin the current root after every
 * mutation and drop the previous pin so the repo does not grow forever.
 */
export async function pinMfsRoot ({ helia, mf }) {
  const rootCid = (await mf.stat('/')).cid
  for await (const pin of helia.pins.ls()) {
    if (pin.cid.toString() !== rootCid.toString()) {
      try { for await (const _ of helia.pins.rm(pin.cid)) { /* draining the generator runs the unpin */ } } catch { /* already gone */ }
    }
  }
  if (!(await helia.pins.isPinned(rootCid))) {
    try { for await (const _ of helia.pins.add(rootCid)) { /* draining the generator runs the pin */ } } catch (err) { if (err?.name !== 'AlreadyPinnedError') throw err }
  }
}

/** mkdir -p for a single path segment, ignoring "already exists". */
async function ensureDir (mf, path) {
  try {
    await mf.mkdir(path)
  } catch (err) {
    if (err?.name !== 'AlreadyExistsError') throw err
  }
}

/** mkdir -p for every directory on the way to `path` (exclusive of `path`). */
async function ensureParents (mf, path) {
  const parts = path.split('/').filter(Boolean)
  parts.pop()
  let cur = ''
  for (const part of parts) {
    cur += '/' + part
    await ensureDir(mf, cur)
  }
}

/**
 * Add bytes to the local node's blockstore AND mirror the result into the
 * node's mutable file system at /my_stuff/<name>, the way the rest of the
 * hub expects to find "your files". Returns the real CID.
 */
export async function addToMyStuff ({ helia, fs, mf }, name, bytes, opts = {}) {
  const cid = await fs.addBytes(bytes, opts)
  const clean = String(name).replace(/^\/+/, '')
  const path = HOME_DIR + '/' + clean
  await ensureParents(mf, path)
  await mf.cp(cid, path, { force: true })
  await pinMfsRoot({ helia, mf })
  return { cid, path }
}

/** Recursively walk the MFS tree from `path`, resolving each entry's type. */
export async function listMfsTree ({ fs, mf }, path = '/') {
  const node = {
    name: path === '/' ? '' : path.split('/').filter(Boolean).pop(),
    path,
    type: 'directory',
    children: []
  }
  for await (const entry of mf.ls(path)) {
    const childPath = (path === '/' ? '' : path) + '/' + entry.name
    let type = 'file'
    try {
      const stat = await fs.stat(entry.cid)
      type = stat.type
    } catch {
      type = 'unknown'
    }
    if (type === 'directory') {
      node.children.push(await listMfsTree({ fs, mf }, childPath))
    } else {
      node.children.push({
        name: entry.name,
        path: childPath,
        type,
        size: Number(entry.size),
        cid: entry.cid
      })
    }
  }
  node.children.sort((a, b) => {
    if ((a.type === 'directory') !== (b.type === 'directory')) {
      return a.type === 'directory' ? -1 : 1
    }
    return a.name.localeCompare(b.name)
  })
  return node
}

/**
 * Resolve a CID (string or CID) against the real IPFS network: local
 * blocks first, then connected peers over Bitswap, then public trustless
 * HTTP gateways as a fallback — every byte is still hash-verified locally
 * no matter where it came from. Returns either a directory listing or the
 * fetched bytes.
 */
export async function fetchCid ({ fs }, cidOrString, { signal } = {}) {
  const cid = typeof cidOrString === 'string' ? CID.parse(cidOrString.trim()) : cidOrString
  const stat = await fs.stat(cid, { signal })

  if (stat.type === 'directory') {
    const entries = []
    for await (const entry of fs.ls(cid, { signal })) {
      let type = 'file'
      try {
        type = (await fs.stat(entry.cid, { signal })).type
      } catch {
        type = 'unknown'
      }
      entries.push({ name: entry.name, size: Number(entry.size), cid: entry.cid, type })
    }
    return { cid, type: 'directory', entries }
  }

  const chunks = []
  let size = 0
  for await (const chunk of fs.cat(cid, { signal })) {
    chunks.push(chunk)
    size += chunk.length
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return { cid, type: stat.type, bytes }
}

/** Sum of the size of every block in the local repo, and how many there are. */
export async function repoStats ({ helia }) {
  let blocks = 0
  let bytes = 0
  for await (const pair of helia.blockstore.getAll()) {
    blocks++
    for await (const chunk of pair.bytes) bytes += chunk.length
  }
  let pins = 0
  for await (const _pin of helia.pins.ls()) pins++
  return { blocks, bytes, pins }
}

export function formatBytes (n) {
  if (!Number.isFinite(n)) return '0 B'
  if (n < 1024) return n + ' B'
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'
  return (n / 1073741824).toFixed(2) + ' GB'
}

export function short (str, head = 10, tail = 6) {
  str = String(str)
  return str.length > head + tail + 1 ? str.slice(0, head) + '…' + str.slice(-tail) : str
}

/**
 * A dependency-free, instant preview of the CID that `fs.addBytes` would
 * return for content that fits in a single block (raw leaf, CIDv1,
 * sha2-256) — exactly what short text on the Overview page produces. This
 * does not touch the node or the network, so it works before the real node
 * has finished booting.
 */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567'
function base32(bytes) {
  let bits = 0, value = 0, out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export async function quickHash (bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  // CIDv1 (0x01) + raw codec (0x55) + sha2-256 multihash (0x12, len 0x20) + digest
  const header = new Uint8Array([1, 0x55, 0x12, 0x20])
  const full = new Uint8Array(header.length + digest.length)
  full.set(header)
  full.set(digest, header.length)
  return 'b' + base32(full) // multibase prefix 'b' = base32
}

export const HOME = HOME_DIR
