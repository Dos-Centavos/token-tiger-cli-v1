/*
  Project path helpers (ESM-safe; replaces __dirname/../wallets patterns).
*/

import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** src/lib -> project root */
export const projectRoot = path.join(__dirname, '..', '..')

export const userDataDir = path.join(projectRoot, 'user-data')

export const assetsDir = path.join(projectRoot, 'assets')

export const thumbnailsDir = path.join(assetsDir, 'thumbnails')

export const draftsDir = path.join(userDataDir, 'drafts')

export const outboxDir = path.join(userDataDir, 'outbox')

export function userDataFilePath (name) {
  return path.join(userDataDir, name)
}
