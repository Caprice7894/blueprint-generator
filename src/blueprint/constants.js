// Domain knowledge derived from AI_DOCUMENTATION.md (Laravel Blueprint draft DSL).

export const DEFAULT_PROJECT_NAME = 'My Laravel App'

export const PRIMARY_KEY_OPTIONS = [
  { value: 'default', label: 'Default bigIncrements id' },
  { value: 'increments', label: 'increments primary' },
  { value: 'uuid', label: 'uuid primary' },
  { value: 'ulid', label: 'ulid primary' },
  { value: 'none', label: 'No primary key' },
]

export const COLUMN_TYPE_GROUPS = [
  {
    label: 'Keys',
    types: [
      'id',
      'uuid',
      'ulid',
      'increments',
      'bigIncrements',
      'mediumIncrements',
      'smallIncrements',
      'tinyIncrements',
    ],
  },
  {
    label: 'Text',
    types: ['string', 'char', 'text', 'mediumText', 'longText', 'fullText'],
  },
  {
    label: 'Numbers',
    types: [
      'integer',
      'bigInteger',
      'mediumInteger',
      'smallInteger',
      'tinyInteger',
      'unsignedInteger',
      'unsignedBigInteger',
      'unsignedMediumInteger',
      'unsignedSmallInteger',
      'unsignedTinyInteger',
      'decimal',
      'unsignedDecimal',
      'float',
      'double',
      'year',
    ],
  },
  {
    label: 'Date & time',
    types: ['date', 'dateTime', 'dateTimeTz', 'timestamp', 'timestampTz', 'time', 'timeTz'],
  },
  {
    label: 'Spatial',
    types: [
      'geography',
      'geometry',
      'geometryCollection',
      'lineString',
      'multiLineString',
      'multiPoint',
      'multiPolygon',
      'point',
      'polygon',
    ],
  },
  {
    label: 'Other',
    types: [
      'boolean',
      'enum',
      'set',
      'json',
      'jsonb',
      'binary',
      'ipAddress',
      'macAddress',
      'rememberToken',
      'morphs',
      'uuidMorphs',
      'nullableMorphs',
      'nullableUuidMorphs',
      'nullableTimestamps',
      'timestamps',
      'timestampsTz',
      'softDeletes',
      'softDeletesTz',
    ],
  },
]

export const COLUMN_TYPE_META = {
  id: { attrsLabel: 'Referenced model', attrsPlaceholder: 'user' },
  string: { attrsLabel: 'Length', attrsPlaceholder: '255' },
  char: { attrsLabel: 'Length', attrsPlaceholder: '36' },
  decimal: { attrsLabel: 'Precision, scale', attrsPlaceholder: '8,2' },
  unsignedDecimal: { attrsLabel: 'Precision, scale', attrsPlaceholder: '8,2' },
  float: { attrsLabel: 'Total, places', attrsPlaceholder: '8,2' },
  double: { attrsLabel: 'Total, places', attrsPlaceholder: '8,2' },
  enum: { attrsLabel: 'Values', attrsPlaceholder: 'draft,published,archived' },
  set: { attrsLabel: 'Values', attrsPlaceholder: 'one,two,three' },
}

export const RELATIONSHIP_TYPES = [
  {
    value: 'belongsTo',
    label: 'belongsTo',
    color: '#38bdf8',
    hint: 'User or User:author',
    description: 'Adds the parent relation and a user_id column.',
  },
  {
    value: 'hasOne',
    label: 'hasOne',
    color: '#34d399',
    hint: 'Profile',
    description: 'One related model owned by this model.',
  },
  {
    value: 'hasMany',
    label: 'hasMany',
    color: '#34d399',
    hint: 'Post, Comment',
    description: 'Many related models owned by this model.',
  },
  {
    value: 'belongsToMany',
    label: 'belongsToMany',
    color: '#a78bfa',
    hint: 'Tag or Tag:&PostTag',
    description: 'Creates a pivot migration automatically.',
  },
  {
    value: 'morphTo',
    label: 'morphTo',
    color: '#f472b6',
    hint: 'Commentable',
    description: 'Polymorphic parent.',
  },
  {
    value: 'morphMany',
    label: 'morphMany',
    color: '#f472b6',
    hint: 'Comment',
    description: 'Polymorphic children.',
  },
  {
    value: 'morphOne',
    label: 'morphOne',
    color: '#f472b6',
    hint: 'Image',
    description: 'Single polymorphic child.',
  },
  {
    value: 'morphToMany',
    label: 'morphToMany',
    color: '#c084fc',
    hint: 'Tag',
    description: 'Polymorphic many-to-many.',
  },
  {
    value: 'morphedByMany',
    label: 'morphedByMany',
    color: '#c084fc',
    hint: 'Post',
    description: 'Inverse polymorphic many-to-many.',
  },
  {
    value: 'hasOneThrough',
    label: 'hasOneThrough',
    color: '#fbbf24',
    hint: 'Owner:Car',
    description: 'Target:Intermediate through reference.',
  },
  {
    value: 'hasManyThrough',
    label: 'hasManyThrough',
    color: '#fbbf24',
    hint: 'Deployment:Environment',
    description: 'Target:Intermediate through reference.',
  },
]

