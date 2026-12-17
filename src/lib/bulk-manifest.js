/*
  Manifest loading (file or stdin via '-'), validation, and payload shaping
  for bulk tokenization.

  The pearson-api bulk endpoints accept at most 10 items per batch. Create
  items may carry metadata and customData; append items inherit project,
  metadata, customData, gallery, and destination from the batch template
  (src/use-cases/bulk-payload-use-cases.js:buildAppendedItem), so only the
  file names and title are sent when appending.
*/

import fs from 'fs'
import path from 'path'

import { CliError, ERROR_CODES } from './errors.js'
import { parseMaxCopies, resolveExplicitFlag } from './token-policy.js'

const MAX_ITEMS = 10
const BULK_STATUSES = ['queued', 'processing', 'completed', 'failed']

function isPlainObject (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fileExtension (filePath) {
  const ext = path.extname(String(filePath || '')).replace(/^\./, '').toLowerCase()
  // Matches the existing create-token helper, including its 'unknow' spelling.
  return ext || 'unknow'
}

function titleFromPath (filePath) {
  const base = path.basename(String(filePath || ''))
  const ext = path.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  return stem || base || 'Untitled'
}

function optionalString (value, fallback, field, index) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string') {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `items[${index}].${field} must be a string.`)
  }
  return value
}

function optionalBoolean (value, fallback, field, index) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `items[${index}].${field} must be a boolean.`)
  }
  return value
}

function optionalObject (value, field, index) {
  if (value === undefined || value === null) return {}
  if (!isPlainObject(value)) {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `items[${index}].${field} must be an object.`)
  }
  return value
}

