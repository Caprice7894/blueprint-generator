import { DEFAULT_PROJECT_NAME } from './constants'
import {
  createColumn,
  createControllerData,
  createModelData,
  createRelationship,
} from './utils'

function modelNode(id, name, x, y, data) {
  return {
    id,
    type: 'model',
    position: { x, y },
    data: createModelData({ name, ...data }),
  }
}

function controllerNode(id, name, x, y, data) {
  return {
    id,
    type: 'controller',
    position: { x, y },
    data: createControllerData({ name, ...data }),
  }
}

export function blogTemplate() {
  const user = modelNode('model-user', 'User', 20, 60, {
    seeder: true,
    columns: [
      createColumn({ name: 'name', type: 'string', attributes: '255' }),
      createColumn({ name: 'email', type: 'string', attributes: '255', unique: true }),
      createColumn({ name: 'email_verified_at', type: 'timestamp', nullable: true }),
      createColumn({ name: 'password', type: 'string' }),
      createColumn({ name: 'remember_token', type: 'rememberToken', nullable: true }),
    ],
  })

  const post = modelNode('model-post', 'Post', 350, 10, {
    seeder: true,
    columns: [
      createColumn({ name: 'title', type: 'string', attributes: '400' }),
      createColumn({ name: 'slug', type: 'string', attributes: '200', unique: true }),
      createColumn({ name: 'excerpt', type: 'text', nullable: true }),
      createColumn({ name: 'content', type: 'longText' }),
      createColumn({ name: 'published_at', type: 'timestamp', nullable: true }),
    ],
    relationships: [
      createRelationship({ type: 'belongsTo', target: 'User' }),
      createRelationship({ type: 'hasMany', target: 'Comment' }),
    ],
  })

  const comment = modelNode('model-comment', 'Comment', 350, 430, {
    columns: [createColumn({ name: 'body', type: 'text' })],
    relationships: [
      createRelationship({ type: 'belongsTo', target: 'User' }),
      createRelationship({ type: 'belongsTo', target: 'Post' }),
    ],
  })

  const controller = controllerNode('controller-post', 'Post', 690, 90, {
    kind: 'web',
    policies: true,
    modelId: 'model-post',
  })

  return { nodes: [user, post, comment, controller], projectName: 'Blog' }
}

export function apiTemplate() {
  const category = modelNode('model-category', 'Category', 20, 70, {
    seeder: true,
    columns: [
      createColumn({ name: 'name', type: 'string', attributes: '120' }),
      createColumn({ name: 'slug', type: 'string', attributes: '120', unique: true }),
    ],
    relationships: [createRelationship({ type: 'hasMany', target: 'Product' })],
  })

  const product = modelNode('model-product', 'Product', 350, 20, {
    seeder: true,
    columns: [
      createColumn({ name: 'name', type: 'string', attributes: '200' }),
      createColumn({ name: 'description', type: 'longText', nullable: true }),
      createColumn({ name: 'price', type: 'decimal', attributes: '8,2', default: '0' }),
      createColumn({ name: 'stock', type: 'integer', default: '0' }),
    ],
    relationships: [createRelationship({ type: 'belongsTo', target: 'Category' })],
  })

  const controller = controllerNode('controller-api-product', 'Api/Product', 690, 90, {
    kind: 'api',
    policies: true,
    modelId: 'model-product',
  })

  return { nodes: [category, product, controller], projectName: 'Inventory API' }
}

export function blankWorkspace() {
  return { nodes: [], projectName: DEFAULT_PROJECT_NAME }
}
