// Canvas layout metadata embedded in draft.yaml as comments.
//
// The Blueprint sections already hold every model, controller, column and
// relationship. Coordinates are not part of the Blueprint DSL, so they travel in
// an ignored comment block. Opening the exported file restores the canvas exactly
// and normal YAML/Blueprint tooling keeps working.

const MARKER = '# @blueprint-studio-layout'
const END_MARKER = '# @blueprint-studio-layout-end'
const VERSION = 1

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

/** Build the comment block that stores node positions, keyed by type and name. */
export function encodeLayout(nodes) {
  const positions = {}
  for (const node of nodes || []) {
    const name = String(node?.data?.name || '').trim()
    if (!name) continue
    positions[`${node.type}:${name}`] = [round(node.position?.x), round(node.position?.y)]
  }

  if (!Object.keys(positions).length) return ''

  const payload = toBase64Url(JSON.stringify({ v: VERSION, positions }))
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
    if (parsed?.v !== VERSION || !parsed.positions || typeof parsed.positions !== 'object') {
      return { error: 'Unsupported canvas layout metadata was ignored.' }
    }
    return { positions: parsed.positions }
  } catch {
    return { error: 'Invalid canvas layout metadata was ignored.' }
  }
}

/** Apply stored positions to freshly imported nodes, matching type and name. */
export function applyLayout(nodes, positions) {
  if (!positions) return nodes
  return (nodes || []).map((node) => {
    const name = String(node?.data?.name || '').trim()
    const point = positions[`${node.type}:${name}`]
    if (!Array.isArray(point) || point.length < 2) return node
    const x = Number(point[0])
    const y = Number(point[1])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return node
    return { ...node, position: { x, y } }
  })
}
