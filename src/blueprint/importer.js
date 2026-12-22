import { parse as parseYaml } from 'yaml'
import {
  API_ACTIONS,
  COLUMN_TYPE_GROUPS,
  RELATIONSHIP_TYPES,
  STATEMENT_SPECS,
  WEB_ACTIONS,
} from './constants'
import {
  createColumn,
  createControllerData,
  createModelData,
  createRelationship,
  createStatement,
  controllerModelName,
  uid,
  upperFirst,
} from './utils'
import { applyLayout, readLayout } from './layout'
import { parseNamespacedName } from './groups'

const MODEL_SPECIAL_KEYS = new Set([
  'id',
  'timestamps',
  'timestampstz',
  'softdeletes',
  'softdeletestz',
  'relationships',
  'indexes',
  'meta',
])

const COLUMN_MODIFIERS = new Set([
  'autoincrement',
  'charset',
  'collation',
  'default',
  'nullable',
  'unsigned',
  'usecurrent',
  'usecurrentonupdate',
  'always',
  'unique',
  'index',
  'primary',
  'foreign',
  'ondelete',
  'onupdate',
  'comment',
])

const BOOLEAN_MODIFIERS = {
  nullable: 'nullable',
  unique: 'unique',
  index: 'index',
  unsigned: 'unsigned',
  primary: 'primary',
  usecurrent: 'useCurrent',
}

const RELATIONSHIP_LOOKUP = new Map(
  RELATIONSHIP_TYPES.map((relationship) => [relationship.value.toLowerCase(), relationship.value]),
)

const TYPE_LOOKUP = new Map()
const TYPE_ALIASES = {
  int: 'integer',
  bigint: 'bigInteger',
  mediumint: 'mediumInteger',
  smallint: 'smallInteger',
  tinyint: 'tinyInteger',
  boolean: 'boolean',
}

for (const group of COLUMN_TYPE_GROUPS) {
  for (const type of group.types) TYPE_LOOKUP.set(type.toLowerCase(), type)
}
for (const [alias, type] of Object.entries(TYPE_ALIASES)) {
  if (!TYPE_LOOKUP.has(alias)) TYPE_LOOKUP.set(alias, type)
}

function unquote(value = '') {
  const text = String(value).trim()
  if (text.length > 1) {
    const first = text[0]
    const last = text[text.length - 1]
    if ((first === '"' || first === "'") && first === last) return text.slice(1, -1)
  }
  return text
}

/** Mirrors Blueprint::expandShorthands so imported drafts may use bare keywords. */
export function expandShorthands(content) {
  return content
    .replace(
      /^(\s+)(id|timestamps(Tz)?|softDeletes(Tz)?)(: true)?$/gim,
      (_, indent, key) => `${indent}${key.toLowerCase()}: ${key}`,
    )
    .replace(/^(\s+)resource$/gim, '$1resource: web')
    .replace(/^(\s+)invokable$/gim, '$1invokable: true')
    .replace(/^(\s+)(ulid|uuid)(: true)?$/gim, '$1id: $2 primary')
}

function lowerKeyMap(object) {
  const map = new Map()
  if (!object || typeof object !== 'object' || Array.isArray(object)) return map
  for (const [key, value] of Object.entries(object)) {
    map.set(String(key).toLowerCase(), { key, value })
  }
  return map
}

