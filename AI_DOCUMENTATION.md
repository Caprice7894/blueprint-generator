# Blueprint — Full AI/Developer Documentation

> Source-derived documentation for the `laravel-shift/blueprint` checkout in this repository.
> Written for both humans and AI agents that need to understand, modify, or extend Blueprint later.
>
> Snapshot note: the code in this folder is the library source only. The `tests/` directory
> referenced by `phpunit.xml` is not included in this copy.

---

## 1. What Blueprint is

Blueprint is a Laravel package / Artisan tool that turns a **single human-readable YAML
"draft"** into a set of Laravel components:

- Eloquent models
- Migrations (including pivot and polymorphic tables)
- Model factories
- Seeders
- Controllers (resource, invokable, custom actions)
- Routes
- Form requests
- API resources / resource collections
- Blade views
- Inertia pages (Vue / React / Svelte)
- Events, jobs, mailables, notifications
- Policies
- PHPUnit or Pest feature tests

The core idea is a **two-phase compiler**:

1. **Lexing / analysis**: YAML → normalized tokens → domain objects ("models" in the AST sense).
2. **Generation**: domain objects → source files written to the Laravel app.

The domain objects are not Eloquent models; they are Blueprint's own descriptors under
`Blueprint\Models\*`.

### Requirements / packaging

- Composer package: `laravel-shift/blueprint`
- README: Laravel 11+
- This snapshot's `composer.json`: `illuminate/* >= 12.0`, `symfony/yaml >= 7.0`,
  `nunomaduro/termwind ^2.3`, `laravel-shift/faker-registry ^0.3`
- Tests: PHPUnit 11/12, Orchestra Testbench
- Optional: `jasonmccreary/laravel-test-assertions` for generated test assertions
- PSR-4: `Blueprint\` → `src/`

### Install / basic usage

```sh
composer require -W --dev laravel-shift/blueprint
php artisan blueprint:build          # reads draft.yaml or draft.yml
php artisan blueprint:build path/to/draft.yaml
```

---

## 2. Mental model and data flow

```
draft.yaml
   │
   ▼
Blueprint::parse()
   │  - normalize CRLF
   │  - optional strip leading "- " (YAML list shorthand)
   │  - transform duplicate statement keys
   │  - expand bare-word shorthands (id, timestamps, resource, invokable, uuid, ulid, custom)
   │  - Symfony Yaml::parse()
   ▼
$tokens (raw PHP array, e.g. ['models' => [...], 'controllers' => [...]])
   │
   ▼
Blueprint::analyze($tokens)
   │  - each registered Lexer::analyze() returns a registry fragment
   │  - fragments are merged
   ▼
Tree (Blueprint\Tree)
   │  - models, cache (traced models), controllers, policies, seeders, components
   │  - model-context lookup helpers
   ▼
Blueprint::generate($tree, $only, $skip, $overwriteMigrations)
   │  - each registered Generator whose types() match only/skip
   │  - Generator::output($tree) writes files and returns a manifest
   ▼
manifest (['created' => [[Type, path]], 'updated' => [...], 'skipped' => [...]])
   │
   ▼
Builder::execute()
   │  - merges manifests
   │  - writes/updates .blueprint (manifest + model cache)
   ▼
