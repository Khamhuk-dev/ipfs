// IPFS Hub — now backed by a real embedded IPFS node (Helia) instead of a
// simulation. The heavy node/network code lives in js/ipfs-core.js and is
// only fetched on the pages that actually need it (node, files, add, mfs) —
// Overview and Examples stay light.
//
// Pattern used on every page that needs the node: DOM event handlers are
// attached immediately (synchronously), and each one `await`s a shared
// `ready` promise before doing real work. That way nothing is lost if the
// person clicks, drops a file or submits a form in the brief moment before
// the embedded node has finished booting.
const $ = (s, r = document) => r.querySelector(s)
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const enc = new TextEncoder()

let tt
function toast (m, err) {
  const t = $('#toast')
  t.textContent = m
  t.className = 'on' + (err ? ' err' : '')
  clearTimeout(tt)
  tt = setTimeout(() => { t.className = '' }, 3200)
}
async function copy (text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard') } catch { toast('Copy failed. Select the text and copy it manually.', 1) }
}
function downloadBytes (name, bytes) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes]))
  a.download = name || 'download'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
/** Loads js/ipfs-core.js and boots the real node once; every page that
 * needs it calls this and gets back the same shared promise. */
function bootNode () {
  return (async () => {
    const core = await import('./ipfs-core.js')
    const node = await core.openNode()
    return { core, node }
  })()
}

/* the same CIDv1 raw/sha2-256 computation a real node uses for content
   that fits in one block — see js/ipfs-core.js's quickHash for the long
   version with comments. Kept standalone here so Overview never has to
   fetch the ~1MB embedded-node bundle just to hash what you're typing. */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567'
function b32 (u) { let b = 0, v = 0, o = ''; for (const x of u) { v = (v << 8) | x; b += 8; while (b >= 5) { o += B32[(v >>> (b - 5)) & 31]; b -= 5 } v &= (1 << b) - 1 } if (b) o += B32[(v << (5 - b)) & 31]; return o }
async function mkCid (bytes) { const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); const h = new Uint8Array(36); h.set([1, 0x55, 0x12, 0x20]); h.set(d, 4); return 'b' + b32(h) }

/* shell: header, nav, hero, pager, footer — same structure as before */
const PAGES = [
  ['index', 'Overview', 'Content addressing', 'Type anything and watch it become an address.'],
  ['node', 'Node', 'Your node', 'Every IPFS node has an identity and a set of peers it talks to. Here is yours — a real one, running in this tab.'],
  ['files', 'Files', 'Add and fetch files', 'Drop a file to give it a content address, then fetch it back by that address — from this browser, or from anywhere on the real IPFS network.'],
  ['add', 'Add data', 'Add data from code', 'See the call that stores text in IPFS, and the result it returns.'],
  ['mfs', 'MFS', 'The mutable file system', 'Content addresses never change, so MFS gives you folders and names on top of them.'],
  ['examples', 'Examples', 'Build it yourself', '19 runnable Helia examples, from Vite and Next.js to NestJS and Electron.']
]
const cur = document.body.dataset.page
const i = PAGES.findIndex(p => p[0] === cur)
const P = PAGES[i]
const nav = PAGES.map((p, k) => `<a href="${p[0]}.html"${k === i ? ' aria-current="page"' : ''}><b>${k + 1}</b>${p[1]}</a>`).join('')
let top = `<header class="top"><a class="brand" href="index.html" aria-label="IPFS Hub home"><img src="assets/ipfs-logo.svg" alt="IPFS"></a><nav aria-label="Pages">${nav}</nav></header>`
if (i) top += `<section class="hero"><div class="wrap"><p class="step">Step ${i} of ${PAGES.length - 1}</p><h1>${P[2]}</h1><p class="lede">${P[3]}</p></div></section>`
document.body.insertAdjacentHTML('afterbegin', top)
const pv = PAGES[i - 1]
const nx = PAGES[i + 1]
document.body.insertAdjacentHTML('beforeend',
  `<div class="wrap"><nav class="pager" aria-label="Previous and next">${pv ? `<a href="${pv[0]}.html"><small>Previous</small><b>${pv[1]}</b></a>` : ''}${nx ? `<a class="nx" href="${nx[0]}.html"><small>Next</small><b>${nx[1]}</b></a>` : ''}</nav></div>` +
  `<footer class="f">Built on <a href="https://github.com/ipfs/helia" target="_blank" rel="noopener">Helia</a>, the real IPFS implementation for JavaScript. Your node, your files and your identity live only in this browser's storage.</footer>` +
  '<div id="toast" role="status" aria-live="polite"></div>')