function tokenize(definition) {
  const tokens = []
  let current = ''
  let quote = null

  for (const char of String(definition)) {
    if (quote) {
      if (char === quote) quote = null
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }

  if (current) tokens.push(current)
  return tokens
}

function parseColumn(name, rawDefinition, warnings, context) {
  const definition = rawDefinition == null ? '' : String(rawDefinition).trim()
  const column = createColumn({ name })
  const extras = []
  let type = ''
  let attributes = ''

  for (const token of tokenize(definition)) {
    const separator = token.indexOf(':')
    const tokenName = (separator === -1 ? token : token.slice(0, separator)).toLowerCase()
    const tokenValue = separator === -1 ? '' : token.slice(separator + 1)

    if (tokenName === 'id') {
      type = 'id'
      attributes = unquote(tokenValue)
      continue
    }

    const canonicalType = TYPE_LOOKUP.get(tokenName)
    if (canonicalType) {
      type = canonicalType
      attributes = unquote(tokenValue)
      continue
    }

    if (COLUMN_MODIFIERS.has(tokenName)) {
      const flag = BOOLEAN_MODIFIERS[tokenName]
      if (flag) {
        column[flag] = true
      } else if (tokenName === 'default') {
        column.default = unquote(tokenValue)
      } else {
        extras.push(token)
      }
      continue
    }

    extras.push(token)
    warnings.push(`${context}: column "${name}" uses unsupported token "${token}".`)
  }

  if (!type) {
    type = extras.some((token) => /^foreign(:|$)/i.test(token)) ? 'id' : 'string'
  }

  column.type = type
  column.attributes = attributes
  column.extras = extras.join(' ')
  return column
}

function splitOptions(value) {
  const tokens = tokenize(value)
  const subject = []
  let to = ''
  let withValue = ''
  let view = ''

  for (const token of tokens) {
    const match = token.match(/^(with|to|view):(.*)$/i)
    if (!match) {
      subject.push(token)
      continue
    }
    if (match[1].toLowerCase() === 'to') to = match[2]
    if (match[1].toLowerCase() === 'with') withValue = match[2]
    if (match[1].toLowerCase() === 'view') view = match[2]
  }

  return { subject, to, withValue, view }
}

function parseStatement(type, rawValue, warnings, context) {
  const text = rawValue == null ? '' : String(rawValue).trim()
  const statement = createStatement({ type })
  if (!text) return statement

  const { subject, to, withValue, view } = splitOptions(text)
  const spec = STATEMENT_SPECS[type]

  if (type === 'notify') {
    statement.value = subject[0] || ''
    statement.secondary = subject.slice(1).join(' ')
  } else {
    statement.value = subject.join(' ')
  }

  if (to) {
    if (spec?.to) statement.to = to
    else warnings.push(`${context}: "${type}" does not support to:, dropping "${to}".`)
  }
  if (withValue) {
    if (spec?.with) statement.with = withValue
    else warnings.push(`${context}: "${type}" does not support with:, dropping "${withValue}".`)
  }
  if (view) {
    warnings.push(`${context}: "${type}" view: option is not supported yet, dropping "${view}".`)
  }

  return statement
}

function parseStatements(body, warnings, context) {
  const statements = []
  if (body == null) return statements
  if (typeof body !== 'object' || Array.isArray(body)) {
    warnings.push(`${context}: expected a statement map but found ${typeof body}.`)
    return statements
  }

  for (const [rawKey, rawValue] of Object.entries(body)) {
    const base = String(rawKey).split('-')[0]
    if (!STATEMENT_SPECS[base]) {
      warnings.push(`${context}: statement "${rawKey}" is not supported and was skipped.`)
      continue
    }
    statements.push(parseStatement(base, rawValue, warnings, context))
  }

  return statements
}

function resourceState(kind, enabled) {
  const actions = kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  return Object.fromEntries(
    actions.map((action) => [action, { enabled: enabled.has(action), statements: [] }]),
  )
}

function parseResourceValue(value, warnings, context) {
  if (value === true) return { kind: 'web', enabled: new Set(WEB_ACTIONS) }
  if (value == null || value === false) return null

  const text = String(value).trim().toLowerCase()
  if (text === 'web' || text === 'true') return { kind: 'web', enabled: new Set(WEB_ACTIONS) }
  if (text === 'api') return { kind: 'api', enabled: new Set(API_ACTIONS) }

  const parts = text.split(',').map((part) => part.trim()).filter(Boolean)
  const apiParts = parts.filter((part) => part.startsWith('api.'))
  const webParts = parts.filter((part) => !part.startsWith('api.'))

  if (apiParts.length && webParts.length) {
    warnings.push(
      `${context}: mixed web and api resource methods are not supported by the editor; using the web set.`,
    )
  }

  const kind = apiParts.length && !webParts.length ? 'api' : 'web'
  const available = kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  const enabled = new Set()

  for (const part of parts) {
    const action = available.find((candidate) => candidate.toLowerCase() === part)
    if (action) enabled.add(action)
    else warnings.push(`${context}: unknown resource action "${part}".`)
  }

  return { kind, enabled }
}

function parseControllerMeta(meta, warnings, context) {
  const result = {
    policies: false,
    parent: '',
    store: '',
    extends: '',
    traits: '',
    implements: '',
  }
  if (meta == null) return result
  if (typeof meta !== 'object' || Array.isArray(meta)) {
    warnings.push(`${context}: meta must be a map.`)
    return result
  }

  const keys = lowerKeyMap(meta)
  const policies = keys.get('policies')?.value
  if (policies === true) {
    result.policies = true
  } else if (typeof policies === 'string') {
    result.policies = true
    warnings.push(
      `${context}: partial policies ("${policies}") are not modeled; generating the full policy instead.`,
    )
  }

  result.parent = String(keys.get('parent')?.value ?? '').trim()
  result.store = String(keys.get('store')?.value ?? '').trim()
  result.extends = String(keys.get('extends')?.value ?? '').trim()
  result.traits = arrayToString(keys.get('traits')?.value)
  result.implements = arrayToString(keys.get('implements')?.value)
  return result
}

function arrayToString(value) {
  if (value == null) return ''
  if (Array.isArray(value)) return value.map(String).join(', ')
  return String(value).trim()
}

function parseModelMeta(meta, warnings, context) {
  const result = {
    connection: '',
    table: '',
    plural: '',
    pivot: false,
    extends: '',
    traits: '',
    implements: '',
  }
  if (meta == null) return result
  if (typeof meta !== 'object' || Array.isArray(meta)) {
    warnings.push(`${context}: meta must be a map.`)
    return result
  }

  const keys = lowerKeyMap(meta)
  result.connection = String(keys.get('connection')?.value ?? '').trim()
  result.table = String(keys.get('table')?.value ?? '').trim()
  result.plural = String(keys.get('plural')?.value ?? '').trim()
  result.pivot = Boolean(keys.get('pivot')?.value)
  result.extends = String(keys.get('extends')?.value ?? '').trim()
  result.traits = arrayToString(keys.get('traits')?.value)
  result.implements = arrayToString(keys.get('implements')?.value)
  return result
}

function buildModel(name, rawDefinition, seederNames, warnings, sourceKey = name) {
  const context = `Model "${sourceKey}"`
  if (rawDefinition != null && (typeof rawDefinition !== 'object' || Array.isArray(rawDefinition))) {
    warnings.push(`${context}: expected a map of columns.`)
    return null
  }

  const definition = rawDefinition || {}
  const keys = lowerKeyMap(definition)

  let primaryKey = 'default'
  const idEntry = keys.get('id')
  if (idEntry) {
    if (idEntry.value === false) primaryKey = 'none'
    else if (typeof idEntry.value === 'string') {
      const idText = idEntry.value.toLowerCase()
      if (idText.includes('uuid')) primaryKey = 'uuid'
      else if (idText.includes('ulid')) primaryKey = 'ulid'
      else if (idText.includes('increments')) primaryKey = 'increments'
    }
  }

  let timestamps = true
  const timestampsEntry = keys.get('timestamps')
  if (timestampsEntry && timestampsEntry.value === false) timestamps = false
  if (keys.has('timestampstz')) {
    warnings.push(`${context}: timestampsTz is imported as regular timestamps.`)
  }

  const softDeletes = keys.has('softdeletes') || keys.has('softdeletestz')
  if (keys.has('softdeletestz')) {
    warnings.push(`${context}: softDeletesTz is imported as regular soft deletes.`)
  }

  const columns = []
  for (const [key, value] of Object.entries(definition)) {
    if (MODEL_SPECIAL_KEYS.has(key.toLowerCase())) continue
    if (value == null) {
      warnings.push(`${context}: column "${key}" has no definition and was skipped.`)
      continue
    }
    columns.push(parseColumn(key, value, warnings, context))
  }

  const relationships = []
  const relationshipEntry = keys.get('relationships')
  if (relationshipEntry) {
    const rawRelationships = relationshipEntry.value
    if (rawRelationships == null) {
      // Empty relationships map — nothing to import.
    } else if (typeof rawRelationships !== 'object' || Array.isArray(rawRelationships)) {
      warnings.push(`${context}: relationships must be a map.`)
    } else {
      for (const [rawType, rawTargets] of Object.entries(rawRelationships)) {
        const type = RELATIONSHIP_LOOKUP.get(rawType.toLowerCase())
        if (!type) {
          warnings.push(`${context}: unsupported relationship type "${rawType}".`)
          continue
        }
        const targets = Array.isArray(rawTargets)
          ? rawTargets.map(String).join(',')
          : String(rawTargets ?? '')
        for (const target of targets.split(',')) {
          const trimmed = target.trim()
          if (!trimmed) continue
          relationships.push(createRelationship({ type, target: trimmed }))
        }
      }
    }
  }

  if (keys.has('indexes')) {
    warnings.push(`${context}: indexes are not modeled by the editor and were skipped.`)
  }

  return createModelData({
    name,
    primaryKey,
    timestamps,
    softDeletes,
    seeder: seederNames.has(sourceKey) || seederNames.has(name),
    columns,
    relationships,
    meta: parseModelMeta(keys.get('meta')?.value, warnings, context),
  })
}

function buildController(name, rawDefinition, modelsById, warnings) {
  const context = `Controller "${name}"`
  if (rawDefinition != null && (typeof rawDefinition !== 'object' || Array.isArray(rawDefinition))) {
    warnings.push(`${context}: expected a map of actions.`)
    return null
  }

  const definition = rawDefinition || {}
  const meta = parseControllerMeta(
    lowerKeyMap(definition).get('meta')?.value,
    warnings,
    context,
  )
  const base = {
    name,
    ...meta,
    modelId: modelsById.get(controllerModelName(name)?.toLowerCase()) || null,
  }

  const resourceEntry = lowerKeyMap(definition).get('resource')
  const invokableEntry = lowerKeyMap(definition).get('invokable')

  const extraEntries = Object.entries(definition).filter(
    ([key]) => !['resource', 'invokable', 'meta'].includes(key.toLowerCase()),
  )

  if (resourceEntry) {
    const parsed = parseResourceValue(resourceEntry.value, warnings, context)
    if (!parsed) return null

    const actions = resourceState(parsed.kind, parsed.enabled)
    const available = parsed.kind === 'api' ? API_ACTIONS : WEB_ACTIONS

    for (const [rawKey, rawBody] of extraEntries) {
      const key = rawKey.toLowerCase().replace(/^api\./, '')
      const action = available.find((candidate) => candidate.replace(/^api\./, '') === key)
      if (!action) {
        warnings.push(`${context}: extra action "${rawKey}" cannot be combined with a resource in the editor and was skipped.`)
        continue
      }
      actions[action] = {
        enabled: true,
        statements: parseStatements(rawBody, warnings, `${context} → ${rawKey}`),
      }
    }

    if (invokableEntry) {
      warnings.push(`${context}: resource and invokable are combined in the draft; the invokable was skipped.`)
    }

    return createControllerData({
      ...base,
      kind: parsed.kind,
      actions,
    })
  }

  if (invokableEntry) {
    const raw = invokableEntry.value
    const statements =
      raw === true || raw == null
        ? []
        : parseStatements(raw, warnings, `${context} → __invoke`)

    for (const [rawKey] of extraEntries) {
      warnings.push(`${context}: action "${rawKey}" cannot be combined with invokable and was skipped.`)
    }

    return createControllerData({
      ...base,
      kind: 'invokable',
      invokeStatements: statements,
    })
  }

  if (extraEntries.length) {
    const invokeEntry = extraEntries.find(([key]) => key.toLowerCase() === '__invoke')
    if (invokeEntry) {
      const statements = parseStatements(
        invokeEntry[1],
        warnings,
        `${context} → __invoke`,
      )
      return createControllerData({
        ...base,
        kind: 'invokable',
        invokeStatements: statements,
      })
    }

    const customActions = []
    for (const [method, body] of extraEntries) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(method)) {
        warnings.push(`${context}: "${method}" is not a valid method name and was skipped.`)
        continue
      }
      customActions.push({
        id: uid('action'),
        name: method,
        statements: parseStatements(body, warnings, `${context} → ${method}`),
      })
    }

    if (!customActions.length) return null
    return createControllerData({ ...base, kind: 'custom', customActions })
  }

  warnings.push(`${context}: no resource, invokable or methods found.`)
  return null
}

