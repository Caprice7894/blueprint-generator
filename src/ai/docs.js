import blueprintStudioReference from '../../AI_DOCUMENTATION.md?raw'

export const BLUEPRINT_FORMAT_GUIDE = `# Laravel Blueprint draft.yaml format (Blueprint Studio)

Blueprint Studio generates a Blueprint draft with three top-level sections:

\`\`\`yaml
models:
  Shop/Product:
    id: uuid primary            # default auto id; false disables it
    name: string:200
    price: decimal:8,2 default:0 nullable
    stock: integer default:0
    timestamps: false           # timestamps are enabled by default
    softDeletes: true
    relationships:
      belongsTo: Shop/Category
      hasMany: OrderItem
    meta:
      table: products
      connection: mysql
      plural: products
      traits: HasFactory
controllers:
  Api/Product:                  # controllers keep their own Api/ namespace
    resource: api
    index:
      query: all:products
      resource: collection:products
seeders: Shop/Product
\`\`\`

Key rules:
- A model key can be namespaced with / (for example Shop/Product). Blueprint
  Studio derives that prefix from the model's group class name; the base model
  name remains Product. Groups only namespace models, never controllers.
- Controllers are written under controllers using their own name, usually
  Api/Product, and can use resource: web|api, invokable: true, or custom methods.
- Columns are \`name: type:attributes\`. Common modifiers: nullable, unique,
  index, unsigned, primary, useCurrent, default:value, comment:"...".
- Relationships include belongsTo, hasOne, hasMany, belongsToMany, hasOneThrough,
  hasManyThrough, morphTo, morphOne, morphMany, morphedByMany.
- Controller statements include query, render, redirect, save, update, delete,
  validate, dispatch, fire, send, notify, flash, respond, resource and more.
- To organize existing canvas nodes, call list_ungrouped_nodes, then create_group
  with selected node IDs; or open an existing group and use attach_nodes.
- Blueprint Studio stores canvas coordinates and groups only in a YAML comment
  block, so the document remains a valid Blueprint draft. Never write raw YAML:
  use the group-scoped tools, and the Studio validates and regenerates draft.yaml.
`

export function documentationFor(format = 'summary') {
  if (format === 'full') {
    return `${BLUEPRINT_FORMAT_GUIDE}\n\n---\n\n${blueprintStudioReference}`
  }
  return BLUEPRINT_FORMAT_GUIDE
}
