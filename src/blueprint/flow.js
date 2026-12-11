import { RELATIONSHIP_MAP } from './constants'
import { referenceModelName } from './utils'

export function modelNodesByName(nodes) {
  const map = new Map()
  for (const node of nodes) {
    if (node.type !== 'model') continue
    const name = String(node.data.name || '').trim()
    if (name) map.set(name, node)
  }
  return map
}

export function buildEdges(nodes, selectedEdgeId = null) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const byName = modelNodesByName(nodes)
  const edges = []

  for (const node of nodes) {
    if (node.type === 'model') {
      for (const relationship of node.data.relationships || []) {
        const targetName = referenceModelName(relationship.target)
        const target = byName.get(targetName)
        if (!target || target.id === node.id) continue

        const id = `rel:${node.id}:${relationship.id}`
        const color = RELATIONSHIP_MAP[relationship.type]?.color || '#64748b'

        edges.push({
          id,
          source: node.id,
          target: target.id,
          type: 'floating',
          label: relationship.type,
          labelStyle: { fill: color, fontSize: 10, fontWeight: 600 },
          labelBgStyle: { fill: '#0b0f17', fillOpacity: 0.92 },
          labelBgPadding: [5, 2],
          labelBgBorderRadius: 4,
          style: { stroke: color, strokeWidth: 1.5, strokeOpacity: 0.75 },
          selected: selectedEdgeId === id,
          data: { kind: 'relationship', modelId: node.id, relationshipId: relationship.id },
        })
      }
    }

    if (node.type === 'controller' && node.data.modelId) {
      const target = byId.get(node.data.modelId)
      if (!target || target.type !== 'model') continue

      const id = `ctrl:${node.id}`
      edges.push({
        id,
        source: node.id,
        target: target.id,
        type: 'floating',
        label: 'handles',
        animated: true,
        labelStyle: { fill: '#fbbf24', fontSize: 10, fontWeight: 600 },
        labelBgStyle: { fill: '#0b0f17', fillOpacity: 0.92 },
        labelBgPadding: [5, 2],
        labelBgBorderRadius: 4,
        style: {
          stroke: '#f59e0b',
          strokeWidth: 1.4,
          strokeDasharray: '5 4',
          strokeOpacity: 0.8,
        },
        selected: selectedEdgeId === id,
        data: { kind: 'controller', controllerId: node.id },
      })
    }
  }

  return edges
}

export function canConnect(sourceNode, targetNode) {
  if (!sourceNode || !targetNode) return false
  if (sourceNode.id === targetNode.id) return false
  if (sourceNode.type === 'controller' && targetNode.type === 'controller') return false
  return (
    (sourceNode.type === 'model' && targetNode.type === 'model') ||
    (sourceNode.type === 'model' && targetNode.type === 'controller') ||
    (sourceNode.type === 'controller' && targetNode.type === 'model')
  )
}