/* per-page logic */
const run = {

  index () {
    const t = $('#txt'); const o = $('#hcid')
    const go = async () => { o.textContent = await mkCid(enc.encode(t.value)) }
    t.oninput = go
    go()
    $('#hcopy').onclick = () => copy(o.textContent)
  },

  node () {
    const setStatus = (cls, msg) => { $('#statusDot').className = 'dot' + (cls ? ' ' + cls : ''); $('#statusText').textContent = msg }
    setStatus('warn', 'Starting your local node…')
    $('#addrs').innerHTML = '<div class="addr">Starting…</div>'
    $('#gcResult').textContent = ''

    const ready = bootNode()
    ready.catch(err => setStatus('err', 'Could not start the local node: ' + err.message))

    let currentConns = []

    // attach handlers immediately; each awaits `ready` before doing real work
    $('#pf').onsubmit = async e => {
      e.preventDefault()
      const v = $('#ma').value.trim()
      let core
      try { ({ core } = await ready) } catch { return } // error already shown by setStatus above
      let ma
      try { ma = core.multiaddr(v) } catch (err) { toast('That is not a valid multiaddr: ' + err.message, 1); return }
      toast('Dialing…')
      try {
        const { node } = await ready
        await node.helia.libp2p.dial(ma, { signal: AbortSignal.timeout(15000) })
        $('#ma').value = ''
        toast('Connected')
      } catch (err) { toast('Could not connect: ' + (err?.message || err), 1) }
    }

    $('#pl').onclick = async e => {
      const b = e.target.closest('button'); if (!b) return
      const conn = currentConns[+b.dataset.i]; if (!conn) return
      try {
        const { node } = await ready
        await node.helia.libp2p.hangUp(conn.remotePeer)
        toast('Disconnected')
      } catch (err) { toast('Could not disconnect: ' + err.message, 1) }
    }

    $('#gcBtn').onclick = async () => {
      $('#gcBtn').disabled = true
      $('#gcResult').textContent = 'Running…'
      try {
        const { core, node } = await ready
        const before = await core.repoStats(node)
        await node.helia.gc({ signal: AbortSignal.timeout(20000) })
        const after = await core.repoStats(node)
        $('#gcResult').textContent = `Removed ${before.blocks - after.blocks} unpinned block(s), freed ${core.formatBytes(before.bytes - after.bytes)}.`
        $('#sf').textContent = after.blocks
        $('#sb').textContent = core.formatBytes(after.bytes)
      } catch (err) { $('#gcResult').textContent = 'Failed: ' + err.message }
      $('#gcBtn').disabled = false
    }

    // now wait for the node and wire up the live-updating views
    ready.then(({ core, node }) => {
      const { helia } = node
      $('#nid').textContent = helia.libp2p.peerId.toString()
      $('#idcopy').onclick = () => copy(helia.libp2p.peerId.toString())

      const renderAddrs = () => {
        const addrs = helia.libp2p.getMultiaddrs().map(m => m.toString())
        $('#addrs').innerHTML = addrs.length
          ? addrs.map(a => `<div class="addr">${esc(a)}</div>`).join('')
          : '<div class="addr">No address yet. Most browser nodes cannot be dialed directly — they reach the network through relays and outbound connections instead, which is normal.</div>'
      }
      const renderPeers = () => {
        currentConns = helia.libp2p.getConnections()
        $('#pl').innerHTML = currentConns.length
          ? currentConns.map((c, k) => `<tr><td class="cid">${esc(core.short(c.remotePeer.toString()))}</td><td class="cid">${esc(c.remoteAddr.toString())} <span class="chip" aria-pressed="false">${c.direction}${c.direct ? '' : ' · relayed'}</span></td><td style="width:1%"><button class="ic" data-i="${k}" aria-label="Disconnect peer">Disconnect</button></td></tr>`).join('')
          : '<tr class="empty"><td colspan="3">No peers connected yet. Your node is dialing the public network in the background — paste a multiaddr above to connect to one directly, or just wait a moment.</td></tr>'
      }
      const renderStats = async () => {
        $('#sp').textContent = helia.libp2p.getPeers().length
        try {
          const stats = await core.repoStats(node)
          $('#sf').textContent = stats.blocks
          $('#sb').textContent = core.formatBytes(stats.bytes)
        } catch { /* repo still booting */ }
      }
      const peerWord = () => { const n = helia.libp2p.getPeers().length; return n === 0 ? 'Online — looking for peers…' : `Online — ${n} peer${n === 1 ? '' : 's'} connected` }

      renderAddrs()
      renderPeers()
      renderStats()
      setStatus('', peerWord())

      helia.libp2p.addEventListener('peer:connect', () => { renderPeers(); renderStats(); setStatus('', peerWord()) })
      helia.libp2p.addEventListener('peer:disconnect', () => { renderPeers(); renderStats(); setStatus('', peerWord()) })
      helia.libp2p.addEventListener('self:peer:update', renderAddrs)
    })
  },

  files () {
    $('#fl').innerHTML = '<tr class="empty"><td colspan="4">Starting your local node…</td></tr>'
    $('#fetchResult').innerHTML = ''
    const ready = bootNode()
    ready.catch(err => { $('#fl').innerHTML = `<tr class="empty"><td colspan="4">Could not start the local node: ${esc(err.message)}</td></tr>` })

    function flatten (treeNode, out = []) {
      for (const child of treeNode.children) {
        if (child.type === 'directory') flatten(child, out)
        else out.push(child)
      }
      return out
    }

    let files = []
    async function refresh (core, node) {
      const tree = await core.listMfsTree(node, core.HOME)
      files = flatten(tree).sort((a, b) => a.path.localeCompare(b.path))
      $('#fl').innerHTML = files.length
        ? files.map((f, k) => `<tr id="r${k}"><td>${esc(f.path.slice(core.HOME.length + 1))}</td><td class="cid">${esc(f.cid.toString())}</td><td style="white-space:nowrap">${core.formatBytes(f.size)}</td><td style="white-space:nowrap"><button class="ic" data-a="dl" data-i="${k}">Download</button><button class="ic" data-a="cp" data-i="${k}">Copy CID</button><button class="ic" data-a="pv" data-i="${k}">Provide</button><button class="ic" data-a="rm" data-i="${k}">Delete</button></td></tr>`).join('')
        : '<tr class="empty"><td colspan="4">No files yet. Drop one above to create its CID.</td></tr>'
    }

    const bar = $('#bar')
    async function handleUpload (list) {
      let core, node
      try { ({ core, node } = await ready) } catch (err) { toast('Could not start the local node: ' + err.message, 1); return }
      for (const file of list) {
        try {
          bar.style.transform = 'translateX(-100%)'
          const bytes = new Uint8Array(await file.arrayBuffer())
          const { cid } = await core.addToMyStuff(node, file.name, bytes)
          bar.style.transform = 'translateX(0)'
          toast('Added ' + file.name + ' (' + core.short(cid.toString()) + ')')
        } catch (err) { toast('Could not add ' + file.name + ': ' + err.message, 1) }
      }
      setTimeout(() => { bar.style.transform = 'translateX(-100%)' }, 900)
      await refresh(core, node)
    }

    const dz = $('#drag'); const pk = $('#pick')
    dz.onclick = () => pk.click()
    dz.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pk.click() } }
    pk.onchange = e => { const list = [...e.target.files]; e.target.value = ''; handleUpload(list) }
    dz.ondragover = e => { e.preventDefault(); dz.classList.add('over') }
    dz.ondragleave = () => dz.classList.remove('over')
    dz.ondrop = e => { e.preventDefault(); dz.classList.remove('over'); handleUpload([...e.dataTransfer.files]) }
    addEventListener('dragover', e => e.preventDefault())
    addEventListener('drop', e => e.preventDefault())

    $('#fl').onclick = async e => {
      const b = e.target.closest('button'); if (!b) return
      const f = files[+b.dataset.i]; if (!f) return
      const { core, node } = await ready
      const label = f.path.slice(core.HOME.length + 1)
      if (b.dataset.a === 'cp') return copy(f.cid.toString())
      if (b.dataset.a === 'rm') {
        try { await node.mf.rm(f.path); await core.pinMfsRoot(node); toast('Deleted ' + label); await refresh(core, node) } catch (err) { toast('Could not delete: ' + err.message, 1) }
        return
      }
      if (b.dataset.a === 'pv') {
        toast('Announcing ' + label + ' to the network…')
        try {
          await node.helia.routing.provide(f.cid, { signal: AbortSignal.timeout(20000) })
          toast('Announced ' + label + ' to the network')
        } catch (err) { toast('Could not announce it (this needs peers or DHT access): ' + err.message, 1) }
        return
      }
      if (b.dataset.a === 'dl') {
        try {
          const result = await core.fetchCid(node, f.cid.toString(), { signal: AbortSignal.timeout(20000) })
          downloadBytes(label.split('/').pop(), result.bytes)
        } catch (err) { toast('Could not read file: ' + err.message, 1) }
      }
    }

    async function runFetch (v) {
      $('#fetchResult').innerHTML = `<p class="sub">Fetching ${esc(v)}… if it is not already in this browser, this may take a few seconds while it comes from a peer or a gateway.</p>`
      const { core, node } = await ready
      let cid
      try { cid = core.CID.parse(v.trim()) } catch (err) { $('#fetchResult').innerHTML = `<p class="sub">That is not a valid CID: ${esc(err.message)}</p>`; return }
      try {
        const result = await core.fetchCid(node, cid, { signal: AbortSignal.timeout(25000) })
        if (result.type === 'directory') {
          $('#fetchResult').innerHTML = `<p class="sub">${esc(v)} is a directory with ${result.entries.length} entrie(s).</p>` +
            '<table><thead><tr><th>Name</th><th>Type</th><th>Size</th><th></th></tr></thead><tbody>' +
            result.entries.map(en => `<tr><td>${esc(en.name)}</td><td>${esc(en.type)}</td><td>${core.formatBytes(en.size)}</td><td><button class="ic" data-cid="${esc(en.cid.toString())}">Open</button></td></tr>`).join('') +
            '</tbody></table>'
          $('#fetchResult').querySelectorAll('button[data-cid]').forEach(btn => { btn.onclick = () => { $('#ci').value = btn.dataset.cid; runFetch(btn.dataset.cid) } })
        } else {
          $('#fetchResult').innerHTML = `<p class="sub">Fetched ${core.formatBytes(result.bytes.length)} (type: ${esc(result.type)}).</p>` +
            '<p><button class="btn line" id="dlFetch">Download</button> <button class="ic" id="cpFetch">Copy CID</button></p>'
          $('#dlFetch').onclick = () => downloadBytes(core.short(v, 10, 6), result.bytes)
          $('#cpFetch').onclick = () => copy(result.cid.toString())
        }
      } catch (err) {
        $('#fetchResult').innerHTML = `<p class="sub">Could not fetch ${esc(v)}: ${esc(err?.message || String(err))}. It may not exist, or no peer or gateway had it available just now.</p>`
      }
    }
    $('#ff').onsubmit = e => {
      e.preventDefault()
      const v = $('#ci').value.trim()
      if (!v) return toast('Enter a CID first.', 1)
      runFetch(v)
    }

    ready.then(({ core, node }) => refresh(core, node))
  },

  add () {
    const T = $('#term')
    const line = (t, c) => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; T.append(d); T.scrollTop = 1e9 }
    line('Starting your local node…', 'c')
    const ready = bootNode()
    ready.then(({ node }) => line('node ready — peer id ' + node.helia.libp2p.peerId.toString(), 'g'))
      .catch(err => line('Could not start the node: ' + err.message))

    $('#af').onsubmit = async e => {
      e.preventDefault()
      const name = $('#an').value.trim().replace(/[/\s]+/g, '_')
      const content = $('#ac').value
      const bytes = enc.encode(content)
      let core, node
      try { ({ core, node } = await ready) } catch (err) { toast('Could not add: ' + err.message, 1); return }
      line('> const bytes = new TextEncoder().encode(content)', 'c')
      line('> const cid = await fs.addBytes(bytes)', 'c')
      try {
        const { cid, path } = await core.addToMyStuff(node, name, bytes)
        line('> await mf.cp(cid, "' + path + '")', 'c')
        line('{ cid: "' + cid.toString() + '", size: ' + bytes.length + ', path: "' + path + '" }', 'g')
        toast('Added ' + name)
        e.target.reset()
        $('#an').focus()
      } catch (err) {
        line('Error: ' + err.message)
        toast('Could not add: ' + err.message, 1)
      }
    }
  },

  mfs () {
    const T = $('#tree')
    T.textContent = 'Starting your local node…'
    const ready = bootNode()
    ready.catch(err => { T.textContent = 'Could not start the node: ' + err.message })

    async function mkdirP (mf, path) {
      const parts = path.split('/').filter(Boolean)
      let acc = ''
      for (const part of parts) {
        acc += '/' + part
        try { await mf.mkdir(acc) } catch (err) { if (err?.name !== 'AlreadyExistsError') throw err }
      }
    }

    async function draw (core, node) {
      const tree = await core.listMfsTree(node, '/')
      const root = await node.mf.stat('/')
      $('#root').textContent = root.cid.toString()
      const out = ['/']
      ;(function walk (n, pre) {
        const kids = n.children
        kids.forEach((c, j) => {
          const last = j === kids.length - 1
          const label = c.type === 'directory'
            ? `<span class="d">${esc(c.name)}/</span>`
            : `${esc(c.name)} <span style="color:var(--muted)">(${esc(core.short(c.cid.toString()))})</span>`
          out.push(pre + (last ? '└── ' : '├── ') + label)
          if (c.type === 'directory') walk(c, pre + (last ? '    ' : '│   '))
        })
      })(tree, '')
      T.innerHTML = out.join('\n')
    }

    $('#mk').onclick = async () => {
      const p = $('#mp').value.trim()
      if (!p.startsWith('/')) return toast('Path must start with /', 1)
      const { core, node } = await ready
      try { await mkdirP(node.mf, p); await core.pinMfsRoot(node); toast('Created ' + p); await draw(core, node) } catch (err) { toast('Could not create ' + p + ': ' + err.message, 1) }
    }
    $('#rm').onclick = async () => {
      const p = $('#mp').value.trim()
      if (!p || p === '/') return toast('Enter the path to remove. The root cannot be removed.', 1)
      const { core, node } = await ready
      try { await node.mf.rm(p); await core.pinMfsRoot(node); toast('Removed ' + p); await draw(core, node) } catch (err) { toast(err.name === 'DoesNotExistError' ? 'Nothing found at ' + p : 'Could not remove ' + p + ': ' + err.message, 1) }
    }

    ready.then(({ core, node }) => draw(core, node))
  },

  examples () {
    const EX = `helia-101|Getting started|Getting started with Helia
helia-script-tag|Browser|Use Helia in the browser via a script tag, no bundler
helia-browser-verified-fetch|Browser|Verified, trustless retrieval with @helia/verified-fetch
helia-lan-discovery|Networking|Connect two Helia nodes on a LAN with no address needed
helia-remote-pinning|Networking|Pin content to a remote pinning service from Helia
helia-esbuild|Bundlers|Bundle Helia with esbuild
helia-vite|Bundlers|Use Helia with Vite
helia-webpack|Bundlers|Bundle Helia with webpack
helia-parcel|Bundlers|Bundle Helia with Parcel
helia-create-car|Bundlers|Use Helia with Vite — upload files and get a CAR file back
helia-nextjs|Frameworks|Use Helia with Next.js
helia-vue|Frameworks|Use Helia with Vue
helia-nestjs|Frameworks|Use Helia with NestJS
helia-electron|Frameworks|A minimal Electron application with Helia
helia-cjs|Node.js|Use Helia from CommonJS
helia-typescript|Node.js|Build Helia with TypeScript
helia-ts-node|Node.js|Run Helia with ts-node
helia-jest|Testing|Test Helia with Jest
helia-jest-typescript|Testing|Test Helia with Jest and TypeScript`.split('\n').map(l => l.split('|'))

    let cat = 'All'
    const cats = ['All', ...new Set(EX.map(x => x[1]))]
    $('#chips').innerHTML = cats.map(c => `<button class="chip" aria-pressed="${c === cat}">${c}</button>`).join('')
    const d = () => {
      const q = $('#q').value.trim().toLowerCase()
      const l = EX.filter(x => (cat === 'All' || x[1] === cat) && (x[0] + ' ' + x[2]).toLowerCase().includes(q))
      $('#grid').innerHTML = l.map(x => `<a class="card" href="https://github.com/ipfs-examples/helia-examples/tree/main/examples/${x[0]}" target="_blank" rel="noopener"><em>${x[1]}</em><b>${x[0]}</b><span>${x[2]}</span></a>`).join('')
      $('#none').hidden = l.length > 0
      $('#count').textContent = l.length + ' of ' + EX.length + ' examples'
    }
    $('#chips').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; cat = b.textContent; document.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b)); d() }
    $('#q').oninput = d
    d()
  }
}

if (run[cur]) {
  try { run[cur]() } catch (err) { toast('Something went wrong: ' + err.message, 1) }
}
