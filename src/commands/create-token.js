/*
  Create an NFT — mirrors token-tiger-v1 create-nft flow:
  Credit pre-flight → auto-thumbnail resolution → Tus upload →
  POST /macro/metadata/ (thumbnail, then asset) → POST /token/tokenize-payload/
*/

import fs from 'fs'
import path from 'path'

import axios from 'axios'

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import {
  assertSufficientCredits,
  CREDIT_COST_PER_MINT,
  fetchAvailableCredits
} from '../lib/credit-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'
import ThumbnailResolver from '../lib/thumbnail-resolver.js'
import { validateSingleTokenPolicy } from '../lib/token-policy.js'
import TusUploader from '../lib/tus-upload.js'

const appUtils = new AppUtils()

const TOKENS_TYPE_NFT = 1

const STEP_TOTAL = 9

function fileDataExtensions (filePath) {
  const ext = path.extname(filePath).replace(/^\./, '').toLowerCase()
  return [ext || 'unknow']
}

/** Local part of email before @, e.g. test@email.com → "test" */
function usernameFromEmail (email) {
  const s = String(email).trim()
  const at = s.indexOf('@')
  if (at === -1) return s
  return s.slice(0, at).trim()
}

function mergeUserProjectIds (session) {
  const ids = new Set()
  for (const list of [session.user?.projects, session.projects]) {
    if (!Array.isArray(list)) continue
    for (const id of list) {
      if (id != null && String(id).trim() !== '') ids.add(String(id))
    }
  }
  return ids
}

/** Owner id from project payload when API sends it (field names vary by backend). */
function resolveProjectOwnerId (project) {
  if (!project) return null
  const u = project.user
  const cand =
    project.owner ??
    project.ownerId ??
    project.userId ??
    project.createdBy ??
    (typeof u === 'string' || typeof u === 'number' ? u : u?._id ?? u?.id)
  if (cand == null || cand === '') return null
  return String(cand)
}

/**
 * NFT collections (tokensType 1) that belong to the user: owner must match userId when
 * the API exposes an owner field; otherwise membership in session project ids is required.
 */
function filterUserNftCollections (apiProjects, userProjectIds, userId) {
  if (!Array.isArray(apiProjects)) return []
  const uid = userId != null ? String(userId) : ''
  return apiProjects.filter((p) => {
    if (!p || p.tokensType !== TOKENS_TYPE_NFT) return false
    const ownerId = resolveProjectOwnerId(p)
    if (ownerId != null) {
      return ownerId === uid
    }
    return userProjectIds.has(String(p._id))
  })
}

/** Last by createdAt when any project has it; otherwise last item in the filtered list */
function pickLastCollection (collections) {
  if (collections.length === 0) return null
  const anyDate = collections.some((p) => p.createdAt)
  if (anyDate) {
    return [...collections].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime()
      const tb = new Date(b.createdAt || 0).getTime()
      if (ta !== tb) return ta - tb
      return String(a._id).localeCompare(String(b._id))
    }).at(-1)
  }
  return collections[collections.length - 1]
}

