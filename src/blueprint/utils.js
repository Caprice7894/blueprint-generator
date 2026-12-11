import {
  API_ACTIONS,
  WEB_ACTIONS,
} from './constants'

let sequence = 0

export function uid(prefix = 'id') {
  sequence += 1
  return `${prefix}-${Date.now().toString(36)}-${sequence}`
}

export function lowerFirst(value = '') {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : ''
}

export function upperFirst(value = '') {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : ''
}

export function lastSegment(value = '') {
  const normalized = String(value).trim()
  if (!normalized) return ''
  return normalized.split(/[\\/]/).filter(Boolean).pop() || ''
}

const IRREGULAR_PLURALS = {
  person: 'people',
  child: 'children',
  man: 'men',
  woman: 'women',
  mouse: 'mice',
  goose: 'geese',
  foot: 'feet',
  tooth: 'teeth',
  analysis: 'analyses',
  datum: 'data',
  medium: 'media',
}

const IRREGULAR_SINGULARS = Object.fromEntries(
  Object.entries(IRREGULAR_PLURALS).map(([singular, plural]) => [plural, singular]),
)

export function pluralize(word = '') {
  if (!word) return ''
  const lower = word.toLowerCase()
  if (IRREGULAR_PLURALS[lower]) {
    return matchCase(word, IRREGULAR_PLURALS[lower])
  }
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`
  return `${word}s`
}

export function singularize(word = '') {
  if (!word) return ''
  const lower = word.toLowerCase()
  if (IRREGULAR_SINGULARS[lower]) {
    return matchCase(word, IRREGULAR_SINGULARS[lower])
  }
  if (/ies$/i.test(word)) return `${word.slice(0, -3)}y`
  if (/(ses|xes|zes|ches|shes)$/i.test(word)) return word.slice(0, -2)
  if (/s$/i.test(word) && !/ss$/i.test(word)) return word.slice(0, -1)
  return word
}

function matchCase(source, replacement) {
  if (source === source.toUpperCase()) return replacement.toUpperCase()
  if (source[0] === source[0].toUpperCase()) return upperFirst(replacement)
  return replacement
}

/** Model name derived from a controller name/prefix (class minus Controller). */
export function controllerModelName(controllerName = '') {
  const segment = lastSegment(controllerName)
  return upperFirst(singularize(segment.replace(/Controller$/i, '')))
}

/**
 * Default statement bodies Blueprint expands from `resource: web|api`.
 * Kept in sync with ControllerLexer::resourceTokens().
 */
export function defaultActionStatements(action, controllerName = '') {
  const model = controllerModelName(controllerName) || 'Model'
  const singular = lowerFirst(model)
  const plural = lowerFirst(pluralize(model))

  switch (action) {
    case 'index':
      return [
        ['query', `all:${plural}`],
        ['render', `${plural}.index with:${plural}`],
      ]
    case 'create':
      return [['render', `${singular}.create`]]
    case 'store':
      return [
        ['validate', singular],
        ['save', singular],
        ['flash', `${singular}.id`],
        ['redirect', `${plural}.index`],
      ]
    case 'show':
      return [['render', `${singular}.show with:${singular}`]]
    case 'edit':
      return [['render', `${singular}.edit with:${singular}`]]
    case 'update':
      return [
        ['validate', singular],
        ['update', singular],
        ['flash', `${singular}.id`],
        ['redirect', `${plural}.index`],
      ]
    case 'destroy':
      return [
        ['delete', singular],
        ['redirect', `${plural}.index`],
      ]
    case 'api.index':
      return [
        ['query', `all:${plural}`],
        ['resource', `collection:${plural}`],
      ]
    case 'api.store':
      return [
        ['validate', singular],
        ['save', singular],
        ['resource', singular],
      ]
    case 'api.show':
      return [['resource', singular]]
    case 'api.update':
      return [
        ['validate', singular],
        ['update', singular],
        ['resource', singular],
      ]
    case 'api.destroy':
      return [
        ['delete', singular],
        ['respond', '204'],
      ]
    default:
      return []
  }
}

export function defaultInvokeStatements(controllerName = '') {
  const model = controllerModelName(controllerName) || 'Model'
  return [['render', lowerFirst(model)]]
}

export function actionsForKind(kind) {
  return kind === 'api' ? API_ACTIONS : WEB_ACTIONS
}

export function buildActionState(kind, previous = {}) {
  // Keep statements from the other resource kind so switching web ↔ api and
  // back does not silently discard overrides the user already wrote.
  const actions = { ...previous }
  for (const action of actionsForKind(kind)) {
    actions[action] = previous[action]
      ? { ...previous[action] }
      : { enabled: true, statements: [] }
  }
  return actions
}

export function createColumn(overrides = {}) {
  return {
    id: uid('col'),
    name: '',
    type: 'string',
    attributes: '',
    nullable: false,
    unique: false,
    index: false,
    unsigned: false,
    primary: false,
    useCurrent: false,
    default: '',
    ...overrides,
  }
}

export function createRelationship(overrides = {}) {
  return {
    id: uid('rel'),
    type: 'belongsTo',
    target: '',
    ...overrides,
  }
}

export function createStatement(overrides = {}) {
  return {
    id: uid('stmt'),
    type: 'query',
    value: '',
    to: '',
    with: '',
    secondary: '',
    ...overrides,
  }
}

export function createCustomAction(overrides = {}) {
  return {
    id: uid('action'),
    name: '',
    statements: [],
    ...overrides,
  }
}

export function createModelData(overrides = {}) {
  return {
    name: 'Model',
    primaryKey: 'default',
    timestamps: true,
    softDeletes: false,
    seeder: false,
    columns: [],
    relationships: [],
    ...overrides,
    meta: {
      table: '',
      connection: '',
      plural: '',
      pivot: false,
      extends: '',
      traits: '',
      implements: '',
      ...(overrides.meta || {}),
    },
  }
}

export function createControllerData(overrides = {}) {
  const kind = overrides.kind || 'web'
  return {
    name: 'Model',
    policies: false,
    parent: '',
    store: '',
    extends: '',
    traits: '',
    implements: '',
    modelId: null,
    ...overrides,
    kind,
    actions: buildActionState(kind, overrides.actions),
    customActions: overrides.customActions || [],
    invokeStatements: overrides.invokeStatements || [],
  }
}

/** Short type preview used by canvas nodes. */
export function columnPreview(column) {
  const type = column.type || 'string'
  const attrs = String(column.attributes || '').trim()
  const parts = [`${type}${attrs ? `:${attrs}` : ''}`]
  if (column.nullable) parts.push('nullable')
  if (column.unique) parts.push('unique')
  if (column.primary) parts.push('primary')
  if (column.default !== '' && column.default !== undefined) parts.push(`=${column.default}`)
  return parts.join(' ')
}

export function referenceModelName(reference = '') {
  const first = String(reference).split(':')[0].trim()
  return lastSegment(first)
}

export function renameReference(reference = '', previousName, nextName) {
  if (!reference || !previousName || previousName === nextName) return reference
  return String(reference)
    .split(':')
    .map((segment) => {
      const parts = segment.split('\\')
      if (parts[parts.length - 1] === previousName) {
        parts[parts.length - 1] = nextName
        return parts.join('\\')
      }
      return segment
    })
    .join(':')
}

export function uniqueName(base, nodes, type) {
  const used = new Set(
    nodes.filter((node) => node.type === type).map((node) => node.data.name),
  )
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}${index}`)) index += 1
  return `${base}${index}`
}

export function safeFilename(value) {
  const normalized = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized || 'projects'
}
