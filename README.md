# Blueprint Studio

A visual editor for [Laravel Blueprint](https://blueprint.laravelshift.com/) `draft.yaml` files. Drag models and controllers onto a canvas, edit columns, relationships, resource actions and statements in the inspector, then copy the generated YAML straight into your Laravel project.

The DSL reference that drives the generator lives in [`AI_DOCUMENTATION.md`](./AI_DOCUMENTATION.md).

## Run it

```bash
npm install
npm run dev
```

Build a production bundle with `npm run build` and preview it with `npm run preview`.

## What you can build

- **Models** — primary key strategy (`bigIncrements`, `uuid`, `ulid`, `increments`, none), timestamps, soft deletes, seeders, columns with types/attributes/modifiers/defaults, relationships, and advanced `meta` (table, connection, plural, pivot, extends, traits, implements).
- **Relationships** — `belongsTo`, `hasOne`, `hasMany`, `belongsToMany`, morph variants and through relationships. Dragging between two models adds a `belongsTo`; reference syntax such as `User:author`, `Tag:&PostTag` and `Owner:Car` is supported.
- **Controllers** — web resources, API resources, invokable controllers and custom methods. Pick a subset of resource actions, override generated statements, and attach policies, a parent model, nested store relation or custom meta.
- **Statements** — `query`, `render`, `inertia`, `redirect`, `respond`, `validate`, `find`, `save`, `update`, `delete`, `flash`, `store`, `resource`, `dispatch`, `fire`, `send` and `notify`, including the repeatable dispatch/fire/send/notify statements.
- **Import** — drop a `draft.yaml` or paste it. The importer understands Blueprint shorthands, columns, relationships, `meta`, resource subsets, statements and seeders, and warns about constructs the editor does not model. In Chromium browsers an opened file stays linked and saves back to disk automatically.
- **Export** — live syntax-highlighted `draft.yaml` preview, validation warnings, one-click copy and download. The exported file also carries the canvas layout so it can be reopened with the same node positions.
- **Live collaboration** — host a session directly from the browser. Guests join with an invite code or QR code, see each other's cursors, and edit the same canvas in real time.

The canvas autosaves to `localStorage` under `blueprint-studio:workspace:v1`. Starter templates include a Blog CRUD project, an inventory API and a blank canvas.

## Open and save local files

Click **Import** and choose a `.yaml` file. On Chromium browsers (Chrome/Edge) the app keeps a writable handle to that file:

- Every canvas edit, rename or node move is written back to the same file after a short debounce.
- Opening a file does not rewrite it. The first real edit writes the normalized draft, and clicking the chip also forces a save (useful to embed layout metadata right away).
- The top bar shows a `draft.yaml · Saved` chip. It turns to **Saving…** while writing, and clicking it forces an immediate save.
- Importing by pasting, or using a browser without the File System Access API, keeps the file read-only; use **Download** to export changes.
- Firefox and Safari do not support writable file handles, so they fall back to the regular upload/download flow.
- The handle lasts for the browser session. After reloading the page, open the file again to resume syncing.

Exported drafts include a comment block like this:

```yaml
# Blueprint Studio canvas layout (safe to keep; Blueprint ignores comments).
# @blueprint-studio-layout v1
# eyJ2IjoxLCJwb3NpdGlvbnMiOnsibW9kZWw6UG9zdCI6WzYwLDQwXX19
# @blueprint-studio-layout-end
```

Blueprint ignores YAML comments, so the draft stays valid. Blueprint Studio reads the block to restore every node's coordinates when the file is imported again. Copying the YAML into your Laravel project is safe; keep the block if you want to reopen the layout later.

## Collaborate without a server

Click **Share** in the top bar:

1. The host clicks **Start hosting** and gets an invite code plus a QR/link.
2. The guest opens the link (or pastes the invite code) and gets an answer code.
3. The guest sends the answer code back. The host pastes it and both canvases connect.

This uses a WebRTC data channel with **manual signaling** — no signaling server, account, database or API key. The host remains the source of truth: guest changes are sent to the host, merged, and broadcast back to everyone. Cursors, presence and canvas state travel directly between browsers and are encrypted in transit with DTLS.

The trade-offs are intentional:

- The host tab must stay open; closing it ends the session.
- No STUN/TURN infrastructure is used. Devices must be able to reach each other (same LAN or otherwise routable). Client isolation, strict firewalls or broken mDNS discovery can block the peer connection.
- Invite and answer codes are single-use. Generate a new invite for each collaborator.
- Cursor positions and presence are ephemeral and never stored.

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
    fileSystem.js  Writable file handles and import/auto-save helpers
    layout.js      Canvas coordinates encoded as YAML comments
    flow.js        Canvas node/edge derivation
  collab/
    signaling.js   Manual WebRTC offer/answer codes (deflate + base64url)
    workspace.js   Canonical snapshots and host-authoritative merge
    useCollab.js   Session, presence, cursors and state transport hook
  components/
    nodes.jsx        Model and controller canvas cards
    FloatingEdge.jsx Edges that attach to the nearest sides of cards
    Inspector.jsx    Model/controller editors and project overview
    Sidebar.jsx      Palette, templates and stats
    YamlPanel.jsx    Syntax-highlighted draft preview
    ImportDialog.jsx Drag/drop or paste a draft.yaml
    ShareDialog.jsx  Invite/answer codes, QR and participant list
    RemoteCursors.jsx Live cursors rendered in the flow viewport
  App.jsx          Canvas, state, persistence, collaboration and top bar
  App.css          Studio theme and React Flow overrides
```