class CreateToken {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.fs = fs
    this.uploader = new TusUploader()
    this.thumbnailResolver = new ThumbnailResolver()
    this.output = new CliOutput()
    this.creditUtils = { fetchAvailableCredits, assertSufficientCredits }
    this.run = this.run.bind(this)
  }

  logStep (flags, n, message) {
    this.output.log(flags, `[create-token] Step ${n}/${STEP_TOTAL}: ${message}`)
  }

  async run (flags = {}) {
    const generatedTemps = []
    try {
      try {
        this.validateFlags(flags)
        const policy = validateSingleTokenPolicy(flags)
        this.logStep(flags, 1, 'Validating input and loading session')

        const filename = 'user.json'
        const session = await this.appUtils.getSessionInfo(filename, { quiet: this.output.isJson(flags) })
        const jwt = session.JWT
        const user = session.user
        if (!jwt) {
          throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
        }
        if (!user?._id && !user?.id) {
          throw new CliError(ERROR_CODES.ERR_AUTH, 'No user id in session. Run login again.')
        }

        const base = this.config.apiBaseUrl.replace(/\/$/, '')
        const userId = user._id ?? user.id

        if (!flags.skipBalanceCheck) {
          const availableCredits = await this.creditUtils.fetchAvailableCredits(
            this.axios,
            base,
            jwt,
            userId
          )
          this.creditUtils.assertSufficientCredits({
            availableCredits,
            requiredCredits: CREDIT_COST_PER_MINT
          })
        }

        this.logStep(flags, 2, 'Resolving collection')
        const { projectId, projectLabel } = await this.resolveCollectionId({
          base,
          jwt,
          flags,
          session,
          user
        })
        this.output.log(flags, `[create-token] Collection: "${projectLabel}" (${projectId})`)

        const resolvedThumb = await this.thumbnailResolver.resolve({
          assetPath: flags.file,
          explicitThumbnail: flags.thumbnail,
          defaultThumbnail: flags.defaultThumbnail,
          dryRun: false
        })
        generatedTemps.push(resolvedThumb)

        const tusEndpoint = `${base}/files`
        const mainLabel = path.basename(flags.file)
        const mainBytes = this.fs.statSync(flags.file).size
        this.logStep(flags, 3, `Uploading main asset "${mainLabel}" (${mainBytes} bytes) to ${tusEndpoint}`)
        const mainName = await this.uploader.upload({
          filePath: flags.file,
          endpoint: tusEndpoint,
          jwt,
          label: 'main asset',
          quiet: this.output.isJson(flags)
        })
        this.output.log(flags, `[create-token] Main upload finished (${mainName})`)

        const thumbLabel = path.basename(resolvedThumb.filePath)
        const thumbBytes = this.fs.statSync(resolvedThumb.filePath).size
        this.logStep(
          flags,
          4,
        `Uploading thumbnail "${thumbLabel}" (${thumbBytes} bytes, source: ${resolvedThumb.source})`
        )
        const thumbName = await this.uploader.upload({
          filePath: resolvedThumb.filePath,
          endpoint: tusEndpoint,
          jwt,
          label: 'thumbnail',
          quiet: this.output.isJson(flags)
        })
        this.output.log(flags, `[create-token] Thumbnail upload finished (${thumbName})`)

        this.logStep(flags, 5, 'Creating thumbnail metadata (POST /macro/metadata/)')
        const thumbMeta = this.buildMetadataModel({
          title: `thumbnail-${flags.name}`,
          projectId,
          filePath: resolvedThumb.filePath,
          userId,
          email: user.email,
          isThumbnail: true,
          isPubliclyAvailable: undefined
        })

        const thumbRes = await this.newMacroPayload(base, jwt, {
          metadata: thumbMeta,
          encryptionFileName: thumbName,
          ignoreEncryption: true
        })
        if (!thumbRes?.success) {
          throw new CliError(ERROR_CODES.ERR_API, 'Thumbnail metadata creation failed.')
        }
        this.output.log(flags, `[create-token] Thumbnail metadata id: ${thumbRes.metadataId}`)

        this.logStep(flags, 6, 'Creating asset metadata (POST /macro/metadata/)')
        const mainMeta = this.buildMetadataModel({
          title: flags.name,
          projectId,
          filePath: flags.file,
          userId,
          email: user.email,
          isThumbnail: false,
          isPubliclyAvailable: policy.public,
          filePreview: thumbRes.metadataId
        })

        const mainRes = await this.newMacroPayload(base, jwt, {
          metadata: mainMeta,
          encryptionFileName: mainName,
          ignoreEncryption: true
        })
        if (!mainRes?.success) {
          throw new CliError(ERROR_CODES.ERR_API, 'Asset metadata creation failed.')
        }
        this.output.log(flags, `[create-token] Asset metadata id: ${mainRes.metadataId}`)

        const includeGallery = !flags.skipGallery && !policy.nsfw
        const customData = {
          issuerUrl: flags.url ?? '',
          nsfw: policy.nsfw,
          gallery: includeGallery,
          about: flags.description ?? '',
          ticker: 'NFT',
          allowResale: policy.allowResale,
          userData: {
            currentUrl: flags.url ?? '',
            templateMetadata: {}
          }
        }
        if (policy.maxCopies !== undefined) {
          customData.maxCopies = policy.maxCopies
        }

        this.logStep(flags, 7, 'Tokenizing payload / minting NFT (POST /token/tokenize-payload/)')
        const tokenRes = await this.tokenizePayload(base, jwt, {
          payloadId: mainRes.metadataId,
          customData,
          address: flags.address,
          isNFT: true
        })
        if (!tokenRes?.success || !tokenRes.txid) {
          throw new CliError(ERROR_CODES.ERR_API, 'Token creation failed.')
        }
        this.output.log(flags, `[create-token] Tokenize response ok, txid: ${tokenRes.txid}`)

        let addedToGallery = false
        if (includeGallery && this.config.inboxGalleryId) {
          this.logStep(flags, 8, 'Adding token to inbox gallery (POST /gallery/nft/add)')
          await this.addTokenToInboxGallery(base, jwt, tokenRes.txid)
          addedToGallery = true
          this.output.log(flags, '[create-token] Gallery add finished')
        } else if (policy.nsfw) {
          this.logStep(flags, 8, 'Skipping inbox gallery (disabled for explicit/NSFW content)')
        } else {
          this.logStep(flags, 8, includeGallery
            ? 'Skipping inbox gallery (set TOKEN_TIGER_INBOX_GALLERY to enable)'
            : 'Skipping inbox gallery (--skip-gallery)')
        }

        this.logStep(flags, 9, 'Done')

        if (this.output.isJson(flags)) {
          this.output.success('create-token', {
            txid: tokenRes.txid,
            collectionId: projectId,
            collectionLabel: projectLabel,
            payloadId: mainRes.metadataId,
            thumbnailPayloadId: thumbRes.metadataId,
            thumbnailSource: resolvedThumb.source,
            policies: {
              maxCopies: policy.maxCopies ?? null,
              allowResale: policy.allowResale,
              nsfw: policy.nsfw,
              public: policy.public,
              addedToGallery
            }
          }, flags)
        } else {
          console.log('NFT created successfully.')
          console.log(`Token id (txid): ${tokenRes.txid}`)
        }
        return true
      } finally {
        this.thumbnailResolver.cleanup(generatedTemps)
      }
    } catch (err) {
      this.output.error('create-token', err, flags, 'create-token/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.name || flags.name === '') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'You must provide a token name with -n / --name.'
      )
    }
    if (!flags.file || !this.fs.existsSync(flags.file)) {
      throw new CliError(
        ERROR_CODES.ERR_FILE_NOT_FOUND,
        `Main asset file not found: ${flags.file || '(missing)'}`
      )
    }
    if (flags.thumbnail && !this.fs.existsSync(flags.thumbnail)) {
      throw new CliError(
        ERROR_CODES.ERR_FILE_NOT_FOUND,
        `Thumbnail file not found: ${flags.thumbnail}`
      )
    }
    return true
  }

  async fetchUserProjects (base, jwt) {
    const res = await this.axios.get(`${base}/projects/`, {
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      }
    })
    return res.data?.projects ?? []
  }

  async resolveCollectionId ({ base, jwt, flags = {}, session, user }) {
    const provided = flags.collection && String(flags.collection).trim() !== ''
    if (provided) {
      const projectId = String(flags.collection).trim()
      const userIdStr = String(user._id ?? user.id)
      const apiProjects = await this.fetchUserProjects(base, jwt)
      const match = Array.isArray(apiProjects)
        ? apiProjects.find((p) => p && String(p._id) === projectId)
        : null
      if (!match) {
        throw new CliError(ERROR_CODES.ERR_VALIDATION, `Collection not found: ${projectId}`)
      }
      const ownerId = resolveProjectOwnerId(match)
      const userProjectIds = mergeUserProjectIds(session)
      if (ownerId != null) {
        if (ownerId !== userIdStr) {
          throw new CliError(
            ERROR_CODES.ERR_AUTH,
            `Collection "${match.projectLabel || projectId}" is not owned by the logged-in user.`
          )
        }
      } else if (!userProjectIds.has(projectId)) {
        throw new CliError(
          ERROR_CODES.ERR_AUTH,
          `Collection "${match.projectLabel || projectId}" is not in your account.`
        )
      }
      const projectLabel = match.projectLabel ?? projectId
      return { projectId, projectLabel }
    }

    this.output.log(flags, '[create-token] Fetching collections from the API')
    const apiProjects = await this.fetchUserProjects(base, jwt)
    const userProjectIds = mergeUserProjectIds(session)
    const userId = user._id ?? user.id
    const nftCollections = filterUserNftCollections(
      apiProjects,
      userProjectIds,
      userId
    )

    if (nftCollections.length > 0) {
      const last = pickLastCollection(nftCollections)
      const projectLabel = last.projectLabel || last._id
      return { projectId: last._id, projectLabel }
    }

    this.output.log(flags, '[create-token] No NFT collections on account; creating a new one')

    const email = user.email
    if (!email || String(email).trim() === '') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'No collections found and no email on account. Pass -c / --collection <id> or log in with a user that has an email.'
      )
    }

    const newCollectionLabel = usernameFromEmail(email)
    if (!newCollectionLabel) {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'Could not derive a username from email for the collection label. Pass -c / --collection <id>.'
      )
    }
    this.output.log(
      flags,
      `[create-token] Creating new collection with label: ${newCollectionLabel}`
    )

    const project = {
      schemaVersion: 1,
      projectLabel: newCollectionLabel,
      tokensType: TOKENS_TYPE_NFT
    }
    const res = await this.axios.post(
      `${base}/projects/`,
      { project },
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json'
        }
      }
    )
    const data = res.data
    if (!data?.success || !data.project?._id) {
      throw new CliError(ERROR_CODES.ERR_API, 'Failed to create default collection.')
    }
    const id = data.project._id

    if (!session.projects) session.projects = []
    if (!session.projects.includes(id)) {
      session.projects.push(id)
    }
    if (session.user) {
      if (!Array.isArray(session.user.projects)) {
        session.user.projects = []
      }
      if (!session.user.projects.includes(id)) {
        session.user.projects.push(id)
      }
    }
    await this.appUtils.saveUserData('user.json', session)

    const apiLabel = data.project?.projectLabel
    const projectLabel =
      apiLabel != null && String(apiLabel).trim() !== ''
        ? String(apiLabel).trim()
        : newCollectionLabel

    return { projectId: id, projectLabel }
  }

  buildMetadataModel ({
    title,
    projectId,
    filePath,
    userId,
    email,
    isThumbnail,
    isPubliclyAvailable,
    filePreview
  }) {
    const metadata = {
      schemaVersion: 1,
      projectId,
      userIdUpload: userId,
      title,
      isNDA: false,
      owner: userId,
      meta: {
        fileData: fileDataExtensions(filePath),
        filePreview: filePreview ?? '',
        emailOwner: email
      }
    }
    if (isThumbnail) {
      metadata.isThumbnail = true
    } else {
      metadata.isPubliclyAvailable = Boolean(isPubliclyAvailable)
    }
    return metadata
  }

  async newMacroPayload (base, jwt, body) {
    const res = await this.axios.post(`${base}/macro/metadata/`, body, {
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }
    })
    return res.data
  }

  async tokenizePayload (base, jwt, { payloadId, customData, address, isNFT }) {
    const body = { payloadId, customData, isNFT }
    if (address) {
      body.address = address
    }
    const res = await this.axios.post(
      `${base}/token/tokenize-payload/`,
      body,
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json'
        }
      }
    )
    return res.data
  }

  async addTokenToInboxGallery (base, jwt, tokenId) {
    await this.axios.post(
      `${base}/gallery/nft/add`,
      {
        tokenData: {
          galleryId: this.config.inboxGalleryId,
          tokenId
        }
      },
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json'
        }
      }
    )
  }
}

export default CreateToken

// Exposed for unit tests of branches the command never calls with empty input.
export {
  pickLastCollection,
  resolveProjectOwnerId
}