.blueprint
```

`Builder` also loads an existing `.blueprint` before parsing a new draft, so models that
were discovered by `blueprint:trace` (or created by a previous build) can be referenced
without being defined in the current draft. Those cached models are lookup-only: they are
not regenerated unless they appear under `models:` in the current draft.

### Key invariant

A **Lexer** only produces descriptors; it never writes files.
A **Generator** only consumes a `Tree` and writes files; it never parses YAML.
All filesystem work is via Laravel's `Illuminate\Filesystem\Filesystem` and Blueprint's
`FileMixins::stub()`.

---

## 3. Repository map

```
config/blueprint.php                Package configuration (publishable)
examples/*.yaml                     Complete example drafts
schema.json                         JSON Schema for draft files
stubs/                              Blade-like code templates, one per output artifact
src/
  Blueprint.php                     Facade/engine: parse, analyze, generate, dump
  Builder.php                       Orchestrates parse → analyze → generate → .blueprint
  Tree.php                          Registry/AST container with model lookup
  Tracer.php                        Reflects existing Eloquent models into draft syntax
  FileMixins.php                    Filesystem::stub() mixin (custom stubs first)
  BlueprintServiceProvider.php      DI, lexer/generator registration, publishes, events
  Contracts/
    Generator.php                   Generator interface
    Lexer.php                       Lexer interface
    Model.php                       Common name/namespace contract for descriptors
  Lexers/
    ConfigLexer.php                 Applies in-draft `config:` overrides
    ModelLexer.php                  Models, columns, relationships, indexes
    SeederLexer.php                 Seeders list
    ControllerLexer.php             Controllers, resource expansion, policies/meta
    StatementLexer.php              Controller/component statement grammar
    ComponentLexer.php              Livewire components (not registered by default)
  Models/
    Model.php                       Descriptor for an Eloquent model
    Controller.php                  Descriptor for a controller
    Component.php                   Descriptor for a Livewire component
    Policy.php                      Descriptor for a policy
    Column.php                      Descriptor for a table column
    Index.php                       Descriptor for a table index
    Statements/                     Statement descriptors (see §10)
  Generators/
    AbstractClassGenerator.php      Base: paths, create(), types(), INDENT
    StatementGenerator.php          Base for event/job/mail/notification constructors
    ModelGenerator.php
    MigrationGenerator.php
    FactoryGenerator.php
    ControllerGenerator.php
    RouteGenerator.php
    SeederGenerator.php
    PolicyGenerator.php
    PhpUnitTestGenerator.php
    PestTestGenerator.php
    ComponentGenerator.php          Livewire (not registered by default)
    Statements/
      EventGenerator.php
      JobGenerator.php
      MailGenerator.php
      NotificationGenerator.php
      FormRequestGenerator.php
      ResourceGenerator.php
      ViewGenerator.php
      InertiaPageGenerator.php
  Translators/
    Rules.php                       Column → Laravel validation rules
  Concerns/
    HasClassDefinition.php          parent/traits/interfaces helpers
    HasParameters.php               statement data + constructor parameter rendering
    HandlesImports.php              per-descriptor import collection
    HandlesTraits.php               per-descriptor trait collection
    HandlesInterfaces.php           per-descriptor interface collection
  Commands/
    BuildCommand.php                blueprint:build
    EraseCommand.php                blueprint:erase
    TraceCommand.php                blueprint:trace
    NewCommand.php                  blueprint:new
    InitCommand.php                 blueprint:init (alias)
    PublishStubsCommand.php         blueprint:stubs
```

---

## 4. Runtime wiring

`BlueprintServiceProvider`:

- Defines constants:
  - `STUBS_PATH` = package `stubs/`
  - `CUSTOM_STUBS_PATH` = `base_path('stubs/blueprint')`
- Publishes config as tag `blueprint-config`.
- Publishes stubs as tag `blueprint-stubs`.
- Mixes `FileMixins` into `Illuminate\Filesystem\Filesystem`.
- Binds commands:
  - `command.blueprint.build`
  - `command.blueprint.erase`
  - `command.blueprint.trace`
  - `command.blueprint.new`
  - `command.blueprint.init`
  - `command.blueprint.stubs`
- Registers `Blueprint::class` as a singleton, with lexers in this order:
  1. `ConfigLexer` (so `config:` overrides apply before the rest)
  2. `ModelLexer`
  3. `SeederLexer`
  4. `ControllerLexer(new StatementLexer)`
- Registers every generator from `config('blueprint.generators')` via
  `new $generator($app['files'])`.
- Listens for `CommandFinished`; if `stub:publish` ran, queues `blueprint:stubs`.
- Is a `DeferrableProvider`.

**Important:** `ComponentLexer` and `ComponentGenerator` exist but are **not registered**
by the service provider or the default generator list. Livewire component generation is
effectively unfinished/not wired in this snapshot. See §15.

### Contracts

```php
interface Lexer {
    public function analyze(array $tokens): array; // returns registry fragment
}

interface Generator {
    public function __construct(Filesystem $files);
    public function output(Tree $tree): array;     // writes files, returns manifest
    public function types(): array;                // selection names for --only/--skip
}
```

`Blueprint\Contracts\Model` requires `name()`, `namespace()`, `fullyQualifiedNamespace()`,
`fullyQualifiedClassName()`.

---

## 5. Core classes

### 5.1 `Blueprint\Blueprint`

Public API:

| Method | Behavior |
| --- | --- |
| `parse($content, $strip_dashes = true)` | Normalize line endings; optionally strip leading `- ` list markers; rename duplicate statement keys; expand shorthands; `Yaml::parse()`. |
| `analyze(array $tokens): Tree` | Run all lexers, merge registry fragments, return `Tree`. |
| `generate(Tree $tree, array $only = [], array $skip = [], $overwriteMigrations = false): array` | Run matching generators and merge manifests recursively. |
| `dump(array $generated): string` | `Yaml::dump()`. |
| `registerLexer(Lexer $lexer)` | Append lexer. |
| `registerGenerator(Generator $generator)` | Append generator. |
| `swapGenerator(string $concrete, Generator $generator)` | Remove a registered generator by class, then append replacement. |
| `registerShorthand(string $shorthand, Closure $callback)` | Add a bare-word shorthand rewriter. |
| `relativeNamespace(string $fqcn): string` | Strip the configured root namespace prefix. |
| `appPath()` | Configured app path with `\` → `/`. |

`shouldGenerate($types, $only, $skip)`:

- If `only` is non-empty: generate when `types ∩ only` is non-empty.
- Else if `skip` is non-empty: generate when `types ∩ skip` is empty.
- Else generate.

`--only` wins over `--skip`.

### 5.2 Shorthand expansion

`expandShorthands()` rewrites lines **before** YAML parsing:

| Bare line | Becomes |
| --- | --- |
| `id` | `id: id` |
| `timestamps` | `timestamps: timestamps` |
| `timestampsTz` | `timestampstz: timestampsTz` |
| `softDeletes` | `softdeletes: softDeletes` |
| `softDeletesTz` | `softdeletestz: softDeletesTz` |
| `resource` | `resource: web` |
| `invokable` | `invokable: true` |
| `uuid` | `id: uuid primary` |
| `ulid` | `id: ulid primary` |
| custom `$shorthand` | output of the registered callback |

The regex anchors on a whole trimmed line and preserves leading indentation.

### 5.3 Duplicate statement keys

YAML cannot contain duplicate keys. Blueprint's `transformDuplicatePropertyKeys()` scans only
the `controllers:` block, groups lines by method (2 indentation levels deep), and finds
statement lines at the method-body level matching:

```
dispatch | fire | notify | send
```

If the same statement appears more than once in a method, later occurrences are renamed
`name-<lineNumber>` (e.g. `fire-42`). `StatementLexer::analyzeDefault()` understands
`fire-*`, `dispatch-*`, `send-*`, `notify-*` prefixes.

### 5.4 `Builder`

```php
execute(Blueprint $blueprint, Filesystem $filesystem, string $draft,
        string $only = '', string $skip = '', $overwriteMigrations = false): array
```

Steps:

1. If `.blueprint` exists, parse it and keep `$cache['models'] ?? []`.
2. Read the draft; detect `indexes:` at line start. If present, **do not** strip dashes
   (`$strip_dashes = false`) because index arrays need real YAML sequences.
3. Parse draft; inject `$tokens['cache'] = $cache['models'] ?? []`.
4. Analyze.
5. Split `only`/`skip` on commas and filter empties.
6. Generate.
7. Merge current model definitions with cache.
8. Write `.blueprint` containing `action => [paths]` plus `models` (raw definitions).

Result manifests are merged with `array_merge_recursive`.

### 5.5 `Tree`

Registry shape after analysis:

```php
[
    'models'      => ['Post' => Blueprint\Models\Model, ...],
    'cache'       => ['User' => Blueprint\Models\Model, ...],   // lookup-only
    'controllers' => ['Post' => Blueprint\Models\Controller, ...],
    'policies'    => [Blueprint\Models\Policy, ...],
    'seeders'     => ['Post', 'Comment', ...],
    'components'  => ['Counter' => Blueprint\Models\Component, ...], // only if lexer registered
]
```

Methods:

| Method | Purpose |
| --- | --- |
| `models()` | Current draft models only (not cache). |
| `controllers()` | Controllers. |
| `policies()` | Policies. |
| `seeders()` | Seeder model names. |
| `components()` | Components (assumes key exists). |
| `modelForContext($context, $throw = false)` | Resolve a model by studly name, then studly plural, then a unique suffix match; optional exception. |
| `fqcnForContext($context)` | Resolve a fully-qualified model class name, falling back to configured namespace + context. |
| `toArray()` | Raw registry. |

`modelForContext` merges `cache` over `models` internally, so traced models resolve in
relationships, factories, requests, tests, etc.

### 5.6 `Tracer`

`blueprint:trace` reflects existing Eloquent models and writes their column definitions
into the `.blueprint` cache under `models:`.

- Default search path: `Blueprint::appPath()` plus `models_namespace` if configured.
- Scans PHP files, regex-extracts namespace and class, skips non-models and MongoDB models.
- Uses `getConnection()->getSchemaBuilder()->getColumns($table)` to introspect.
- Maps DB types to draft types (`integer`, `string`, `boolean`, `json`, `uuid`, ...).
- Adds modifiers: `unsigned`, `nullable`, `autoincrement`, `default:<value>`.
- Converts `created_at`/`updated_at` into timestamps shorthand and `deleted_at` into soft deletes.
- Drops an auto-increment integer `id`.
- Preserves unrelated `.blueprint` keys (e.g. prior manifest).

### 5.7 `FileMixins`

Adds `Filesystem::stub($path)`:

```php
$files->stub('model.class.stub');
```

Resolution order:

1. `base_path('stubs/blueprint')/<path>` if it exists
2. package `stubs/<path>`

Results are memoized per path in the mixin instance.

---

## 6. Draft DSL reference

Everything is YAML. The top-level keys recognized by the built-in lexers are:

```yaml
models:      { ... }
controllers: { ... }
seeders:     "Post, Comment"     # or list-like string
config:      { ... }             # per-build config overrides
components:  { ... }             # only if ComponentLexer is registered
```

Unknown top-level sections are ignored by the lexers but rejected by `schema.json` when
using schema validation.

### 6.1 Models

```yaml
models:
  Post:
    title: string:400
    content: longtext
    published_at: nullable timestamp
    author_id: id:user
```

Keys with special meaning:

| Key | Meaning |
| --- | --- |
| `id` | Primary key configuration. `false` disables it; a column definition customizes it (`uuid primary`, `increments`). Omit for default. (`id: true` is not meaningfully handled; the bare `id` shorthand expands to `id: id`.) |
| `timestamps` | `false` disables timestamps. Otherwise enables them. Accepts `precision:N`. |
| `timestampsTz` / `timestampstz` | Timezone-aware timestamps. |
| `softDeletes` / `softdeletes` | Adds `deleted_at` and the `SoftDeletes` trait. |
| `softDeletesTz` / `softdeletestz` | Timezone-aware soft deletes. |
| `relationships` | Relationship map (see §6.2). |
| `indexes` | Array of single-key maps: `- unique: author_id, published_at`. |
| `meta` | Class-level metadata (see §6.3). |
| anything else | A column: `<type>[:attributes] [modifier[:value]]...`. |

#### Column definition grammar

```
<type>[:attribute1,attribute2,...] [modifier[:value]] ...
```

- Type is optional; if omitted and a `foreign` modifier is present, type becomes `id`;
  otherwise it becomes `string`.
- Attributes are comma-separated after the type's colon.
- Modifiers are space-separated.
- Values containing spaces must be quoted (the tokenizer respects single/double quotes).

Supported types (case-insensitive, mapped to Laravel Schema method names):

```
bigIncrements, bigInteger, binary, boolean, char, date, dateTime, dateTimeTz,
decimal, double, enum, float, fullText, geography, geometry, geometryCollection,
increments, id, integer, ipAddress, json, jsonb, lineString, longText, macAddress,
mediumIncrements, mediumInteger, mediumText, morphs, uuidMorphs, multiLineString,
multiPoint, multiPolygon, nullableMorphs, nullableUuidMorphs, nullableTimestamps,
point, polygon, rememberToken, set, smallIncrements, smallInteger, softDeletes,
softDeletesTz, string, text, time, timeTz, timestamp, timestampTz, timestamps,
timestampsTz, tinyIncrements, tinyInteger, unsignedBigInteger, unsignedDecimal,
unsignedInteger, unsignedMediumInteger, unsignedSmallInteger, unsignedTinyInteger,
ulid, uuid, year
```

Shorthands: `int` → `integer`, `datetime` → `dateTime`, `datetimetz` → `dateTimeTz`,
`longtext` → `longText`, `ipaddress` → `ipAddress`, etc.

Supported modifiers:

```
autoIncrement, charset:value, collation:value, default:value, nullable, unsigned,
useCurrent, useCurrentOnUpdate, always, unique, index, primary,
foreign[:table[.column]], onDelete:cascade|restrict|no_action|null,
onUpdate:cascade|restrict|no_action|null, comment:value
```

Examples:

```yaml
title: string:400
content: longtext
status: enum:draft,published,archived default:draft
price: decimal:8,2 default:0
author_id: id:user
author_id: id foreign:users.id
country_code: foreign:countries.code
published_at: nullable timestamp
id: uuid primary
```

A column whose type is `id` and whose name ends in `_id` (or has a `foreign` modifier) is
treated as a foreign key by generators.

### 6.2 Relationships

```yaml
relationships:
  belongsTo: User
  hasMany: Post, Comment
  belongsToMany: Tag
  morphTo: Commentable
  morphMany: Comment
  hasOneThrough: Owner:Car
```

Canonical relationship keys (case-insensitive, normalized by `ModelLexer`):

```
belongsTo, hasOne, hasMany, belongsToMany,
morphOne, morphMany, morphTo, morphToMany, morphedByMany,
hasOneThrough, hasManyThrough
```

Reference syntax:

| Syntax | Meaning |
| --- | --- |
| `Model` | Standard reference. |
| `\Fully\Qualified\Model` | FQCN reference. |
| `Model:column` | Custom foreign key / relation reference. |
| `Model:&PivotModel` | Custom pivot model for many-to-many. |
| `Target:Intermediate` | Through relationship. |

`ModelLexer` also **infers** missing `belongsTo` relationships:

1. Every explicit `belongsTo` guarantees a `<model>_id` column (added if missing).
2. Every column named other than `id` with type `id`, or a `uuid` column ending in `_id`,
   or a column with a `foreign` modifier, becomes a `belongsTo` relationship unless one
   already exists for that column.

Many-to-many relationships automatically register pivot tables, and `morphedByMany`
registers polymorphic many-to-many tables.

### 6.3 Model `meta`

```yaml
meta:
  connection: mysql
  table: legacy_posts
  plural: Posts
  pivot: true
  extends: \App\Models\BaseModel
  traits: \App\Concerns\Sluggable, \App\Concerns\Searchable
  implements: \App\Contracts\Publishable
```

| Key | Effect |
| --- | --- |
| `connection` | Adds `$connection` to model/migration. |
| `table` | Overrides table name. |
| `plural` | Overrides plural relation name. |
| `pivot` | Sets parent to `Illuminate\Database\Eloquent\Relations\Pivot`, adds incrementing when keyed. |
| `extends` | Custom parent class. |
| `traits` | Comma-separated FQCNs. |
| `implements` | Comma-separated FQCNs. |

### 6.4 Controllers

```yaml
controllers:
  Post:
    index:
      query: all
      render: posts.index with:posts
    store:
      validate: title, content
      save: post
      redirect: posts.index
```

Special controller keys:

| Key | Meaning |
| --- | --- |
| `resource` | `web`/`true`: 7 web actions; `api`: 5 API actions; or a comma-separated subset (`index, show`, `api.store, api.show`). |
| `invokable` | `true`: generate `__invoke` that renders a view named after the model; or provide a statement map for `__invoke`. |
| `meta` | Class-level options (below). |
| any other key | An action method whose value is a map of statements. |

Controller `meta`:

| Key | Effect |
| --- | --- |
| `policies` | `true` → generate full policy and call `authorizeResource`; string list (`index, show, update`) → generate only mapped abilities and inline `Gate::authorize` calls. |
| `parent` | Sets the parent model for nested controllers; affects signatures, routes, queries. |
| `store` | Enables nested-store generation through a declared `hasMany` relation. |
| `extends` | Custom parent controller class. |
| `traits` | Comma-separated FQCNs. |
| `implements` | Comma-separated FQCNs. |

Nested namespaces work with `/` or `\`:

```yaml
controllers:
  Api/Product:
    resource: api
```

The class becomes `App\Http\Controllers\Api\ProductController`.

#### Resource expansion

`resource: web` expands to these action statement templates (also used as defaults):

| Action | Statements |
| --- | --- |
| `index` | `query: all:<plural>`, `render: <singular>.index with:<plural>` |
| `create` | `render: <singular>.create` |
| `store` | `validate: <singular>`, `save: <singular>`, `flash: <singular>.id`, `redirect: <plural>.index` |
| `show` | `render: <singular>.show with:<singular>` |
| `edit` | `render: <singular>.edit with:<singular>` |
| `update` | `validate: <singular>`, `update: <singular>`, `flash: <singular>.id`, `redirect: <plural>.index` |
| `destroy` | `delete: <singular>`, `redirect: <plural>.index` |
| `api.index` | `query: all:<plural>`, `resource: collection:<plural>` |
| `api.store` | `validate: <singular>`, `save: <singular>`, `resource: <singular>` |
| `api.show` | `resource: <singular>` |
| `api.update` | `validate: <singular>`, `update: <singular>`, `resource: <singular>` |
| `api.destroy` | `delete: <singular>`, `respond: 204` |

The controller's singular model name is derived from its prefix (class name minus
`Controller`). If all selected resource methods are `api.*`, the controller is marked
`isApiResource()` and routes go to `routes/api.php` using `Route::apiResource`.

### 6.5 Controller statements

Statement keys are processed in YAML order. A statement value follows the general form:

```
<subject> [with:field1,field2,...] [to:path] [view:view.name]
```

| Statement | Syntax | Generated behavior |
| --- | --- | --- |
| `render` | `render: view with:a,b` | `return view('view', ['a' => $a, 'b' => $b]);` |
| `inertia` | `inertia: Page/Name with:a,b` | `return Inertia::render('Page/Name', [...]);` plus a page file |
| `redirect` | `redirect: route.name [with:a,b]` | `return redirect()->route('route.name', [...]);`; for `show/edit/update/destroy` routes it auto-adds a model parameter |
| `respond` | `respond: 204` or `respond: variable` | `return response()->noContent();` or `return $variable;` |
| `send` | `send: ReviewPost to:post.author.email with:post` | `Mail::to($post->author->email)->send(new ReviewPost($post));` |
| `send` (Notification suffix) | `send: NewPostNotification to:user with:post` | `Notification::send($user, new NewPostNotification($post));` |
| `notify` | `notify: user NewPostNotification with:post` | `$user->notify(new NewPostNotification($post));` |
| `dispatch` | `dispatch: SyncMedia with:post` | `SyncMedia::dispatch($post);` |
| `fire` | `fire: NewPost with:post` | `NewPost::dispatch($post);` |
| `fire` (named event) | `fire: post.created with:post` | `event('post.created', [$post]);` |
| `validate` | `validate: title, content` | Type-hints a generated `StorePostRequest`/`UpdatePostRequest` and imports it |
| `save` | `save: post` | In `store`: `$post = Post::create($request->validated());` (or `all()`); otherwise `$post->save();` |
| `update` | `update: post` or `update: title, content` | `$post->update($request->validated());`, `$post->update([...])`, or `$post->update([]);` |
| `find` | `find: post.id` | `$post = Post::find($id);` (see quirks) |
| `delete` | `delete: post` / `delete: post.id` | `$post->delete();` or `Post::destroy($post->id);` |
| `flash` | `flash: post.title` | `$request->session()->flash('post.title', $post->title);` |
| `store` | `store: post.title` | `$request->session()->store('post.title', $post->title);` (emits the literal operation name; Laravel's standard method is `put`) |
| `query` | `query: all` / `all:posts` / `pluck:title` / `count` / `exists` / `where:status,active order:title` | Builds `$posts = Post::...` queries |
| `resource` | `resource: post`, `collection:posts`, `paginate:posts` | `return new PostResource(...)` or collection |

Duplicate statements are supported only for `dispatch`, `fire`, `send`, and `notify`, via
auto-suffixing or explicit suffixes: `fire-welcome`, `dispatch-1`, `send-receipt`.

#### `query` details

- `query: all` → `$plural = Model::all();`
- `query: paginate` → `$plural = Model::paginate();`
- `query: all:posts` / `query: all` in resource templates → same all-query (plural variable).
- `query: pluck:title` → `pluck('title')`, variable derived from field.
- `query: count` → `$model_count = Model::count();`
- `query: exists` → `Model::...->exists()`.
- Default `query: <clauses>` → `get()`.
- Clause syntax: `method:argument`, comma-separated at the top level. `where` and `order`
  map to `where('column', $arg)` and `orderBy('column')`; unknown methods are emitted as-is.

### 6.6 Seeders

```yaml
seeders: Post, Comment, User
```

For each name, generates `database/seeders/<Name>Seeder.php` calling
`<Model>::factory()->count(5)->create();`.

### 6.7 In-draft config

```yaml
config:
  namespace: App
  models_namespace: Models
  use_constraints: true
```

`ConfigLexer` merges this into `config('blueprint')` for the current run, **before** other
lexers/generators run.

### 6.8 Components (Livewire, unfinished)

```yaml
components:
  Counter:
    mount: count
    increment:
      update: count
```

`ComponentLexer` supports `mount:` (comma-separated property names) and default `render`
to `livewire.<kebab-name>`. It uses `StatementLexer`. However, as noted, neither
`ComponentLexer` nor `ComponentGenerator` is registered in this snapshot.

---

## 7. Lexers in detail

### 7.1 `ModelLexer`

- Iterates `tokens['models']` → `registry['models']`, and `tokens['cache']` →
  `registry['cache']`.
- `buildModel($name, $columns)`:
  1. Reads `meta` keys.
  2. Handles `id: false`.
  3. Handles `timestamps` / `timestampstz` / config default.
  4. Handles `softdeletes` / `softdeletestz`.
  5. Processes `relationships` (array of type → comma list). For `belongsTo`, it may
     rewrite the matching existing column definition into an `id:` foreign key.
  6. Processes `indexes` (`key => columns`).
  7. Adds default primary key when `id` was not specified and primary keys are enabled.
  8. Builds all remaining keys as `Column`s.
  9. Infers missing `belongsTo` relationships from columns.
- `buildColumn()` tokenizes the definition, recognizes the first data type token, an `id`
  special case, and modifiers. Unknown type defaults to `id` when `foreign` is present,
  else `string`.
- `parseColumn()` splits on whitespace but ignores whitespace inside quoted substrings.

### 7.2 `ControllerLexer`

- Builds `Controller` descriptors.
- Expands `resource` via `methodsForResource()` and `resourceTokens()`.
- Expands `invokable`.
- Processes `meta`:
  - `policies` → constructs `Policy` and registers it (both on controller and in the
    `policies` registry).
  - `parent` → `setModel()`.
  - `store` → `setStoreRelation()`.
  - `extends`, `traits`, `implements`.
- Runs `StatementLexer` on each action body.

### 7.3 `StatementLexer`

Maps statement name → descriptor class:

| Name | Descriptor |
| --- | --- |
| `dispatch` | `DispatchStatement` |
| `fire` | `FireStatement` |
| `flash`, `store` | `SessionStatement` |
| `inertia` | `InertiaStatement` |
| `notify` | `SendStatement` (`TYPE_NOTIFICATION_WITH_MODEL`) |
| `query` | `QueryStatement` |
| `redirect` | `RedirectStatement` |
| `render` | `RenderStatement` |
| `resource` | `ResourceStatement` |
| `respond` | `RespondStatement` |
| `save`, `delete`, `find` | `EloquentStatement` |
| `send` | `SendStatement` (`TYPE_MAIL` or `TYPE_NOTIFICATION_WITH_FACADE`) |
| `update` | `EloquentStatement` (reference or column list) |
| `validate` | `ValidateStatement` |
| `fire-*`, `dispatch-*`, `send-*`, `notify-*` | same as base statement |
| unknown | `null` (filtered out) |

Helpers parse `with:` lists with `,` separators (optional following whitespace). `send`
also extracts `to:` and `view:` tokens.

### 7.4 `SeederLexer`

Splits the seeders string on commas into a list.

### 7.5 `ConfigLexer`

Merges the draft `config` map into `config('blueprint')`. Returns an empty registry.

### 7.6 `ComponentLexer`

Builds `Component` descriptors, processes `mount`, injects a default `render`, and runs
`StatementLexer` per method. Not registered by default.

---

## 8. Generators in detail

### 8.1 Base classes

`AbstractClassGenerator`:

- Holds `Filesystem`, current `Tree`, and `$output`.
- `types()` returns `$this->types`.
- `getPath(Model)` → `<app_path>/<relative FQCN>.php`.
- `create($path, $content)` → creates directories and writes the file.
- `INDENT = '        '` (8 spaces).

`StatementGenerator` (extends `AbstractClassGenerator`):

- Builds event/job/mail/notification constructors.
- Honors `config('blueprint.property_promotion')`:
  - false: explicit `public $prop;` + `__construct($prop)` + assignments.
  - true: promoted `__construct(public $prop)` and no assignments.

### 8.2 Generator catalog

| Generator | `types()` | Writes | Notes |
| --- | --- | --- | --- |
| `ModelGenerator` | `models` | `app/Models/...` | Fillable/hidden/casts/relationships/traits/interfaces/PHPDoc. |
| `MigrationGenerator` | `migrations` | `database/migrations/*_create_*_table.php` | Columns, FKs, timestamps, soft deletes, indexes, pivot and polymorphic tables. |
| `FactoryGenerator` | `factories` | `database/factories/...` | Faker via `laravel-shift/faker-registry`; foreign factories; nullables. |
| `ControllerGenerator` | `controllers` | `app/Http/Controllers/...` | Builds methods/imports/return types, nested controllers, policies, store relations. |
| `RouteGenerator` | `routes` | appends `routes/web.php` or `routes/api.php` | May create `routes/api.php` and patch `bootstrap/app.php`. |
| `SeederGenerator` | `seeders` | `database/seeders/...` | Uses traced/context FQCN. |
| `PolicyGenerator` | `policies` | `app/Policies/...` | One stub per ability. |
| `PhpUnitTestGenerator` | `controllers`, `tests` | `tests/Feature/Http/Controllers/...Test.php` | PHPUnit attributes; optional AdditionalAssertions. |
| `PestTestGenerator` | `controllers`, `tests` | same path | Pest function syntax; selected via config. |
| `EventGenerator` | `controllers` | `app/Events/...` | Skips named events and existing files. |
| `JobGenerator` | `controllers` | `app/Jobs/...` | Skips existing files. |
| `MailGenerator` | `controllers` | `app/Mail/...` + `resources/views/emails/...` | Creates both mailable and view. |
| `NotificationGenerator` | `controllers` | `app/Notification/...` | Skips existing files. |
| `FormRequestGenerator` | `controllers`, `requests` | `app/Http/Requests/...` | Uses `Rules::fromColumn()`; supports nested store relations. |
| `ResourceGenerator` | `controllers`, `resources` | `app/Http/Resources/...` | Resource or ResourceCollection. |
| `ViewGenerator` | `controllers`, `views` | `resources/views/...` | Skips existing views. |
| `InertiaPageGenerator` | `[]` (always runs) | `resources/js/Pages/...` | Adapter auto-detected from `package.json`. |
| `ComponentGenerator` | `components` | `app/Livewire/...` + view | Not registered by default. |

**Implication of `types()`:** `--only` / `--skip` operate on these labels, not on config
keys. Passing `--only=controllers` runs the controller generator *and* every statement
generator plus test generators. Passing `--only=mail` runs nothing. Passing
`--only=models` runs only models.

### 8.3 Manifest format

Each generator returns:

```php
[
    'created' => [['Model', 'app/Models/Post.php'], ...],
    'updated' => [['Route', 'routes/web.php'], ...],
    'skipped' => [['View', 'resources/views/posts/index.blade.php'], ...],
]
```

`BuildCommand` renders these with Termwind. `Builder` reduces each action to its list of
paths and writes `.blueprint`.

### 8.4 Generated file path formulas

| Artifact | Path |
| --- | --- |
| Model / Controller / Policy | `<app_path>/<relative FQCN>.php` |
| Migration | `database/migrations/<Y_m_d_His>_create_<table>_table.php` |
| Factory | `database/factories/<subnamespace>/<Name>Factory.php` |
| Seeder | `database/seeders/<subnamespace>/<Name>Seeder.php` |
| Feature test | `tests/Feature/<relative FQCN>Test.php` |
| Form request | `<app_path>/Http/Requests/<controller subnamespace>/<Context><Method>Request.php` |
| Resource | `<app_path>/Http/Resources/<controller subnamespace>/<Name>.php` |
| Blade view | `resources/views/<dot.path>.blade.php` |
| Mailable | `<app_path>/Mail/<Name>.php` + `resources/views/emails/<kebab-name>.blade.php` |
| Job | `<app_path>/Jobs/<Name>.php` |
| Event | `<app_path>/Events/<Name>.php` |
| Notification | `<app_path>/Notification/<Name>.php` |
| Inertia page | `resources/js/Pages/<view>.<ext>` |
| Livewire component | `<app_path>/Livewire/<Name>.php` + `resources/views/livewire/<kebab>.blade.php` |

### 8.5 Model generation

- Always adds `HasFactory`.
- Adds `HasUlids` / `HasUuids` based on the primary key column type.
- `fillable` excludes `id`, `deleted_at`, `created_at`, `updated_at`, `remember_token`,
  `softdeletes`, `softdeletestz` unless `use_guarded` is true.
- `hidden` includes `password`, `remember_token`.
- `casts` derived from types:
  - `date` → `date`
  - `*datetime*` → `datetime`
  - `*timestamp*` → `timestamp`
  - `*integer*`, `id`, `foreign` → `integer`
  - `boolean`, `double`, `float` → same
  - `decimal` / `unsignedDecimal` → `decimal[:scale]`
  - `json` → `array`
- Relationship methods derive method names from references, pluralize `hasMany`-style
  relations, resolve FQCNs via the `Tree`, and add relation imports.
- Custom table/connection/timestamps/incrementing properties.
- Optional PHPDoc blocks and `@use HasFactory<...>`.

### 8.6 Migration generation

- `id` → `$table->id()` (`bigIncrements`).
- Foreign `id` → `foreignId()` / `foreignUlid()` / `foreignUuid()`.
- `unsignedDecimal` → `decimal(...)->unsigned()`.
- Integer + `unsigned` → `unsigned<Type>()`.
- `morphs`/`uuidMorphs` + `nullable` → `nullableMorphs`/`nullableUuidMorphs`.
- Modifier rendering:
  - `default:null`, booleans, and numeric defaults render unquoted.
  - Other modifier values render quoted.
  - `unsigned`/`nullable` are skipped if already encoded in the type.
- Foreign keys:
  - Explicit `foreign` modifier always creates a constraint.
  - `use_constraints` also constrains `*_id` id/uuid/ulid columns.
  - `onDelete`/`onUpdate` use config defaults (`cascade` by default) or inline overrides.
  - Generates `constrained()`, `constrained('table')`, or `constrained('table', 'column')`.
- `morphTo` relationships add `$table->morphs('<name>')`.
- Composite/custom indexes emitted from `indexes`.
- Timestamps/soft deletes appended with optional precision.
- Pivot tables and polymorphic many-to-many tables get their own migrations.
- Migration timestamps are sequential (subseconds then `addSecond()`).
- `--overwrite-migrations`: finds an existing matching migration, deletes duplicates,
  and reuses the original path.

### 8.7 Controller generation

- Imports `Illuminate\Http\Request`, custom parent if not already in the controller namespace.
- Adds policy constructor (`authorizeResource`) when configured.
- For `edit/update/show/destroy`, adds the model type-hint and import.
- For nested controllers, adds the parent model parameter.
- Statement-specific imports:
  - `Mail`, `Notification`
  - `Gate` for policy ability checks
  - jobs/events/requests/resources
  - `Inertia\Inertia`
- Validations replace the `Request` type-hint with the generated form request.
- Return types are inferred from the final statement:
  - Inertia → `Inertia\Response`
  - render → `Illuminate\View\View`
  - redirect → `Illuminate\Http\RedirectResponse`
  - resource → resource/resource-collection class
  - otherwise → `Illuminate\Http\Response`
- Nested (`meta.parent`) controllers rewrite queries/eloquent/resource calls to go through
  `$parent->relation()`.
- `meta.store` generates a transactional `createMany` block for the declared `hasMany`.
- `authorizeResource` generates a constructor; per-ability policies generate
  `Gate::authorize(...)` calls.

### 8.8 Routes

- API controllers → `routes/api.php` + `Route::apiResource`.
- Web controllers → `routes/web.php` + `Route::resource`.
- Custom/non-resource methods → `Route::get('<slug>/<kebab-method>', [Controller::class, 'method']);`
- `__invoke` → `Route::get('<slug>', Controller::class);`
- Slug is plural kebab-case prefix, or singular if `singular_routes`.
- Missing/extra resource methods are expressed with `->except()` or `->only()`.
- If an API route file is missing, it is created from `routes.api.stub` and
  `bootstrap/app.php` is patched to register it.

### 8.9 Tests

Both test generators:

- Import `Tests\TestCase`.
- Generate one test case per controller action.
- Set up local models, factories, fakes (`Mail`, `Notification`, `Queue`, `Event`).
- Build request data from model column types and Faker.
- Add `RefreshDatabase` when Eloquent operations require it.
- Add `WithFaker` when request data is generated.
- Add `AdditionalAssertions` for form-request assertions (requires
  `jasonmccreary/laravel-test-assertions`).
- Test names encode behavior bits: `saves`, `deletes`, `displays_view`, `redirects`,
  `responds_with`.

PHPUnit generates methods with `#[Test]` attributes. Pest uses `pest.test.*` stubs.

### 8.10 Validation rule translation (`Translators\Rules`)

Given a `Column`:

- `nullable` if modifier present, else `required`.
- String-ish types: `email` when name starts with `email`, otherwise `string`; adds
  `max:<length>` when a length attribute exists.
- `id` with attributes or `_id` name: `integer`, `exists:<table>,id`.
- Integer types: `integer`; unsigned adds `gt:0`.
- `json`: `json`.
- Decimal/double/float: `numeric`; unsigned adds `gt:0`; precision/scale produces
  `between:<min>,<max>`.
- `enum`/`set`: `in:<values>`.
- Date types: `date`.
- `unique` modifier: `unique:<table>,<column>`.

---

## 9. Statement descriptor reference

All statement classes live in `Blueprint\Models\Statements`. Most use `HasParameters`
(`data()`, `properties()`, `withProperties()`).

| Class | Key fields | Key methods |
| --- | --- | --- |
| `ValidateStatement` | `data` = field list | — |
| `SessionStatement` | `operation` (`flash`/`store`), `reference` | `output($properties, $livewire = false)` |
| `SendStatement` | `mail`, `to`, `type`, `view`, `subject`, `data` | `output()`, `isNotification()`, `view()`, `subject()` |
| `RespondStatement` | `status` (default 200), `content` | `output($properties)` |
| `ResourceStatement` | `reference`, `collection`, `paginate` | `name()`, `output()`, `generateCollectionClass()` |
| `RenderStatement` | `view`, `data` | `output()` |
| `RedirectStatement` | `route`, `data` | `output()` |
| `QueryStatement` | `operation`, `clauses`, `model` | `output($controller)` |
| `InertiaStatement` | `view`, `data` | `output()` |
| `FireStatement` | `event`, `data` | `isNamedEvent()`, `output()` |
| `EloquentStatement` | `operation`, `reference`, `columns` | `output($controllerPrefix, $context, $usingValidation)` |
| `DispatchStatement` | `job`, `data` | `output()` |

`SendStatement` types:

- `TYPE_MAIL`
- `TYPE_NOTIFICATION_WITH_FACADE`
- `TYPE_NOTIFICATION_WITH_MODEL`

---

## 10. Configuration reference (`config/blueprint.php`)

| Key | Default | Purpose |
| --- | --- | --- |
| `namespace` | `App` | Root application namespace. |
| `models_namespace` | `Models` | Models subnamespace; `null` puts models directly in root. |
| `controllers_namespace` | `Http\Controllers` | Controllers subnamespace. |
| `components_namespace` | `Livewire` | Livewire subnamespace. |
| `policy_namespace` | `Policies` | Policies subnamespace. |
| `app_path` | `app` | Root path for generated PHP. |
| `generate_phpdocs` | `false` | Add model PHPDoc property blocks / factory generics. |
| `use_constraints` | `false` | Add FK constraints for conventional `*_id` columns. |
| `on_delete` | `cascade` | Default ON DELETE action. |
| `on_update` | `cascade` | Default ON UPDATE action. |
| `fake_nullables` | `true` | Include nullable columns in factory definitions. |
| `use_guarded` | `false` | Generate `$guarded = []` instead of `$fillable`. |
| `types.primary` | `id` | Default primary key type; `false` disables automatic keys. |
| `types.timestamps` | `timestamp` | Default timestamps type; `false` disables. |
| `singular_routes` | `false` | Use singular kebab route slugs. |
| `property_promotion` | `false` | Use constructor property promotion for statements. |
| `generate_resource_collection_classes` | `true` | Generate `*Collection` classes vs. `Resource::collection()`. |
| `generators` | map of 17 generators | Generator classes to register. |

### Switching PHPUnit → Pest

```php
// config/blueprint.php
'test' => \Blueprint\Generators\PestTestGenerator::class,
```

---

## 11. Stubs

Stub files are plain text templates with `{{ placeholder }}` tokens. Published stubs
override package stubs.

Publish:

```sh
php artisan vendor:publish --tag=blueprint-stubs
# or
php artisan blueprint:stubs
```

Custom location: `stubs/blueprint/<stub-name>` relative to the app root.

Stub inventory:

```
constructor.stub
controller.authorize-resource.stub
controller.class.stub
controller.method.stub
draft.stub
event.stub
factory.stub
inertia.react.stub
inertia.svelte.stub
inertia.vue.stub
job.stub
livewire.class.stub
livewire.method.stub
livewire.view.stub
mail.stub
mail.view.stub
migration.stub
model.casts.stub
model.class.stub
model.connection.stub
model.fillable.stub
model.guarded.stub
model.hidden.stub
model.incrementing.stub
model.method.comment.stub
model.method.stub
model.table.stub
model.timestamps.stub
notification.stub
pest.test.case.stub
pest.test.class.stub
phpunit.test.case.stub
phpunit.test.class.stub
policy.class.stub
policy.method.create.stub
policy.method.delete.stub
policy.method.forceDelete.stub
policy.method.restore.stub
policy.method.update.stub
policy.method.view.stub
policy.method.viewAny.stub
request.stub
resource.stub
routes.api.stub
seeder.stub
view.stub
```

Note: `model.method.comment.stub` exists but `ModelGenerator` currently uses
`model.method.stub`.

---

## 12. Commands

| Command | Signature / options | Behavior |
| --- | --- | --- |
| `blueprint:build` | `{draft?} {--only=} {--skip=} {-m|--overwrite-migrations}` | Build from draft (`draft.yaml` or `draft.yml` default). |
| `blueprint:erase` | — | Delete files listed under `created` in `.blueprint`; warn about `updated`. Then runs `blueprint:trace`. |
| `blueprint:trace` | `{--path=*}` | Reflect existing models into `.blueprint` cache. |
| `blueprint:new` | `{--c|--config} {--s|--stubs}` | Create `draft.yaml`, optionally publish config/stubs, then trace. |
| `blueprint:init` | — | Alias for `blueprint:new`. |
| `blueprint:stubs` | — | Publish package stubs. |

`BuildCommand` output uses Termwind with `created` / `updated` / `deleted` / `skipped`
badges.

### `.blueprint`

Example:

```yaml
created:
  - app/Models/Post.php
  - database/migrations/2026_01_01_000000_create_posts_table.php
updated:
  - routes/web.php
models:
  Post:
    title: string:400
    content: longtext
```

It serves two roles:

1. Manifest for `blueprint:erase` and build history.
2. Model cache for cross-draft references.

---

## 13. Extension recipes

### 13.1 Add a new controller statement

1. Create `src/Models/Statements/YourStatement.php`.
   - Store parsed fields; implement `output(): string` returning PHP code.
2. Add a branch in `StatementLexer::analyze()` and a private `analyzeYour()` parser.
3. Handle it in `ControllerGenerator::buildMethods()`:
   - append `INDENT . $statement->output()`
   - add any imports.
4. If components should support it, handle it in `ComponentGenerator::buildMethods()` too.
5. Add test assertions in `PhpUnitTestGenerator` / `PestTestGenerator` if desired.
6. If it creates a standalone artifact, add a `Statements/*Generator.php` and register it
   in `config/blueprint.generators`.
7. Update `schema.json` under `definitions.controllerStatements`.
8. Add a stub if the statement outputs an artifact.

### 13.2 Add a new column type

1. Add the lowercase → Laravel method mapping in `ModelLexer::$dataTypes`.
2. Teach `MigrationGenerator` about any special rendering (e.g. unsigned, nullable morphs).
3. Add PHPDoc/cast handling in `ModelGenerator` (`phpDataType`, `castForColumn`).
4. Add validation mapping in `Translators\Rules`.
5. Add Faker mapping knowledge if the type needs special fake data (otherwise
   `laravel-shift/faker-registry` fallback applies).
6. Add reverse mapping in `Tracer::translations()`.
7. Update `schema.json` documentation strings if desired.
8. Add a stub/example test fixture.

### 13.3 Add or replace a generator

Implement:

```php
class MyGenerator extends \Blueprint\Generators\AbstractClassGenerator
    implements \Blueprint\Contracts\Generator
{
    protected array $types = ['my_type'];

    public function output(\Blueprint\Tree $tree): array
    {
        // write files via $this->filesystem / $this->create()
        $this->output['created'][] = ['MyType', $path];
        return $this->output;
    }
}
```

Register it by editing `config('blueprint.generators')` (key is arbitrary), or at runtime:

```php
app(\Blueprint\Blueprint::class)->registerGenerator(new MyGenerator(app('files')));
```

To replace a built-in:

```php
app(\Blueprint\Blueprint::class)->swapGenerator(
    \Blueprint\Generators\ModelGenerator::class,
    new MyModelGenerator(app('files'))
);
```

Remember that `--only` / `--skip` use the `types()` labels.

### 13.4 Add a lexer

```php
class MyLexer implements \Blueprint\Contracts\Lexer
{
    public function analyze(array $tokens): array
    {
        return ['my_things' => [...]];
    }
}
```

Register it before the first build. Because `Blueprint` is a singleton:

```php
app(\Blueprint\Blueprint::class)->registerLexer(new MyLexer());
```

Add a `Tree` accessor or have your generator read `$tree->toArray()['my_things']`.

### 13.5 Add a shorthand

```php
app(\Blueprint\Blueprint::class)->registerShorthand(
    'audited',
    fn (array $matches) => $matches[1] . 'created_by_id: id:user'
);
```

The callback receives `preg_replace_callback` matches; return the replacement line.

### 13.6 Customize output code

1. Publish stubs (`blueprint:stubs`).
2. Edit `stubs/blueprint/<name>.stub`.
3. Clear any cached stubs (they are memoized per process; a new command run is enough).

### 13.7 Add in-draft config support

`ConfigLexer` accepts arbitrary keys because it merges the whole map. Custom generators can
read `config('blueprint.my_key')`.

---

## 14. Gotchas / known limitations in this snapshot

1. **Livewire is not wired up.**
   `ComponentLexer` is not registered and `ComponentGenerator` is not in
   `config('blueprint.generators')`. `ComponentGenerator` also contains a leftover
   `dump($statement->operation());` debug call. Treat `components:` as experimental.

2. **`InertiaPageGenerator` has `types = []`.**
   It therefore always runs, regardless of `--only` / `--skip`.

3. **`--only` / `--skip` labels are generator `types()`, not config keys.**
   Events, jobs, mail, notifications, form requests, resources, and views are all gated
   behind the `controllers` type. To generate only controllers and their statements:
   `--only=controllers`. There is no `--only=events`.

4. **`find` with a dotted reference.**
   `EloquentStatement::output()` renders `Model::find($<lastSegment>)`; e.g.
   `find: post.id` → `Post::find($id)`. Route-model-bound methods also receive a
   `Post $post` parameter, so inspect generated code if you rely on `find` inside
   `show/edit/update/destroy`.

5. **`update` without validation or columns.**
   It renders `$model->update([]);` when no column list and no preceding `validate` exists.

6. **Nested controller `store` relations are unsupported.**
   `ControllerGenerator::buildStoreWithRelation()` throws if the controller has
   `meta.parent`. Aliases on `hasMany` references are rejected.

7. **`meta.store` requires a declared `hasMany`.**
   `ControllerGenerator`, `FormRequestGenerator`, and the test generator all validate this
   and throw `InvalidArgumentException` otherwise.

8. **Generated tests depend on `jasonmccreary/laravel-test-assertions`** when validation
   assertions are used. The README recommends installing it.

9. **Test suite is not in this snapshot.**
   `phpunit.xml` points at `./tests/Unit` and `./tests/Feature`, but no `tests/` directory
   is present here.

10. **`PhpUnitTestGenerator` may contain a latent call bug** at the mail/notification
    condition line (`$data()` instead of `$data`). Verify when modifying test generation.

11. **Method return-type inference uses the last statement.**
    If a method ends with a statement that does not determine a return type, the default
    `Illuminate\Http\Response` is used. If a method has no statements, the loop variable
    may be unset.

12. **YAML duplicate keys are only handled for `dispatch`, `fire`, `send`, `notify`.**
    Repeating other statement keys silently loses earlier values.

13. **`meta` ambiguity.**
    If you need an actual column named `meta`, give it a column-definition string; an array
    is interpreted as model metadata.

14. **`use_constraints` and custom pivot names.**
    Pivot table foreign key generation can consult the `Tree` for the related model's key
    type; unknown contexts fall back to `foreignId`.

15. **Config overrides are global to the run.**
    `ConfigLexer` mutates the runtime config for the current process; it does not persist.

---

## 15. Example drafts

The `examples/` directory contains complete, buildable drafts:

| File | Demonstrates |
| --- | --- |
| `01-blog-crud.yaml` | Full resource controller, validation, queries, views, tests. |
| `02-api-resource.yaml` | `resource: api`, API resources, pagination, `routes/api.php`. |
| `03-project-tracker.yaml` | UUID/ULID keys, soft deletes, enums, defaults, relationships, pivot. |
| `04-events-jobs-mail.yaml` | Validation, save, mail, dispatch job, fire event, flash, redirect. |

Minimal example:

```yaml
models:
  Post:
    title: string:400
    content: longtext
    published_at: nullable timestamp
    author_id: id:user

controllers:
  Post:
    index:
      query: all
      render: post.index with:posts
    store:
      validate: title, content, author_id
      save: post
      send: ReviewPost to:post.author.email with:post
      dispatch: SyncMedia with:post
      fire: NewPost with:post
      flash: post.title
      redirect: posts.index
```

---

## 16. How to reason about a change (checklist)

When asked to add/modify behavior, identify which layer owns it:

- **Parsing / grammar** → `Blueprint::parse`, `expandShorthands`, `transformDuplicatePropertyKeys`.
- **Draft interpretation** → the relevant `Lexers/*`.
- **Domain data shape** → `Models/*` (especially `Model`, `Controller`, `Column`).
- **Generated PHP text** → the relevant `Generators/*` or `stubs/*`.
- **Validation rules** → `Translators/Rules.php`.
- **Selection/filtering** → generator `types()` + `Blueprint::shouldGenerate`.
- **Runtime wiring** → `BlueprintServiceProvider` + `config/blueprint.php`.
- **Existing-model discovery** → `Tracer.php`.
- **Manifest/undo** → `Builder.php` + `EraseCommand.php`.
- **Editor/autocomplete contract** → `schema.json`.

Then run the relevant generator mentally against a small draft and confirm:

1. Which class receives the new data?
2. Which stub placeholder or inline builder emits the code?
3. Which imports are added?
4. Which `types()` label controls it?
5. Does it need a manifest entry?
6. Does it need schema/docs updates?

---

## 17. Glossary

| Term | Meaning |
| --- | --- |
| **Draft** | The YAML input file. |
| **Token array** | Raw parsed YAML before lexing. |
| **Lexer** | Converts raw tokens into registry fragments / descriptors. |
| **Registry** | Merged lexer output: models, controllers, policies, seeders, cache, components. |
| **Tree** | The registry object plus lookup helpers. |
| **Descriptor / Blueprint model** | `Blueprint\Models\*` object representing something to generate. |
| **Generator** | Writes files from a `Tree`. |
| **Manifest** | `created` / `updated` / `skipped` / `deleted` lists returned by generators. |
| **Cache** | Existing model definitions in `.blueprint`, used for cross-draft references. |
| **Shorthand** | Bare-word YAML line expanded before parsing. |
| **Statement** | A controller/component action instruction (`render`, `save`, `dispatch`, ...). |
| **Resource expansion** | Turning `resource: web|api` into default action statements. |
| **Traced model** | A model discovered by `blueprint:trace` and stored in `.blueprint`. |

---

## 18. Quick reference: statement → classes involved

| Statement | Lexer output | Controller code | Extra generator |
| --- | --- | --- | --- |
| `render` | `RenderStatement` | `view()` + imports | `ViewGenerator` |
| `inertia` | `InertiaStatement` | `Inertia::render()` | `InertiaPageGenerator` |
| `redirect` | `RedirectStatement` | `redirect()->route()` | — |
| `respond` | `RespondStatement` | `response()->noContent()` / return | — |
| `send` | `SendStatement` (mail) | `Mail::to()->send()` | `MailGenerator` |
| `send` (Notification) | `SendStatement` (facade) | `Notification::send()` | `NotificationGenerator` |
| `notify` | `SendStatement` (model) | `$model->notify()` | `NotificationGenerator` |
| `dispatch` | `DispatchStatement` | `Job::dispatch()` | `JobGenerator` |
| `fire` | `FireStatement` | `Event::dispatch()` / `event()` | `EventGenerator` |
| `validate` | `ValidateStatement` | form-request type-hint | `FormRequestGenerator` |
| `save`/`update`/`find`/`delete` | `EloquentStatement` | Eloquent calls | — |
| `query` | `QueryStatement` | Eloquent query builder | — |
| `resource` | `ResourceStatement` | resource return | `ResourceGenerator` |
| `flash`/`store` | `SessionStatement` | `$request->session()` | — |

---

*End of documentation.*
