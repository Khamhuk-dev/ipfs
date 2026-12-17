# IPFS Hub

A five-step, multi-page tour of IPFS concepts — Overview, Node, Files, Add data, MFS, Examples.

**This is now backed by a real embedded IPFS node, not a simulation.** Every page
runs [Helia](https://github.com/ipfs/helia) (the official successor to js-ipfs) directly
in your browser tab:

- **Real identity.** Your node generates a genuine libp2p Ed25519 keypair and Peer ID
  the first time it runs, then keeps using that same identity on every later visit.
- **Real content addresses.** Every CID is computed with the same algorithm Kubo (the
  reference IPFS implementation) and every other IPFS node use. Add the same bytes
  anywhere and you get the same CID.
- **Real networking.** Your node tries to join the public IPFS network over WebSockets
  and WebRTC, and the Files page can fetch *any* real CID — not just ones you added —
  by asking connected peers (Bitswap) and, if that doesn't turn anything up, falling
  back to public trustless HTTP gateways. Every byte is still hashed and checked
  locally against the CID you asked for, so the HTTP fallback is exactly as trustworthy
  as talking to a peer directly.
- **Real persistence.** Blocks, your file tree and your node's identity are stored in
  this browser's IndexedDB, so they survive a reload. Nothing is sent anywhere else;
  clearing this site's data removes it all.
- **A real mutable file system.** The MFS page shows the live root CID of your whole
  `/my_stuff` tree, which changes every time anything inside it changes — a direct,
  visible demonstration of content addressing sitting underneath ordinary-looking
  folders and filenames.

## Running it

This needs IndexedDB and ES modules, both of which some browsers restrict on a bare
`file://` page, so serve the folder instead of double-clicking `index.html`. Any of
these work from inside this folder:

```bash
python3 -m http.server 8080      # then open http://localhost:8080
# or
npx serve .
# or
npx http-server .
```

No build step is required to *run* the hub — `js/ipfs-core.js` is already built.

## What's real vs. what to expect

- **Whether you find peers depends on your network.** Some corporate networks, VPNs
  and browser privacy settings block the WebSocket/WebRTC connections a browser-based
  IPFS node relies on. If the Node page says "looking for peers…" for a while, that's
  normal — the HTTP gateway fallback means fetching content still works either way.
- **This is a demo/teaching tool, not a pinning service.** Closing the tab doesn't
  delete anything from the wider IPFS network (your data was never uniquely *on* this
  node to begin with unless you added it here), but it also doesn't keep your files
  available to others — there's no server. Your local copy lives only in this
  browser's storage until you clear it.
- **MFS isn't pinned by default in Helia** the way it is in Kubo, so this hub pins the
  live MFS root itself (and re-pins it after every change) so that using "Run garbage
  collection" on the Node page cleans up only what you've actually deleted, not your
  whole file tree.

## Rebuilding `js/ipfs-core.js`

You don't need to do this to use the hub. `build/` contains the small source module
(`build/src/core.js`) that's bundled into `js/ipfs-core.js` with
[esbuild](https://esbuild.github.io/). If you want to change how the embedded node is
configured:

```bash
cd build
npm install
npm run build
```

## Examples

The Examples page lists the real, current examples from
[ipfs-examples/helia-examples](https://github.com/ipfs-examples/helia-examples) — js-ipfs
(and its original 32 examples, still archived at
[js-ipfs-examples](https://github.com/ipfs-examples/js-ipfs-examples)) is deprecated in
favor of Helia, which is what this hub itself runs on.
