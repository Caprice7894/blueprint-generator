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
- **Export** — live syntax-highlighted `draft.yaml` preview, validation warnings, one-click copy and download.

The canvas autosaves to `localStorage` under `blueprint-studio:workspace:v1`. Starter templates include a Blog CRUD project, an inventory API and a blank canvas.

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
    flow.js        Canvas node/edge derivation
  components/
    nodes.jsx        Model and controller canvas cards
    FloatingEdge.jsx Edges that attach to the nearest sides of cards
    Inspector.jsx    Model/controller editors and project overview
    Sidebar.jsx      Palette, templates and stats
    YamlPanel.jsx    Syntax-highlighted draft preview
  App.jsx          Canvas, state, persistence and top bar
  App.css          Studio theme and React Flow overrides
```
