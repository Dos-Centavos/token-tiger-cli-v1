/*
  Queue a bulk tokenization batch.

  Flow: load manifest (file or stdin '-'), validate policies, pre-flight credit
  check, resolve collection, resolve/auto-generate thumbnails, upload every
  asset and thumbnail with Tus, then POST /macro/payload/bulk. Minting is
  asynchronous on the API: a timer worker claims queued jobs every 15 seconds.
  Poll with show-bulk-batch.
*/

import axios from 'axios'
import Table from 'cli-table'

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import BulkManifest from '../lib/bulk-manifest.js'
import {
  assertSufficientCredits,
  CREDIT_COST_PER_MINT,
  fetchAvailableCredits,
  roundCredits
} from '../lib/credit-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'
import ThumbnailResolver from '../lib/thumbnail-resolver.js'
import { validateBulkItemPolicy } from '../lib/token-policy.js'
import TusUploader from '../lib/tus-upload.js'

import CreateToken from './create-token.js'

const appUtils = new AppUtils()

class CreateBulkTokens {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.Table = Table
    this.manifest = new BulkManifest()
    this.uploader = new TusUploader()
    this.thumbnailResolver = new ThumbnailResolver()
    this.output = new CliOutput()
    this.creditUtils = { fetchAvailableCredits, assertSufficientCredits }
    // Reuse the collection resolution already implemented and tested for
    // create-token (owner checks, last-NFT fallback, default collection).
    this.collectionResolver = new CreateToken()

    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.loadSession = this.loadSession.bind(this)
    this.jsonHeaders = this.jsonHeaders.bind(this)
    this.printPlan = this.printPlan.bind(this)
  }

  async run (flags = {}) {
    const generatedTemps = []
    try {
      try {
        this.validateFlags(flags)

        const { base, jwt, user, session } = await this.loadSession(flags)
        const rawManifest = await this.manifest.load(flags.manifest)
        const validated = this.manifest.validate(rawManifest)
        const items = validated.map((item, index) => {
          const policy = validateBulkItemPolicy(item, { flags, index })
          return {
            ...item,
            address: item.address || (flags.address ? String(flags.address) : ''),
            addToGallery: policy.addToGallery,
            public: policy.public,
            nsfw: policy.nsfw,
            maxCopies: policy.maxCopies,
            allowResale: policy.allowResale
          }
        })
        const manifestLabel = flags.manifest === '-' ? 'stdin' : flags.manifest
        this.output.log(flags, `[create-bulk-tokens] Loaded ${items.length} item(s) from ${manifestLabel}`)

        const userId = String(user._id ?? user.id)
        const estimatedCredits = roundCredits(items.length * CREDIT_COST_PER_MINT)
        let availableCredits = null
        let remainingCredits = null
        let sufficientCredits = null

        if (!flags.skipBalanceCheck) {
          availableCredits = await this.creditUtils.fetchAvailableCredits(
            this.axios,
            base,
            jwt,
            userId
          )
          remainingCredits = roundCredits(availableCredits - estimatedCredits)
          sufficientCredits = availableCredits >= estimatedCredits
          if (!flags.dryRun) {
            this.creditUtils.assertSufficientCredits({
              availableCredits,
              requiredCredits: estimatedCredits
            })
          }
        }

        const collection = flags.collection || rawManifest.collection || ''
        let projectId = '(auto)'
        let projectLabel = '(auto)'
        if (!flags.dryRun || collection) {
          const resolved = await this.collectionResolver.resolveCollectionId({
            base,
            jwt,
            flags: { collection, json: flags.json },
            session,
            user
          })
          projectId = resolved.projectId
          projectLabel = resolved.projectLabel
          this.output.log(flags, `[create-bulk-tokens] Collection: "${projectLabel}" (${projectId})`)
        } else {
          this.output.log(
            flags,
            '[create-bulk-tokens] Dry run: the collection would be resolved at run time (last NFT collection, or a new one).'
          )
        }

        const defaultThumb = flags.defaultThumbnail || rawManifest.defaultThumbnail || ''
        const resolvedThumbs = []
        for (const item of items) {
          const thumb = await this.thumbnailResolver.resolve({
            assetPath: item.file,
            explicitThumbnail: item.thumbnail,
            defaultThumbnail: defaultThumb,
            dryRun: Boolean(flags.dryRun)
          })
          generatedTemps.push(thumb)
          resolvedThumbs.push(thumb)
        }

        let prepared = items.map((item, i) => ({
          ...item,
          thumbnail: resolvedThumbs[i].displayLabel,
          thumbnailSource: resolvedThumbs[i].source
        }))

        if (!flags.dryRun) {
          prepared = []
          for (let i = 0; i < items.length; i++) {
            const item = items[i]
            const thumb = resolvedThumbs[i]
            this.output.log(
              flags,
            `[create-bulk-tokens] Uploading item ${i + 1}/${items.length}: ${item.title}`
            )
            const originalFileName = await this.uploader.upload({
              filePath: item.file,
              endpoint: `${base}/files`,
              jwt,
              label: `item ${i + 1} asset`,
              quiet: this.output.isJson(flags)
            })
            const thumbnailFileName = await this.uploader.upload({
              filePath: thumb.filePath,
              endpoint: `${base}/files`,
              jwt,
              label: `item ${i + 1} thumbnail`,
              quiet: this.output.isJson(flags)
            })
            prepared.push({ ...item, originalFileName, thumbnailFileName })
          }
        }

        const apiItems = this.manifest.buildCreateItems({
          items: prepared,
          projectId,
          userId,
          email: user.email
        })

        if (flags.dryRun) {
          if (this.output.isJson(flags)) {
            this.output.success('create-bulk-tokens', {
              dryRun: true,
              collectionId: projectId,
              collectionLabel: projectLabel,
              itemCount: items.length,
              estimatedCredits,
              availableCredits,
              remainingCredits,
              sufficientCredits,
              items: prepared.map((item) => ({
                title: item.title,
                file: item.file,
                thumbnail: item.thumbnail,
                thumbnailSource: item.thumbnailSource,
                addToGallery: item.addToGallery,
                public: item.public,
                nsfw: item.nsfw,
                maxCopies: item.maxCopies ?? null,
                allowResale: item.allowResale,
                destAddr: item.address || null
              }))
            }, flags)
            return true
          }

          if (availableCredits !== null) {
            console.log(
            `Estimated cost: ${estimatedCredits} credit(s) | Available: ${availableCredits} | Remaining after enqueue: ${remainingCredits}`
            )
            if (!sufficientCredits) {
              console.log(
              `Warning: insufficient credits (need ${estimatedCredits}, available ${availableCredits}).`
              )
            }
          }
          console.log('[create-bulk-tokens] Dry run: no files uploaded and no batch queued.')
          this.printPlan(apiItems)
          return true
        }

        const res = await this.axios.post(
        `${base}/macro/payload/bulk`,
        { items: apiItems },
        { headers: this.jsonHeaders(jwt) }
        )
        const data = res.data
        if (!data?.success || !data.batchId) {
          throw new CliError(ERROR_CODES.ERR_API, 'Bulk batch creation failed.')
        }

        const itemCount = data.itemCount ?? apiItems.length
        const status = data.status ?? 'queued'

        if (this.output.isJson(flags)) {
          this.output.success('create-bulk-tokens', {
            dryRun: false,
            batchId: data.batchId,
            collectionId: projectId,
            collectionLabel: projectLabel,
            itemCount,
            estimatedCredits,
            status
          }, flags)
        } else {
          console.log(`Batch id: ${data.batchId}`)
          console.log(`Queued ${itemCount} item(s); status: ${status}`)
          console.log(
          `Poll with: node token-tiger-cli.js show-bulk-batch -b ${data.batchId} --watch`
          )
        }
        return true
      } finally {
        this.thumbnailResolver.cleanup(generatedTemps)
      }
    } catch (err) {
      this.output.error('create-bulk-tokens', err, flags, 'create-bulk-tokens/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.manifest || String(flags.manifest).trim() === '') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'You must provide a manifest path with -m / --manifest.'
      )
    }
    return true
  }

  async loadSession (flags = {}) {
    const session = await this.appUtils.getSessionInfo('user.json', { quiet: this.output.isJson(flags) })
    const jwt = session.JWT
    const user = session.user
    if (!jwt) {
      throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
    }
    if (!user?._id && !user?.id) {
      throw new CliError(ERROR_CODES.ERR_AUTH, 'No user id in session. Run login again.')
    }
    const base = this.config.apiBaseUrl.replace(/\/$/, '')
    return { base, jwt, user, session }
  }

  jsonHeaders (jwt) {
    return {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    }
  }

  printPlan (apiItems) {
    const table = new this.Table({
      head: ['Title', 'Asset', 'Thumbnail', 'Gallery', 'Dest'],
      colWidths: [28, 34, 34, 8, 28]
    })
    for (const item of apiItems) {
      table.push([
        String(item.title ?? ''),
        String(item.originalFileName ?? ''),
        String(item.thumbnailFileName ?? ''),
        item.addToGallery ? 'yes' : 'no',
        String(item.destAddr ?? '')
      ])
    }
    console.log(table.toString())
  }
}

export default CreateBulkTokens
