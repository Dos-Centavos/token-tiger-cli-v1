/*
  CLI-side thumbnail resolution and auto-generation.

  Precedence:
  1. Explicit thumbnail path (-t / --thumbnail or items[].thumbnail)
  2. Raster image (.png, .jpg, .jpeg, .webp, .gif) -> 512x512 PNG via sharp
  3. Configured default fallback (--default-thumbnail, manifest.defaultThumbnail, TOKEN_TIGER_DEFAULT_THUMBNAIL)
  4. Bundled 512x512 PNG filetype icon in assets/thumbnails/
*/

import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

import sharp from 'sharp'

import config from '../../config/index.js'
import { CliError, ERROR_CODES } from './errors.js'
import { thumbnailsDir } from './paths.js'

const RASTER_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif'
])

const BUNDLED_ICON_MAP = Object.freeze({
  '.pdf': 'pdf.png',
  '.zip': 'archive.png',
  '.tar': 'archive.png',
  '.gz': 'archive.png',
  '.tgz': 'archive.png',
  '.7z': 'archive.png',
  '.rar': 'archive.png',
  '.mp4': 'video.png',
  '.webm': 'video.png',
  '.mov': 'video.png',
  '.mkv': 'video.png',
  '.avi': 'video.png',
  '.mp3': 'audio.png',
  '.wav': 'audio.png',
  '.flac': 'audio.png',
  '.ogg': 'audio.png',
  '.m4a': 'audio.png',
  '.md': 'markdown.png',
  '.markdown': 'markdown.png',
  '.txt': 'document.png',
  '.doc': 'document.png',
  '.docx': 'document.png',
  '.csv': 'document.png',
  '.json': 'document.png',
  '.xml': 'document.png',
  '.rtf': 'document.png'
})

function bundledIconNameFor (assetPath) {
  const ext = path.extname(String(assetPath || '')).toLowerCase()
  return BUNDLED_ICON_MAP[ext] || 'default.png'
}

function safeStem (assetPath) {
  const base = path.basename(String(assetPath || ''))
  const ext = path.extname(base)
  const raw = ext ? base.slice(0, -ext.length) : base
  const clean = raw.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9._-]/g, '')
  return clean || 'asset'
}

class ThumbnailResolver {
  constructor (localConfig = {}) {
    this.fs = localConfig.fs ?? fs
    this.os = localConfig.os ?? os
    this.sharp = localConfig.sharp ?? sharp
    this.config = localConfig.config ?? config
    this.thumbnailsDir = localConfig.thumbnailsDir ?? thumbnailsDir
    this.randomHex = localConfig.randomHex ?? (() => crypto.randomBytes(6).toString('hex'))

    this.resolve = this.resolve.bind(this)
    this.cleanup = this.cleanup.bind(this)
  }

  async resolve ({ assetPath, explicitThumbnail, defaultThumbnail, dryRun = false } = {}) {
    // 1. Explicit thumbnail
    if (explicitThumbnail && String(explicitThumbnail).trim() !== '') {
      const thumbPath = String(explicitThumbnail).trim()
      if (!this.fs.existsSync(thumbPath)) {
        throw new CliError(
          ERROR_CODES.ERR_FILE_NOT_FOUND,
          `Thumbnail file not found: ${thumbPath}`
        )
      }
      return {
        filePath: thumbPath,
        displayLabel: thumbPath,
        source: 'explicit',
        isTemp: false,
        tempDir: null
      }
    }

    const ext = path.extname(String(assetPath || '')).toLowerCase()

    // 2. Raster image auto-resize (512x512 PNG)
    if (RASTER_IMAGE_EXTENSIONS.has(ext)) {
      if (dryRun) {
        return {
          filePath: null,
          displayLabel: '[auto: 512x512 png]',
          source: 'generated-image',
          isTemp: false,
          tempDir: null
        }
      }

      const tempDir = path.join(this.os.tmpdir(), `token-tiger-thumbs-${this.randomHex()}`)
      const outPath = path.join(tempDir, `thumb-${safeStem(assetPath)}.png`)

      try {
        this.fs.mkdirSync(tempDir, { recursive: true })
        await this.sharp(assetPath, { animated: false, failOn: 'error' })
          .rotate()
          .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
          .png({ compressionLevel: 8 })
          .toFile(outPath)
      } catch (err) {
        this.fs.rmSync(tempDir, { recursive: true, force: true })
        throw new CliError(
          ERROR_CODES.ERR_THUMBNAIL,
          `Failed to generate thumbnail for ${assetPath}: ${err.message}`
        )
      }

      return {
        filePath: outPath,
        displayLabel: outPath,
        source: 'generated-image',
        isTemp: true,
        tempDir
      }
    }

    // 3. Configured default fallback
    const fallbackCandidates = [defaultThumbnail, this.config.defaultThumbnail]
    const fallback = fallbackCandidates.find((c) => typeof c === 'string' && c.trim() !== '')
    if (fallback) {
      const fallbackPath = fallback.trim()
      if (!this.fs.existsSync(fallbackPath)) {
        throw new CliError(
          ERROR_CODES.ERR_FILE_NOT_FOUND,
          `Default thumbnail file not found: ${fallbackPath}`
        )
      }
      return {
        filePath: fallbackPath,
        displayLabel: fallbackPath,
        source: 'default-fallback',
        isTemp: false,
        tempDir: null
      }
    }

    // 4. Bundled filetype icon
    const iconName = bundledIconNameFor(assetPath)
    const iconPath = path.join(this.thumbnailsDir, iconName)
    return {
      filePath: dryRun ? null : iconPath,
      displayLabel: `[auto: bundled ${iconName}]`,
      source: 'bundled-icon',
      isTemp: false,
      tempDir: null
    }
  }

  cleanup (entries = []) {
    const list = Array.isArray(entries) ? entries : [entries]
    for (const entry of list) {
      if (entry && entry.isTemp && entry.tempDir) {
        this.fs.rmSync(entry.tempDir, { recursive: true, force: true })
      }
    }
  }
}

export {
  RASTER_IMAGE_EXTENSIONS,
  BUNDLED_ICON_MAP,
  bundledIconNameFor,
  safeStem
}
export default ThumbnailResolver
