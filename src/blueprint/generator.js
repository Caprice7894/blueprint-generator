import {
  API_ACTIONS,
  CONTROLLER_KINDS,
  RELATIONSHIP_TYPES,
  STATEMENT_SPECS,
  WEB_ACTIONS,
} from './constants'
import { controllerModelName, referenceModelName } from './utils'
import { encodeLayout } from './layout'
import {
  groupClassOf,
  groupNameOf,
  groupsFromNodes,
  isValidGroupClass,
  modelYamlName,
} from './groups'

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_./\\-]*$/
const RESERVED_WORDS = /^(true|false|null|yes|no|on|off|~|y|n)$/i

function yamlKey(value) {
  const key = String(value ?? '').trim()
  if (!key || !KEY_PATTERN.test(key) || RESERVED_WORDS.test(key)) {
    return JSON.stringify(key)
  }
  return key
}

/** Keep plain scalars readable; quote only when YAML would otherwise break. */
function yamlPlain(value) {
  const text = String(value ?? '')
  if (text === '') return '""'
  if (/[\n\r\t]/.test(text)) return JSON.stringify(text)
  if (/^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(text)) return JSON.stringify(text)
  if (/:\s|:$| #/.test(text)) return JSON.stringify(text)
  return text
}

function inlineDefault(value) {
  let text = String(value ?? '').trim()
  if (text === '') return null
  text = text.replace(/^(['"])([\s\S]*)\1$/, '$2')
  if (/^(true|false|null)$/i.test(text)) return text.toLowerCase()
  if (/^[-+]?\d+(\.\d+)?$/.test(text)) return text
  if (/[\s#:'"[\]{}]/.test(text)) {
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  }
  return text
}

export function columnDefinition(column) {
  const type = String(column.type || 'string').trim() || 'string'
  const attributes = String(column.attributes || '').trim()
  let definition = attributes ? `${type}:${attributes}` : type

  if (column.useCurrent) definition += ' useCurrent'

  const defaultValue = inlineDefault(column.default)
  if (defaultValue !== null) definition += ` default:${defaultValue}`
  if (column.nullable) definition += ' nullable'
  if (column.unsigned) definition += ' unsigned'
  if (column.unique) definition += ' unique'
  if (column.index) definition += ' index'
  if (column.primary) definition += ' primary'

  const comment = String(column.comment || '').trim()
  if (comment) {
    definition += ` comment:${/[\s#:'"]/.test(comment) ? JSON.stringify(comment) : comment}`
  }

  // Preserve raw clauses imported from a draft (foreign:, onDelete:, charset:, …)
  // that the visual editor has no dedicated control for.
  const extras = String(column.extras || '').trim()
  if (extras) definition += ` ${extras}`

  return definition
}

export function composeStatement(statement) {
  const spec = STATEMENT_SPECS[statement.type]
  if (!spec) return ''

  const value = String(statement.value || '').trim()
  if (!value) return ''

  if (statement.type === 'notify') {
    const notification = String(statement.secondary || '').trim()
    if (!notification) return ''
    let output = `${value} ${notification}`
    const withValue = String(statement.with || '').trim()
    if (withValue) output += ` with:${withValue}`
    return output
  }

  let output = value
  const toValue = String(statement.to || '').trim()
  if (spec.to && toValue) output += ` to:${toValue}`
  const withValue = String(statement.with || '').trim()
  if (spec.with && withValue) output += ` with:${withValue}`
  return output
}

export function previewStatement(statement) {
  const value = composeStatement(statement)
  return value ? `${statement.type}: ${value}` : ''
}

export function serializeStatements(statements = []) {
  const lines = []
  const counts = new Map()

  for (const statement of statements) {
    const spec = STATEMENT_SPECS[statement.type]
    if (!spec) continue

    const value = composeStatement(statement)
    if (!value) continue

    const seen = counts.get(statement.type) || 0
    counts.set(statement.type, seen + 1)

    if (seen > 0 && !['dispatch', 'fire', 'send', 'notify'].includes(statement.type)) {
      continue
    }

    const key = seen === 0 ? statement.type : `${statement.type}-${seen + 1}`
    lines.push(`${key}: ${yamlPlain(value)}`)
  }

  return lines
}

function buildMetaLines(meta = {}) {
  const entries = []
  if (meta.connection) entries.push(['connection', meta.connection])
  if (meta.table) entries.push(['table', meta.table])
  if (meta.plural) entries.push(['plural', meta.plural])
  if (meta.pivot) entries.push(['pivot', 'true'])
  if (meta.extends) entries.push(['extends', meta.extends])
  if (meta.traits) entries.push(['traits', meta.traits])
  if (meta.implements) entries.push(['implements', meta.implements])

  if (!entries.length) return []
  return ['meta:', ...entries.map(([key, value]) => `  ${key}: ${yamlPlain(value)}`)]
}

function buildModelBody(model) {
  const lines = []

  if (model.primaryKey === 'none') {
    lines.push('id: false')
  } else if (model.primaryKey === 'uuid') {
    lines.push('id: uuid primary')
  } else if (model.primaryKey === 'ulid') {
    lines.push('id: ulid primary')
  } else if (model.primaryKey === 'increments') {
    lines.push('id: increments primary')
  }

  const seenColumns = new Set()
  for (const column of model.columns || []) {
    const name = String(column.name || '').trim()
    if (!name || seenColumns.has(name)) continue
    seenColumns.add(name)
    lines.push(`${yamlKey(name)}: ${columnDefinition(column)}`)
  }

  if (model.softDeletes) lines.push('softDeletes: true')
  if (model.timestamps === false) lines.push('timestamps: false')

  const groups = new Map(RELATIONSHIP_TYPES.map((relationship) => [relationship.value, []]))
  for (const relationship of model.relationships || []) {
    const target = String(relationship.target || '').trim()
    if (!target) continue
    const type = groups.has(relationship.type) ? relationship.type : 'belongsTo'
    const values = groups.get(type)
    if (!values.includes(target)) values.push(target)
  }

  const relationshipLines = []
  for (const relationship of RELATIONSHIP_TYPES) {
    const targets = groups.get(relationship.value)
    if (targets && targets.length) {
      relationshipLines.push(`${relationship.value}: ${yamlPlain(targets.join(', '))}`)
    }
  }

  if (relationshipLines.length) {
    lines.push('relationships:')
    lines.push(...relationshipLines.map((line) => `  ${line}`))
  }

  lines.push(...buildMetaLines(model.meta))

  // A model with no body would parse as null, which ModelLexer cannot read.
  if (!lines.length) lines.push('timestamps: true')

  return lines
}

function buildResourceControllerBody(controller) {
  const available = controller.kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  const enabled = available.filter((action) => controller.actions?.[action]?.enabled !== false)
  if (!enabled.length) return null

  const body = []
  const allEnabled = enabled.length === available.length
  const resourceValue = allEnabled ? controller.kind : enabled.join(', ')
  body.push(`resource: ${yamlPlain(resourceValue)}`)

  for (const action of enabled) {
    const statements = controller.actions?.[action]?.statements || []
    const lines = serializeStatements(statements)
    if (!lines.length) continue

    // ControllerLexer merges explicit methods over the resource defaults and
    // strips the `api.` prefix when expanding API resource tokens.
    const method = action.replace(/^api\./, '')
    body.push(`${method}:`)
    body.push(...lines.map((line) => `  ${line}`))
  }

  if (controller.policies) {
    body.push('meta:')
    body.push(`  policies: true`)
  }

  return body
}

function buildControllerMeta(controller, body, alreadyHasMeta) {
  const entries = []
  if (controller.policies && !alreadyHasMeta) entries.push(['policies', 'true'])
  if (controller.parent) entries.push(['parent', controller.parent])
  if (controller.store) entries.push(['store', controller.store])
  if (controller.extends) entries.push(['extends', controller.extends])
  if (controller.traits) entries.push(['traits', controller.traits])
  if (controller.implements) entries.push(['implements', controller.implements])

  if (!entries.length) return
  if (alreadyHasMeta) {
    body.push(...entries.map(([key, value]) => `  ${key}: ${yamlPlain(value)}`))
    return
  }
  body.push('meta:')
  body.push(...entries.map(([key, value]) => `  ${key}: ${yamlPlain(value)}`))
}

function buildControllerBody(controller) {
  let body

  if (controller.kind === 'web' || controller.kind === 'api') {
    body = buildResourceControllerBody(controller)
    if (!body) return null
    buildControllerMeta(controller, body, controller.policies)
    return body
  }

  if (controller.kind === 'invokable') {
    body = []
    const statements = serializeStatements(controller.invokeStatements)
    if (statements.length) {
      body.push('invokable:')
      body.push(...statements.map((line) => `  ${line}`))
    } else {
      body.push('invokable: true')
    }
    buildControllerMeta(controller, body, false)
    return body
  }

  if (controller.kind === 'custom') {
    body = []
    for (const action of controller.customActions || []) {
      const name = String(action.name || '').trim()
      if (!name) continue
      const statements = serializeStatements(action.statements)
      if (!statements.length) continue
      body.push(`${name}:`)
      body.push(...statements.map((line) => `  ${line}`))
    }
    if (!body.length) return null
    buildControllerMeta(controller, body, false)
    return body
  }

  return null
}

export function generateYaml(nodes, projectName = '') {
  const modelNodes = nodes.filter((node) => node.type === 'model')
  const controllerNodes = nodes.filter((node) => node.type === 'controller')

  const header = [
    `# Laravel Blueprint draft${projectName ? ` - ${String(projectName).replace(/\s+/g, ' ').trim()}` : ''}`,
    '# Generated with Blueprint Studio. Build with: php artisan blueprint:build',
  ]

  const lines = [...header]
  const seenModels = new Set()
  const modelLines = []

  for (const node of modelNodes) {
    const name = String(node.data.name || '').trim()
    const effectiveName = modelYamlName(node)
    if (!name || !effectiveName || seenModels.has(effectiveName)) continue
    seenModels.add(effectiveName)
    modelLines.push(`  ${yamlKey(effectiveName)}:`)
    modelLines.push(...buildModelBody(node.data).map((line) => `    ${line}`))
  }

  if (modelLines.length) {
    lines.push('', 'models:')
    lines.push(...modelLines)
  }

  const seenControllers = new Set()
  const controllerLines = []

  for (const node of controllerNodes) {
    const name = String(node.data.name || '').trim()
    if (!name || seenControllers.has(name)) continue
    const body = buildControllerBody(node.data)
    if (!body) continue
    seenControllers.add(name)
    controllerLines.push(`  ${yamlKey(name)}:`)
    controllerLines.push(...body.map((line) => `    ${line}`))
  }

  if (controllerLines.length) {
    lines.push('', 'controllers:')
    lines.push(...controllerLines)
  }

  const seeders = modelNodes
    .filter((node) => node.data.seeder)
    .map((node) => modelYamlName(node))
    .filter(Boolean)

  if (seeders.length) {
    lines.push('', `seeders: ${yamlPlain(seeders.join(', '))}`)
  }

  const layout = encodeLayout(nodes)
  if (layout) lines.push('', layout)

  return `${lines.join('\n')}\n`
}

function addStatementIssues(statements, context, nodeId, push) {
  const seen = new Set()
  for (const statement of statements || []) {
    const spec = STATEMENT_SPECS[statement.type]
    if (!spec) {
      push('error', `${context}: unknown statement "${statement.type}".`, nodeId)
      continue
    }

    const value = composeStatement(statement)
    if (!value) {
      if (statement.type === 'notify') {
        push('warning', `${context}: notify needs a variable and a notification class.`, nodeId)
      } else {
        push('warning', `${context}: "${statement.type}" has no value and will be skipped.`, nodeId)
      }
    }

    if (!['dispatch', 'fire', 'send', 'notify'].includes(statement.type)) {
      if (seen.has(statement.type)) {
        push(
          'warning',
          `${context}: duplicate "${statement.type}" statements — only the first one is generated.`,
          nodeId,
        )
      }
      seen.add(statement.type)
    }
  }
}

export function collectIssues(nodes) {
  const issues = []
  const keys = new Set()

  const push = (level, message, nodeId = null) => {
    const key = `${level}:${nodeId || 'canvas'}:${message}`
    if (keys.has(key)) return
    keys.add(key)
    issues.push({ id: key, level, message, nodeId })
  }

  const models = nodes.filter((node) => node.type === 'model')
  const controllers = nodes.filter((node) => node.type === 'controller')
  const modelNames = new Map()
  const baseModelNames = new Map()
  const definedModelNames = new Set()
  const controllerNames = new Map()
  const validModelName = /^[A-Za-z_][A-Za-z0-9_]*$/
  const validControllerName = /^[A-Za-z_][A-Za-z0-9_]*(?:[/\\][A-Za-z_][A-Za-z0-9_]*)*$/

  for (const group of groupsFromNodes(nodes)) {
    const explicitClass = group.classPath
    if (explicitClass && !isValidGroupClass(explicitClass)) {
      push(
        'error',
        `Group "${group.name}" has an invalid model class name "${explicitClass}".`,
        group.nodeIds[0] || null,
      )
    }
  }

  for (const node of models) {
    const name = String(node.data.name || '').trim()
    const effectiveName = modelYamlName(node)
    if (name && validModelName.test(name)) {
      definedModelNames.add(name)
      if (effectiveName) definedModelNames.add(effectiveName)
    }
  }

  for (const node of models) {
    const name = String(node.data.name || '').trim()
    const effectiveName = modelYamlName(node)
    const groupName = groupNameOf(node)
    const explicitClass = groupClassOf(node)
    if (groupName && explicitClass && !isValidGroupClass(explicitClass)) {
      push(
        'error',
        `Model "${name || 'untitled'}": group class name "${explicitClass}" is not a valid PHP namespace.`,
        node.id,
      )
    }
    if (!name) {
      push('error', 'A model is missing its name.', node.id)
    } else if (!validModelName.test(name)) {
      push('error', `Model "${name}" is not a valid class name.`, node.id)
    } else if (modelNames.has(effectiveName)) {
      push(
        'error',
        `Duplicate model "${effectiveName}" — only the first one is generated.`,
        node.id,
      )
    } else {
      modelNames.set(effectiveName, node.id)
      if (baseModelNames.has(name)) {
        const previous = baseModelNames.get(name)
        if (previous !== effectiveName) {
          push(
            'warning',
            `Model "${name}" is also declared as "${previous}". Blueprint resolves relationships by basename, so use a fully qualified target when it is ambiguous.`,
            node.id,
          )
        }
      } else {
        baseModelNames.set(name, effectiveName)
      }
    }

    const columnNames = new Set()
    for (const column of node.data.columns || []) {
      const columnName = String(column.name || '').trim()
      if (!columnName) {
        push('warning', `Model "${name || 'untitled'}": a column without a name will be skipped.`, node.id)
        continue
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(columnName)) {
        push('warning', `Model "${name || 'untitled'}": column "${columnName}" may not be a valid identifier.`, node.id)
      }
      if (columnNames.has(columnName)) {
        push(
          'warning',
          `Model "${name || 'untitled'}": duplicate column "${columnName}" — only the first one is generated.`,
          node.id,
        )
      }
      columnNames.add(columnName)
    }

    for (const relationship of node.data.relationships || []) {
      const target = String(relationship.target || '').trim()
      if (!target) {
        push('warning', `Model "${name || 'untitled'}": a relationship without a target will be skipped.`, node.id)
        continue
      }
      const targetName = referenceModelName(target)
      if (relationship.type !== 'morphTo' && targetName && !definedModelNames.has(targetName)) {
        push(
          'warning',
          `Model "${name || 'untitled'}": relationship target "${targetName}" is not on the canvas (fine if it is traced or defined elsewhere).`,
          node.id,
        )
      }
    }
  }

  for (const node of controllers) {
    const name = String(node.data.name || '').trim()
    if (!name) {
      push('error', 'A controller is missing its name.', node.id)
      continue
    }
    if (!validControllerName.test(name)) {
      push('error', `Controller "${name}" is not a valid class/namespace name.`, node.id)
    } else if (controllerNames.has(name)) {
      push('error', `Duplicate controller "${name}" — only the first one is generated.`, node.id)
    } else {
      controllerNames.set(name, node.id)
    }

    const kindLabel =
      CONTROLLER_KINDS.find((kind) => kind.value === node.data.kind)?.label || node.data.kind

    if (node.data.kind === 'web' || node.data.kind === 'api') {
      const actions = node.data.kind === 'api' ? API_ACTIONS : WEB_ACTIONS
      const enabled = actions.filter((action) => node.data.actions?.[action]?.enabled !== false)
      if (!enabled.length) {
        push('error', `Controller "${name}": select at least one resource action.`, node.id)
      }
      for (const action of enabled) {
        addStatementIssues(
          node.data.actions?.[action]?.statements || [],
          `Controller "${name}" → ${action}`,
          node.id,
          push,
        )
      }
    } else if (node.data.kind === 'invokable') {
      addStatementIssues(
        node.data.invokeStatements || [],
        `Controller "${name}" → __invoke`,
        node.id,
        push,
      )
    } else if (node.data.kind === 'custom') {
      const usedMethods = new Set()
      for (const action of node.data.customActions || []) {
        const method = String(action.name || '').trim()
        if (!method) {
          push('warning', `Controller "${name}": a custom action without a name will be skipped.`, node.id)
          continue
        }
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(method)) {
          push('error', `Controller "${name}": "${method}" is not a valid method name.`, node.id)
        }
        if (usedMethods.has(method)) {
          push('warning', `Controller "${name}": duplicate method "${method}".`, node.id)
        }
        usedMethods.add(method)
        if (!(action.statements || []).length) {
          push('warning', `Controller "${name}" → ${method}: add at least one statement.`, node.id)
        }
        addStatementIssues(action.statements || [], `Controller "${name}" → ${method}`, node.id, push)
      }
      if (!(node.data.customActions || []).length) {
        push('warning', `Controller "${name}" (${kindLabel}): add a method to generate anything.`, node.id)
      }
    }

    if (node.data.store && !node.data.modelId) {
      push('warning', `Controller "${name}": meta.store works best when the controller is linked to a model.`, node.id)
    }
  }

  const expectedModel = (controller) => controllerModelName(controller.data.name)
  for (const node of controllers) {
    const expected = expectedModel(node)
    if (
      expected &&
      (node.data.kind === 'web' || node.data.kind === 'api') &&
      !definedModelNames.has(expected)
    ) {
      push(
        'warning',
        `Controller "${node.data.name}" expects a model named "${expected}" — add it or link a traced model.`,
        node.id,
      )
    }
  }

  return issues
}

export function summarizeIssues(issues) {
  return {
    errors: issues.filter((issue) => issue.level === 'error').length,
    warnings: issues.filter((issue) => issue.level === 'warning').length,
  }
}