export const RELATIONSHIP_MAP = Object.fromEntries(
  RELATIONSHIP_TYPES.map((relationship) => [relationship.value, relationship]),
)

export const WEB_ACTIONS = ['index', 'create', 'store', 'show', 'edit', 'update', 'destroy']
export const API_ACTIONS = ['api.index', 'api.store', 'api.show', 'api.update', 'api.destroy']

export const ACTION_LABELS = {
  index: 'index',
  create: 'create',
  store: 'store',
  show: 'show',
  edit: 'edit',
  update: 'update',
  destroy: 'destroy',
  'api.index': 'api.index',
  'api.store': 'api.store',
  'api.show': 'api.show',
  'api.update': 'api.update',
  'api.destroy': 'api.destroy',
}

export const CONTROLLER_KINDS = [
  { value: 'web', label: 'Web resource', hint: 'resource: web' },
  { value: 'api', label: 'API resource', hint: 'resource: api' },
  { value: 'invokable', label: 'Invokable', hint: 'invokable: true' },
  { value: 'custom', label: 'Custom actions', hint: 'methods + statements' },
]

export const STATEMENT_SPECS = {
  query: {
    label: 'query',
    valueLabel: 'Query',
    placeholder: 'all | paginate | pluck:title | where:status,active order:title',
  },
  render: {
    label: 'render',
    valueLabel: 'View',
    placeholder: 'posts.index',
    with: true,
  },
  inertia: {
    label: 'inertia',
    valueLabel: 'Page',
    placeholder: 'Posts/Index',
    with: true,
  },
  redirect: {
    label: 'redirect',
    valueLabel: 'Route',
    placeholder: 'posts.index',
    with: true,
  },
  respond: {
    label: 'respond',
    valueLabel: 'Status or variable',
    placeholder: '204',
  },
  validate: {
    label: 'validate',
    valueLabel: 'Fields',
    placeholder: 'title, content, author_id',
  },
  find: {
    label: 'find',
    valueLabel: 'Reference',
    placeholder: 'post.id',
  },
  save: {
    label: 'save',
    valueLabel: 'Variable',
    placeholder: 'post',
  },
  update: {
    label: 'update',
    valueLabel: 'Reference or fields',
    placeholder: 'post',
  },
  delete: {
    label: 'delete',
    valueLabel: 'Reference',
    placeholder: 'post',
  },
  flash: {
    label: 'flash',
    valueLabel: 'Session path',
    placeholder: 'post.title',
  },
  store: {
    label: 'store',
    valueLabel: 'Session path',
    placeholder: 'post.title',
  },
  resource: {
    label: 'resource',
    valueLabel: 'Resource',
    placeholder: 'post | collection:posts',
  },
  dispatch: {
    label: 'dispatch',
    valueLabel: 'Job class',
    placeholder: 'SyncMedia',
    with: true,
  },
  fire: {
    label: 'fire',
    valueLabel: 'Event class or name',
    placeholder: 'NewPost or post.created',
    with: true,
  },
  send: {
    label: 'send',
    valueLabel: 'Mailable or Notification',
    placeholder: 'ReviewPost',
    to: true,
    with: true,
  },
  notify: {
    label: 'notify',
    valueLabel: 'Variable',
    placeholder: 'user',
    secondaryLabel: 'Notification class',
    secondaryPlaceholder: 'NewPostNotification',
    with: true,
  },
}

export const STATEMENT_TYPE_ORDER = [
  'query',
  'render',
  'inertia',
  'redirect',
  'respond',
  'validate',
  'find',
  'save',
  'update',
  'delete',
  'flash',
  'store',
  'resource',
  'dispatch',
  'fire',
  'send',
  'notify',
]

export const REPEATABLE_STATEMENTS = new Set(['dispatch', 'fire', 'send', 'notify'])

export const STORAGE_KEY = 'blueprint-studio:workspace:v1'

export const GENERATED_ARTIFACTS = [
  'Eloquent models',
  'Migrations',
  'Factories',
  'Seeders',
  'Controllers',
  'Routes',
  'Form requests',
  'API resources',
  'Policies',
  'Feature tests',
]
