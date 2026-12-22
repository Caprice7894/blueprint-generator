import { BaseEdge, getBezierPath, Position, useInternalNode } from '@xyflow/react'

function nodeMetrics(node) {
  const { positionAbsolute } = node.internals
  return {
    x: positionAbsolute.x,
    y: positionAbsolute.y,
    width: node.measured?.width ?? 0,
    height: node.measured?.height ?? 0,
  }
}

/**
 * Point where the line between the two node centres leaves this node's box.
 * Based on the floating-edge example from the React Flow docs.
 */
function intersectionWithNode(node, other) {
  const self = nodeMetrics(node)
  const target = nodeMetrics(other)
  const halfWidth = self.width / 2
  const halfHeight = self.height / 2
  const centerX = self.x + halfWidth
  const centerY = self.y + halfHeight

  if (!halfWidth || !halfHeight) return { x: centerX, y: centerY }

  const deltaX = target.x + target.width / 2 - centerX
  const deltaY = target.y + target.height / 2 - centerY
  if (!deltaX && !deltaY) return { x: centerX, y: centerY }

  const xx = deltaX / (2 * halfWidth) - deltaY / (2 * halfHeight)
  const yy = deltaX / (2 * halfWidth) + deltaY / (2 * halfHeight)
  const scale = 1 / (Math.abs(xx) + Math.abs(yy) || 1)
  const xx3 = scale * xx
  const yy3 = scale * yy

  return {
    x: halfWidth * (xx3 + yy3) + centerX,
    y: halfHeight * (-xx3 + yy3) + centerY,
  }
}

function sideOfNode(node, point) {
  const { x, y, width, height } = nodeMetrics(node)
  const px = Math.round(point.x)
  const py = Math.round(point.y)

  if (px <= Math.round(x) + 1) return Position.Left
  if (px >= Math.round(x + width) - 1) return Position.Right
  if (py <= Math.round(y) + 1) return Position.Top
  if (py >= Math.round(y + height) - 1) return Position.Bottom
  return Position.Top
}

/**
 * Edge that leaves and enters the closest sides of both node cards, so the
 * connection never wraps around a node that sits to the left of its source.
 */
export default function FloatingEdge({
  id,
  source,
  target,
  style,
  label,
  labelStyle,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
  markerEnd,
  markerStart,
}) {
  const sourceNode = useInternalNode(source)
  const targetNode = useInternalNode(target)

  if (!sourceNode || !targetNode) return null

  const sourcePoint = intersectionWithNode(sourceNode, targetNode)
  const targetPoint = intersectionWithNode(targetNode, sourceNode)

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX: sourcePoint.x,
    sourceY: sourcePoint.y,
    sourcePosition: sideOfNode(sourceNode, sourcePoint),
    targetX: targetPoint.x,
    targetY: targetPoint.y,
    targetPosition: sideOfNode(targetNode, targetPoint),
  })

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      markerEnd={markerEnd}
      markerStart={markerStart}
      style={style}
      label={label}
      labelX={labelX}
      labelY={labelY}
      labelStyle={labelStyle}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      interactionWidth={18}
    />
  )
}