async function readStreamUtf8 (stream) {
  const chunks = []
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

class BulkManifest {
  constructor (localConfig = {}) {
    this.fs = localConfig.fs ?? fs
    this.stdin = localConfig.stdin ?? process.stdin
    this.maxItems = localConfig.maxItems ?? MAX_ITEMS

    this.load = this.load.bind(this)
    this.validate = this.validate.bind(this)
    this.validateItem = this.validateItem.bind(this)
    this.buildCreateItems = this.buildCreateItems.bind(this)
    this.buildAppendItems = this.buildAppendItems.bind(this)
    this.buildMetadata = this.buildMetadata.bind(this)
    this.buildCustomData = this.buildCustomData.bind(this)
  }

  async load (manifestPath) {
    if (!manifestPath || typeof manifestPath !== 'string') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'You must provide a manifest path with -m / --manifest.'
      )
    }

    if (manifestPath === '-') {
      if (this.stdin.isTTY) {
        throw new CliError(
          ERROR_CODES.ERR_VALIDATION,
          'No manifest piped to stdin. Pipe JSON to stdin or pass a file path to -m.'
        )
      }
      const raw = await readStreamUtf8(this.stdin)
      if (raw.trim() === '') {
        throw new CliError(ERROR_CODES.ERR_VALIDATION, 'Manifest from stdin is empty.')
      }
      try {
        return JSON.parse(raw)
      } catch (err) {
        throw new CliError(
          ERROR_CODES.ERR_VALIDATION,
          `Invalid JSON in manifest from stdin: ${err.message}`
        )
      }
    }

    if (!this.fs.existsSync(manifestPath)) {
      throw new CliError(ERROR_CODES.ERR_FILE_NOT_FOUND, `Manifest not found: ${manifestPath}`)
    }

    const raw = this.fs.readFileSync(manifestPath, 'utf8')
    try {
      return JSON.parse(raw)
    } catch (err) {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        `Invalid JSON in manifest ${manifestPath}: ${err.message}`
      )
    }
  }

  validate (manifest) {
    if (!isPlainObject(manifest)) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'Manifest must be a JSON object.')
    }
    if (!Array.isArray(manifest.items)) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, "Manifest property 'items' must be an array.")
    }
    if (manifest.items.length === 0) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, "Manifest property 'items' must not be empty.")
    }
    if (manifest.items.length > this.maxItems) {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        `A batch cannot contain more than ${this.maxItems} items.`
      )
    }
    if (manifest.collection !== undefined && typeof manifest.collection !== 'string') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        "Manifest property 'collection' must be a string."
      )
    }
    if (manifest.defaultThumbnail !== undefined && typeof manifest.defaultThumbnail !== 'string') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        "Manifest property 'defaultThumbnail' must be a string."
      )
    }

    return manifest.items.map((item, index) => this.validateItem(item, index))
  }

  validateItem (item, index) {
    if (!isPlainObject(item)) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, `items[${index}] must be an object.`)
    }

    const file = item.file
    if (!file || typeof file !== 'string') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, `items[${index}].file must be a string.`)
    }
    if (!this.fs.existsSync(file)) {
      throw new CliError(ERROR_CODES.ERR_FILE_NOT_FOUND, `items[${index}].file not found: ${file}`)
    }

    let thumbnail = null
    if (item.thumbnail !== undefined && item.thumbnail !== null && item.thumbnail !== '') {
      if (typeof item.thumbnail !== 'string') {
        throw new CliError(
          ERROR_CODES.ERR_VALIDATION,
          `items[${index}].thumbnail must be a string.`
        )
      }
      if (!this.fs.existsSync(item.thumbnail)) {
        throw new CliError(
          ERROR_CODES.ERR_FILE_NOT_FOUND,
          `items[${index}].thumbnail not found: ${item.thumbnail}`
        )
      }
      thumbnail = item.thumbnail
    }

    const title = optionalString(item.title, titleFromPath(file), 'title', index)
    const rawAddress = item.address !== undefined ? item.address : item.destAddr
    const address = optionalString(rawAddress, '', 'address', index)
    const metadata = optionalObject(item.metadata, 'metadata', index)
    const customData = optionalObject(item.customData, 'customData', index)

    const nsfw = resolveExplicitFlag({
      nsfw: item.nsfw,
      explicit: item.explicit,
      customDataNsfw: customData.nsfw,
      label: `items[${index}]`
    })

    const maxCopies = parseMaxCopies(item.maxCopies, `items[${index}].maxCopies`)
    if (customData.maxCopies !== undefined) {
      parseMaxCopies(customData.maxCopies, `items[${index}].customData.maxCopies`)
    }

    let allowResale
    if (item.allowResale !== undefined && item.allowResale !== null) {
      if (typeof item.allowResale !== 'boolean') {
        throw new CliError(
          ERROR_CODES.ERR_VALIDATION,
          `items[${index}].allowResale must be a boolean.`
        )
      }
      allowResale = item.allowResale
    }

    return {
      file,
      thumbnail,
      title: title.trim() === '' ? titleFromPath(file) : title,
      address,
      public: optionalBoolean(item.public, false, 'public', index),
      addToGallery: optionalBoolean(item.addToGallery, false, 'addToGallery', index),
      url: optionalString(item.url, '', 'url', index),
      description: optionalString(item.description, '', 'description', index),
      nsfw,
      maxCopies,
      allowResale,
      metadata,
      customData
    }
  }

  buildCreateItems ({ items, projectId, userId, email } = {}) {
    if (!Array.isArray(items)) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'items must be an array.')
    }
    if (!projectId || typeof projectId !== 'string') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'projectId must be a string.')
    }
    if (!userId || typeof userId !== 'string') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'userId must be a string.')
    }

    return items.map((item) => ({
      originalFileName: item.originalFileName || item.file,
      thumbnailFileName: item.thumbnailFileName || item.thumbnail,
      projectId,
      title: item.title,
      metadata: this.buildMetadata({ item, projectId, userId, email }),
      customData: this.buildCustomData(item),
      addToGallery: item.nsfw ? false : Boolean(item.addToGallery),
      destAddr: item.address || null
    }))
  }

  buildAppendItems ({ items } = {}) {
    if (!Array.isArray(items)) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'items must be an array.')
    }
    return items.map((item) => ({
      file: item.file,
      thumbnail: item.thumbnail ?? null,
      title: item.title
    }))
  }

  buildMetadata ({ item, projectId, userId, email }) {
    const base = {
      schemaVersion: 1,
      projectId,
      userIdUpload: userId,
      title: item.title,
      isNDA: false,
      owner: userId,
      meta: {
        fileData: [fileExtension(item.file)],
        filePreview: '',
        emailOwner: email || ''
      }
    }
    if (item.public && !item.nsfw) {
      base.isPubliclyAvailable = true
    }

    const overrides = item.metadata || {}
    const merged = Object.assign({}, base, overrides)
    merged.meta = Object.assign({}, base.meta, overrides.meta || {})
    if (item.nsfw) {
      delete merged.isPubliclyAvailable
    }
    return merged
  }

  buildCustomData (item = {}) {
    const raw = item.customData || {}
    const baseUserData = {
      currentUrl: item.url || '',
      templateMetadata: {}
    }
    const baseCustomData = {
      issuerUrl: item.url || '',
      nsfw: Boolean(item.nsfw),
      about: item.description || '',
      ticker: 'NFT',
      allowResale: Boolean(item.allowResale),
      userData: baseUserData
    }
    if (item.maxCopies !== undefined) {
      baseCustomData.maxCopies = item.maxCopies
    }

    const merged = Object.assign({}, baseCustomData, raw)
    merged.nsfw = Boolean(item.nsfw || raw.nsfw)
    merged.userData = Object.assign(
      {},
      baseUserData,
      isPlainObject(raw.userData) ? raw.userData : {}
    )
    return merged
  }
}

export { MAX_ITEMS, BULK_STATUSES, fileExtension, titleFromPath }
export default BulkManifest
