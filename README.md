# Blueprint Studio

A visual editor for [Laravel Blueprint](https://blueprint.laravelshift.com/) `draft.yaml` files. Drag models and controllers onto a canvas, edit columns, relationships, resource actions and statements in the inspector, then copy the generated YAML straight into your Laravel project.

Blueprint Studio ships as a **Tauri v2 desktop app** and also builds as a static web app. A native **GPUI** application is being added in stages; the existing React web app remains available for collaborators who prefer a browser or cannot run GPUI.

The DSL reference that drives the generator lives in [`AI_DOCUMENTATION.md`](./AI_DOCUMENTATION.md).

## Run it

Install dependencies once. On filesystems without symlink support (exFAT, some external drives), use:

```bash
npm install --no-bin-links
```

The npm scripts invoke Node directly, so they keep working when npm cannot create the usual `node_modules/.bin` symlinks.

### Desktop app (Tauri)

You need Node 20+ and Rust 1.94+ (install it with [rustup](https://rustup.rs/) so the toolchain is detected) plus the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform:

- **Windows** — Microsoft C++ Build Tools with the “Desktop development with C++” workload, and the WebView2 runtime (preinstalled on Windows 10/11). Install the MSVC Rust toolchain: `rustup default stable-msvc`. No extra system packages are needed.
- **Linux** — WebKitGTK 4.1, GTK 3, `rsvg2` and `libsoup 3`.
- **macOS** — Xcode Command Line Tools.

On Windows just run `npm install` (the `--no-bin-links` flag is only for filesystems without symlinks).

```bash
npm run tauri:dev     # dev window with hot reload
npm run tauri:build   # installers and bundles
```

`tauri:build` writes the platform bundles to `src-tauri/target/release/bundle`. On Windows that is an NSIS `.exe` and an MSI, and the WebView2 bootstrapper is included by default.

### Native GPUI app (staged migration)

The first GPUI stage provides a native graph canvas for Blueprint models and controllers, with draggable nodes, pannable/zoomable navigation, connectable relationship handles, scrollable group and inspector panels, structured column editing (type, attributes, defaults and modifiers), selectable relationship types and targets, YAML import/export (including layout metadata), and local workspace autosave. Existing unknown column clauses are preserved when editing structured values. The canvas is implemented against the project's pinned GPUI version so graph movements and connections update the same workspace model. It uses native file dialogs and is separate from the Tauri target, so the web and Tauri builds continue to work:

```bash
npm run gpui:dev
npm run gpui:build
```

The GPUI build uses the same Rust toolchain. On Linux it also needs GTK3 development libraries for native file dialogs and GPUI's X11/Wayland graphics prerequisites. On Debian/Ubuntu, install the X11 keyboard development library with `sudo apt install libxkbcommon-x11-dev` (this also installs `libxcb-xkb-dev`); other distributions need the equivalent development package. `gpui:build` writes `gpui-app/target/release/blueprint-studio-gpui`.

Advanced controller editing, AI/MCP, collaboration and undo/redo have not yet been migrated to GPUI; use the React web/Tauri app for those features. The GPUI binary is built separately from the Tauri installers.

### Web app (Vite)

```bash
npm run dev
```

Build a production web bundle with `npm run build` and preview it with `npm run preview`.

> If Cargo struggles with build artifacts on an external/exFAT drive, point the target directory at a Linux filesystem: `CARGO_TARGET_DIR="$HOME/.cache/blueprint-studio-target" npm run tauri:build`.

## What you can build

- **Models** — primary key strategy (`bigIncrements`, `uuid`, `ulid`, `increments`, none), timestamps, soft deletes, seeders, columns with types/attributes/modifiers/defaults, relationships, and advanced `meta` (table, connection, plural, pivot, extends, traits, implements).
- **Relationships** — `belongsTo`, `hasOne`, `hasMany`, `belongsToMany`, morph variants and through relationships. Dragging between two models adds a `belongsTo`; reference syntax such as `User:author`, `Tag:&PostTag` and `Owner:Car` is supported.
- **Controllers** — web resources, API resources, invokable controllers and custom methods. Pick a subset of resource actions, override generated statements, and attach policies, a parent model, nested store relation or custom meta.
- **Statements** — `query`, `render`, `inertia`, `redirect`, `respond`, `validate`, `find`, `save`, `update`, `delete`, `flash`, `store`, `resource`, `dispatch`, `fire`, `send` and `notify`, including the repeatable dispatch/fire/send/notify statements.
- **Import** — drop a `draft.yaml` or paste it. The importer understands Blueprint shorthands, columns, relationships, `meta`, resource subsets, statements and seeders, and warns about constructs the editor does not model. In the desktop app and Chromium browsers an opened file stays linked and saves back to disk automatically.
- **Export** — live syntax-highlighted `draft.yaml` preview, validation warnings, one-click copy and download. The exported file also carries the canvas layout so it can be reopened with the same node positions and groups.
- **Groups and focus mode** — Shift+drag to select several nodes and group them. Groups render as React Flow sub-flows: a labelled visual container tracks its members, and dragging its header moves the whole group. Double-click any grouped node (or pick the group in the sidebar) to hide everything outside that group; **All nodes** or <kbd>Esc</kbd> returns to the full canvas. Group names travel with the canvas layout.
- **Undo and redo** — every edit, move, import and grouping action is undoable. Drags and typing coalesce into one step, and selection changes never create history entries.
- **Live collaboration** — host a session directly from the app. Desktop hosts share a LAN address or QR code; WebRTC invite codes are also available. Guests on the same network join with the `ws://` address, and everyone sees each other's cursors and edits the same canvas in real time.

The canvas autosaves to `localStorage` under `blueprint-studio:workspace:v1`. Starter templates include a Blog CRUD project, an inventory API and a blank canvas.

## Open and save local files

Click **Import** and choose a `.yaml` file.

**Desktop (Tauri):** the app opens a native file dialog and keeps the absolute path of the file. Every canvas edit, rename or node move is written back to that file after a short debounce, and dropping a `.yaml` file on the import dialog links it the same way. Opening a file does not rewrite it; the first real edit writes the normalized draft.

**Browser (Chromium):** the app keeps a writable handle to the file using the File System Access API:

- Every canvas edit, rename or node move is written back to the same file after a short debounce.
- Opening a file does not rewrite it. The first real edit writes the normalized draft, and clicking the chip also forces a save (useful to embed layout metadata right away).
- The top bar shows a `draft.yaml · Saved` chip. It turns to **Saving…** while writing, and clicking it forces an immediate save.
- Importing by pasting, or using a browser without the File System Access API, keeps the file read-only; use **Download** to export changes.
- Firefox and Safari do not support writable file handles, so they fall back to the regular upload/download flow.
- The handle lasts for the browser session. After reloading the page, open the file again to resume syncing.

In both builds the file link lasts for the current session; after restarting, open the file again to resume syncing.

Exported drafts include a comment block like this:

```yaml
# Blueprint Studio canvas layout (safe to keep; Blueprint ignores comments).
# @blueprint-studio-layout v1
# eyJ2IjoxLCJwb3NpdGlvbnMiOnsibW9kZWw6UG9zdCI6WzYwLDQwXX19
# @blueprint-studio-layout-end
```

Blueprint ignores YAML comments, so the draft stays valid. Blueprint Studio reads the block to restore every node's coordinates and group assignment when the file is imported again. Copying the YAML into your Laravel project is safe; keep the block if you want to reopen the layout later. Older layout blocks without groups keep working, and the payload stays at version 1 for compatibility.

## Organise the canvas

Hold <kbd>Shift</kbd> and drag on the canvas to select several nodes, then click **Group selection** in the sidebar. Grouped nodes show a folder chip with the group name on the card and in the inspector.

- Drag a node inside its group to rearrange it; drag the group header to move all its members together. The container follows the bounds of its members.
- Double-click a grouped node, or click the group in the sidebar's **Groups** list, to focus it. Everything outside the group is hidden, the canvas fits the group, and a bar appears with **All nodes**, the group name, the node count and **Ungroup**.
- Exit focus with **All nodes**, <kbd>Esc</kbd>, or by clicking a node in another group from the YAML panel. Renaming a group happens inline in that bar; duplicate names are rejected.
- **Ungroup** removes the group label but keeps every node. Groups are canvas organisation only: they are stored in the layout comment, never in the Blueprint YAML, and they sync as part of the workspace during collaboration.
- Models and controllers added while focused join the active group automatically.

Undo and redo cover the workspace (nodes and project name):

- <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Cmd</kbd>+<kbd>Z</kbd> undoes; <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd> redoes. The top bar buttons do the same and disable when there is nothing to restore.
- Shortcuts are ignored while typing in a field, so text editing keeps its own undo behaviour.
- History is kept in memory for the session; reloading the page starts a fresh history while the autosaved workspace is restored.

## Collaborate without a server

Click **Share** in the top bar. The dialog always offers a LAN WebSocket field and, when the runtime supports it, WebRTC as a second option:

- **LAN WebSocket** — the desktop app hosts a relay on your network and also serves the app itself over HTTP on the same port. Browser guests just open the host's link; desktop guests paste the `ws://` address.
- **WebRTC** — manual invite/answer codes, available in browsers and in desktop builds whose webview includes WebRTC.

Both transports keep the host as the source of truth: guest changes are sent to the host, merged, and broadcast back to everyone. Cursors and presence are ephemeral and never stored.

### LAN WebSocket

1. On the desktop, the host clicks **Start LAN hosting**. The app opens a port, serves the bundled frontend over HTTP, and shows a browser link (`http://…/?token=…`) plus a QR code. It also lists the `ws://…` address for guests using the desktop app.
2. A browser guest opens the link (or scans the QR). The app loads straight from the host machine and fills the join address automatically. A desktop guest pastes the `ws://` address in **Join a LAN session** (or opens the browser link in the desktop app's join field, which accepts both forms). Click **Join LAN session**. There is no second code and no waiting step.

The desktop app contains a small HTTP + WebSocket server written in Rust; nothing is installed or deployed separately. The compiled app embeds the frontend assets in its executable, so browser guests do not need Node, Vite or an internet connection. Any device on the same network (or VPN) can join.

Notes:

- The address includes a random session token. Anyone who has the address can join until the host ends the session, so share it only with the people you intend to invite.
- Traffic uses plain `http://` and `ws://` on your local network. It never leaves the LAN/VPN and is not sent to a third party, but it is not encrypted. Use the WebRTC path when you need DTLS encryption.
- The first time you host, allow Blueprint Studio through the operating-system firewall. Hosting fails with a clear error if the port cannot be opened.
- Hosting requires the desktop app. An HTTPS page (for example GitHub Pages) blocks `ws://` as mixed content, but the host's own `http://` link works in any browser on the same network. The Share dialog explains this and keeps the WebRTC option available.
- When running the desktop app in development (`npm run tauri:dev`), the HTTP server reads the frontend from `dist` rather than the Vite dev server. Run `npm run build` once before hosting if a browser guest will use the link; the Share dialog warns when those built assets are missing. Packaged builds already contain the assets.

### WebRTC

1. The host clicks **Start hosting** (or **Use WebRTC instead** in the desktop app) and gets an invite code plus a QR code and, in browsers, a shareable link.
2. The guest opens the link or pastes the invite code in the WebRTC field, then gets an answer code.
3. The guest sends the answer code back. The host pastes it and both canvases connect.

This uses a WebRTC data channel with **manual signaling** — no signaling server, account, database or API key. The canvas travels directly between peers and is encrypted in transit with DTLS.

### Collaboration platform support

- **Windows desktop** — LAN WebSocket, plus WebRTC through WebView2. Allow the app through Windows Firewall when prompted so other machines can reach the port.
- **macOS desktop** — LAN WebSocket, plus WebRTC through WKWebView. The app declares local-network usage, so macOS asks for permission the first time you host or join. Allow incoming connections if the firewall prompts.
- **Linux desktop** — LAN WebSocket. This works even when WebKitGTK was built without WebRTC, which is the common case on Debian/Ubuntu and Arch.
- **Web build** — WebRTC in Chrome, Edge, Firefox and Safari. It can also join a desktop host's LAN session when the page itself is served over HTTP; an HTTPS deployment blocks `ws://` as mixed content, so use WebRTC there or open the host's own HTTP link. The app detects missing `RTCPeerConnection` and hides the WebRTC fields instead of failing; the editor itself keeps working and LAN joining remains available.

The trade-offs are intentional:

- The host window must stay open; closing it ends the session.
- The LAN transport needs a route between machines. Guest Wi-Fi client isolation, strict firewalls or a VPN that blocks local traffic can prevent connections.
- The WebRTC transport uses no STUN/TURN infrastructure, so devices must be able to reach each other (same LAN or otherwise routable). Invite and answer codes are single-use.


## Host on GitHub Pages

The app is a static Vite build, so GitHub Pages works. For a project site such as `https://user.github.io/blueprint-studio/`:

```js
// vite.config.js
export default defineConfig({
  base: '/blueprint-studio/',
  plugins: [react()],
})
```

Then publish the build:

```bash
npm run build
npx gh-pages -d dist
```

In the repository settings, set **Pages → Build and deployment → Source** to the `gh-pages` branch. If you use a custom domain or a user site (`user.github.io`), set `base` to `/` instead. WebRTC still works from the HTTPS Pages origin; only the peer-to-peer route needs to be reachable.

## Example output

```yaml
models:
  Post:
    title: string:400
    slug: string:200 unique
    status: enum:draft,published default:draft
    softDeletes: true
    relationships:
      belongsTo: User
      hasMany: Comment

controllers:
  Post:
    resource: web
    meta:
      policies: true

seeders: User, Post
```

Run `php artisan blueprint:build draft.yaml` in your Laravel project to generate the models, migrations, controllers, routes and more.

## Project layout

```
src/
  blueprint/
    constants.js   Domain data (types, actions, statements, relationship metadata)
    utils.js       Factories, pluralisation, resource defaults
    templates.js   Blog / API / blank starter workspaces
    generator.js   draft.yaml serialiser and validation checks
    importer.js    draft.yaml parser with warnings for unmodeled parts
    fileSystem.js  Platform-aware open/save helpers (Tauri commands + browser handles)
    layout.js      Canvas coordinates and group names encoded as YAML comments
    groups.js      Group assignment, renaming, ungrouping and filtering helpers
    useWorkspaceHistory.js Coalesced undo/redo for nodes and project name
    flow.js        Canvas node/edge derivation
  collab/
    signaling.js   Manual WebRTC offer/answer codes (deflate + base64url)
    lan.js         Desktop LAN WebSocket channels and address normalization
    workspace.js   Canonical snapshots and host-authoritative merge
    useCollab.js   Session, presence, cursors and state transport hook
  components/
    nodes.jsx        Model and controller canvas cards
    FloatingEdge.jsx Edges that attach to the nearest sides of cards
    Inspector.jsx    Model/controller editors and project overview
    Sidebar.jsx      Palette, groups, templates and stats
    GroupBar.jsx     Focus-mode bar with back, rename and ungroup actions
    YamlPanel.jsx    Syntax-highlighted draft preview
    ImportDialog.jsx Drag/drop or paste a draft.yaml
    ShareDialog.jsx  LAN/WebRTC session setup, QR and participant list
    RemoteCursors.jsx Live cursors rendered in the flow viewport
  platform.js      Tauri detection, native confirm and clipboard helpers
  App.jsx          Canvas, state, persistence, collaboration and top bar
  App.css          Studio theme and React Flow overrides
gpui-app/          Separate native GPUI target, staged alongside the web app
  src/lib.rs       Graph model, grouping, relationship links and YAML interchange
  src/main.rs      GPUI interface, native file dialogs and local autosave

src-tauri/         Tauri v2 shell
  src/lib.rs       Native file dialogs, reads/writes and confirm command
  src/lan.rs       LAN HTTP app host, WebSocket relay, token auth and Tauri events
  Info.plist       macOS local-network usage description
  tauri.conf.json  Window, dev server and bundle configuration
  capabilities/    Tauri permission set for the main window
  icons/           App icons for Linux, Windows and macOS
```
