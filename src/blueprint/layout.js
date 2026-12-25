// Canvas layout metadata embedded in draft.yaml as comments.
//
// The Blueprint sections already hold every model, controller, column and
// relationship. Coordinates are not part of the Blueprint DSL, so they travel in
// an ignored comment block. Opening the exported file restores the canvas exactly
// and normal YAML/Blueprint tooling keeps working.
//
// v2 adds explicit group metadata (stable id, display name, model class path).
// v1 blocks produced by older Studio builds are still read and applied.

import {
  groupClassOf,
  groupIdOf,
  groupNameOf,
  modelYamlName,
} from './groups'

const MARKER = '# @blueprint-studio-layout'
const END_MARKER = '# @blueprint-studio-layout-end'
const VERSION = 2
const SUPPORTED_VERSIONS = new Set([1, 2])

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new TextDecoder().decode(bytes)
}

function round(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : 0
}

function layoutName(node) {
  if (node?.type === 'model') return modelYamlName(node)
  return String(node?.data?.name || '').trim()
}

function layoutKey(node) {
  const name = layoutName(node)
  return name ? `${node.type}:${name}` : ''
}

/** Build the comment block that stores node positions and groups, keyed by type and effective name. */
export function encodeLayout(nodes) {
  const positions = {}
  const groups = {}

  for (const node of nodes || []) {
    const key = layoutKey(node)
    if (!key) continue

    positions[key] = [round(node.position?.x), round(node.position?.y)]

    const group = groupNameOf(node)
    if (group) {
      groups[key] = {
        name: group,
        ...(groupClassOf(node) ? { classPath: groupClassOf(node) } : {}),
        ...(groupIdOf(node) ? { id: groupIdOf(node) } : {}),
      }
    }
  }

  if (!Object.keys(positions).length) return ''

  const payload = toBase64Url(
    JSON.stringify({
      v: VERSION,
      positions,
      ...(Object.keys(groups).length ? { groups } : {}),
    }),
  )
  const chunks = payload.match(/.{1,92}/g) || []
  return [
    '# Blueprint Studio canvas layout (safe to keep; Blueprint ignores comments).',
    `${MARKER} v${VERSION}`,
    ...chunks.map((chunk) => `# ${chunk}`),
    END_MARKER,
  ].join('\n')
}

/** Read the layout comment block. Returns null when absent or malformed. */
export function readLayout(content) {
  const lines = String(content || '').split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim().startsWith(`${MARKER} `))
  if (start === -1) return null

  const payload = []
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (line === END_MARKER) break
    if (!line.startsWith('#')) return { error: 'Invalid canvas layout metadata was ignored.' }
    payload.push(line.replace(/^#\s?/, ''))
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payload.join('')))
    if (
      !SUPPORTED_VERSIONS.has(parsed?.v) ||
      !parsed.positions ||
      typeof parsed.positions !== 'object'
    ) {
      return { error: 'Unsupported canvas layout metadata was ignored.' }
    }
    return {
      version: parsed.v,
      positions: parsed.positions,
      groups:
        parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : null,
    }
  } catch {
    return { error: 'Invalid canvas layout metadata was ignored.' }
  }
}

function normalizeGroupEntry(entry) {
  if (typeof entry === 'string') {
    const name = entry.trim()
    return name ? { name, classPath: '', id: '' } : null
  }
  if (!entry || typeof entry !== 'object') return null
  const name = String(entry.name || entry.group || '').trim()
  if (!name) return null
  return {
    name,
    classPath: typeof entry.classPath === 'string' ? entry.classPath.trim() : '',
    id: typeof entry.id === 'string' ? entry.id.trim() : '',
  }
}

/** Apply stored positions and groups to freshly imported nodes, matching type and effective name. */
export function applyLayout(nodes, positions = {}, groups = null) {
  if (!positions && !groups) return nodes
  return (nodes || []).map((node) => {
    const name = String(node?.data?.name || '').trim()
    const effectiveKey = layoutKey(node)
    const plainKey = `${node.type}:${name}`
    const point = positions?.[effectiveKey] || positions?.[plainKey]
    const rawGroup = groups?.[effectiveKey] ?? groups?.[plainKey]

    let next = node
    if (Array.isArray(point) && point.length >= 2) {
      const x = Number(point[0])
      const y = Number(point[1])
      if (Number.isFinite(x) && Number.isFinite(y)) {
        next = { ...next, position: { x, y } }
      }
    }

    const group = normalizeGroupEntry(rawGroup)
    if (group) {
      const data = { ...next.data, group: group.name }
      if (group.classPath) data.groupClass = group.classPath
      else delete data.groupClass
      if (group.id) data.groupId = group.id
      else delete data.groupId
      next = { ...next, data }
    }

    return next
  })
}
