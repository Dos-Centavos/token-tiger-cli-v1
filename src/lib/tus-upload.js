/*
  TUS upload helper shared across single and bulk tokenization commands.

  The pearson-api TUS handler renames each completed upload asynchronously in
  EVENT_UPLOAD_COMPLETE into a flat files/ directory and replaces whitespace
  with '-'. To avoid filename collisions across concurrent uploads and ensure
  consistent server filenames, this helper generates a collision-safe filename
  (${timestamp}-${randHex}-${sanitizedBasename}) and optionally waits briefly
  for the server-side rename to complete.
*/

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

import { Upload } from 'tus-js-client'

import { CliError, ERROR_CODES } from './errors.js'

const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024
const DEFAULT_RETRY_DELAYS = [0, 3000, 5000, 10000]
const DEFAULT_POST_UPLOAD_DELAY_MS = 500

function guessFileType (filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav'
  }
  return map[ext] || 'application/octet-stream'
}

/** Name the TUS handler stores for a completed upload (whitespace -> '-'). */
export function normalizeUploadName (filePath) {
  const base = path.basename(String(filePath || ''))
  const normalized = base.replace(/\s+/g, '-')
  return normalized || 'upload'
}

/**
 * Strip directory segments, normalize whitespace to '-', strip unsafe characters,
 * and prepend a collision-safe prefix while preserving the file extension.
 */
export function buildSafeUploadName (filePath, prefix = '') {
  const base = path.basename(String(filePath || ''))
  const ext = path.extname(base)
  const rawStem = ext ? base.slice(0, -ext.length) : base

  const cleanStem = rawStem
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .replace(/^\.+/, '')
  const cleanExt = ext
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9.]/g, '')

  const safeBase = (cleanStem || 'upload') + cleanExt
  const safePrefix = String(prefix || '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '')

  return safePrefix ? `${safePrefix}-${safeBase}` : safeBase
}

class TusUploader {
  constructor (localConfig = {}) {
    this.fs = localConfig.fs ?? fs
    this.path = path
    this.Upload = localConfig.Upload ?? Upload
    this.generatePrefix = localConfig.generatePrefix ?? (() => `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`)
    this.postUploadDelayMs = localConfig.postUploadDelayMs ?? DEFAULT_POST_UPLOAD_DELAY_MS
    this.sleep = localConfig.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.upload = this.upload.bind(this)
  }

  upload ({ filePath, endpoint, jwt, label = 'file', onProgress, onLog, quiet = false } = {}) {
    if (!filePath || typeof filePath !== 'string') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'filePath must be a string.')
    }
    if (!this.fs.existsSync(filePath)) {
      throw new CliError(ERROR_CODES.ERR_FILE_NOT_FOUND, `File not found: ${filePath}`)
    }
    if (!endpoint || typeof endpoint !== 'string') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'endpoint must be a string.')
    }
    if (!jwt) {
      throw new CliError(ERROR_CODES.ERR_AUTH, 'jwt is required.')
    }

    const size = this.fs.statSync(filePath).size
    const stream = this.fs.createReadStream(filePath)
    const filename = buildSafeUploadName(filePath, this.generatePrefix())
    const filetype = guessFileType(filePath)

    return new Promise((resolve, reject) => {
      // Pass the fs ReadStream directly. tus-js-client wraps it via FileSource
      // when stream.path is set.
      const upload = new this.Upload(stream, {
        endpoint,
        uploadSize: size,
        metadata: {
          filename,
          filetype
        },
        headers: {
          Authorization: `Bearer ${jwt}`
        },
        retryDelays: DEFAULT_RETRY_DELAYS,
        chunkSize: DEFAULT_CHUNK_SIZE,
        onProgress: (bytesSent, bytesTotal) => {
          if (onProgress) onProgress(bytesSent, bytesTotal)
          if (bytesTotal > 0 && bytesSent === bytesTotal) {
            const msg = `[tus] ${label}: upload complete (${bytesSent}/${bytesTotal} bytes)`
            if (typeof onLog === 'function') {
              onLog(msg)
            } else if (!quiet) {
              console.log(msg)
            }
          }
        },
        onError: reject,
        onSuccess: async () => {
          if (this.postUploadDelayMs > 0) {
            await this.sleep(this.postUploadDelayMs)
          }
          resolve(filename)
        }
      })
      upload.start()
    })
  }
}

export { guessFileType }
export default TusUploader