function parseSeeders(value) {
  if (value == null) return new Set()
  const names = Array.isArray(value)
    ? value.map(String)
    : String(value).split(',')
  const set = new Set()
  for (const name of names) {
    const trimmed = name.trim()
    if (trimmed) set.add(trimmed)
  }
  return set
}

function readProjectName(content) {
  const header = content
    .split(/\r?\n/)
    .find((line) => /^#\s*.*\bdraft\b/i.test(line))
  if (!header) return null
  const match = header.match(/\bdraft\b[^-\n]*-\s*(.+)$/i)
  return match ? match[1].trim() : null
}

function layoutPositions(modelCount, controllerCount) {
  const modelsPerColumn = 3
  const models = []
  for (let index = 0; index < modelCount; index += 1) {
    models.push({
      x: 60 + Math.floor(index / modelsPerColumn) * 330,
      y: 40 + (index % modelsPerColumn) * 260,
    })
  }

  const controllerX =
    60 + Math.max(1, Math.ceil(modelCount / modelsPerColumn)) * 330
  const controllers = []
  for (let index = 0; index < controllerCount; index += 1) {
    controllers.push({ x: controllerX, y: 40 + index * 190 })
  }

  return { models, controllers }
}

/**
 * Parse a Blueprint draft.yaml into React Flow nodes.
 * Throws when the document is not valid YAML; returns warnings for constructs the
 * editor cannot represent.
 */
export function importDraft(content) {
  if (!content || !content.trim()) {
    throw new Error('Paste a draft.yaml file or choose one to import.')
  }

  let document
  try {
    document = parseYaml(expandShorthands(content))
  } catch (error) {
    throw new Error(`Invalid YAML: ${error.message}`, { cause: error })
  }

  if (document == null) throw new Error('The draft is empty.')
  if (typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('A draft must be a YAML map with models or controllers.')
  }

  const warnings = []
  const seederNames = parseSeeders(document.seeders)

  const modelDefinitions =
    document.models && typeof document.models === 'object' && !Array.isArray(document.models)
      ? document.models
      : {}
  if (document.models && typeof document.models !== 'object') {
    warnings.push('models must be a map and was ignored.')
  }

  const controllerDefinitions =
    document.controllers &&
    typeof document.controllers === 'object' &&
    !Array.isArray(document.controllers)
      ? document.controllers
      : {}
  if (document.controllers && typeof document.controllers !== 'object') {
    warnings.push('controllers must be a map and was ignored.')
  }

  const modelEntries = Object.entries(modelDefinitions)
  const controllerEntries = Object.entries(controllerDefinitions)

  if (!modelEntries.length && !controllerEntries.length) {
    throw new Error('No models or controllers were found in the draft.')
  }

  const positions = layoutPositions(modelEntries.length, controllerEntries.length)
  const nodes = []
  const modelsById = new Map()

  modelEntries.forEach(([rawName, definition], index) => {
    const { classPath, name } = parseNamespacedName(rawName)
    const data = buildModel(name, definition, seederNames, warnings, rawName)
    if (!data) return
    if (classPath) {
      // A namespace in the YAML model key reconstructs the group model class.
      data.group = classPath
      data.groupClass = classPath
      data.groupId = `import:${classPath}`
    }
    const node = {
      id: uid('model'),
      type: 'model',
      position: positions.models[index],
      data,
    }
    nodes.push(node)
    modelsById.set(rawName.toLowerCase(), node.id)
    if (!modelsById.has(name.toLowerCase())) modelsById.set(name.toLowerCase(), node.id)
  })

  controllerEntries.forEach(([name, definition], index) => {
    const data = buildController(name, definition, modelsById, warnings)
    if (!data) return
    nodes.push({
      id: uid('controller'),
      type: 'controller',
      position: positions.controllers[index],
      data,
    })
  })

  for (const key of Object.keys(document)) {
    if (['models', 'controllers', 'seeders'].includes(key.toLowerCase())) continue
    const message = `Top-level section "${key}" is not supported by the editor and was ignored.`
    if (!warnings.includes(message)) warnings.push(message)
  }

  if (!nodes.length) {
    throw new Error('Nothing could be imported from this draft.')
  }

  const projectName = readProjectName(content)
  const layout = readLayout(content)
  if (layout?.error) warnings.push(layout.error)

  return {
    nodes: applyLayout(nodes, layout?.positions, layout?.groups),
    warnings,
    projectName: projectName ? upperFirst(projectName) : null,
  }
}
