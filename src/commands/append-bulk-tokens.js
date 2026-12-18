/*
  Append jobs to an existing bulk tokenization batch.

  The API takes projectId, metadata, customData, addToGallery, and destAddr
  from the oldest row in the batch. Only originalFileName, thumbnailFileName,
  and title from this manifest are sent.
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
import { checkAppendItemPolicies } from '../lib/token-policy.js'
import TusUploader from '../lib/tus-upload.js'

const appUtils = new AppUtils()

class AppendBulkTokens {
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

    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.loadSession = this.loadSession.bind(this)
    this.fetchBatch = this.fetchBatch.bind(this)
    this.jsonHeaders = this.jsonHeaders.bind(this)
    this.printPlan = this.printPlan.bind(this)
  }

  async run (flags = {}) {
    const generatedTemps = []
    try {
      try {
        this.validateFlags(flags)

        const { base, jwt, user } = await this.loadSession(flags)
        const rawManifest = await this.manifest.load(flags.manifest)
        const validated = this.manifest.validate(rawManifest)
        checkAppendItemPolicies(validated, {
          onWarn: (msg) => this.output.log(flags, msg)
        })
        const appendItems = this.manifest.buildAppendItems({ items: validated })

        const batch = await this.fetchBatch(base, jwt, flags.batch)
        const existing = Array.isArray(batch.items) ? batch.items.length : 0
        if (existing + appendItems.length > this.manifest.maxItems) {
          throw new CliError(
            ERROR_CODES.ERR_VALIDATION,
          `Batch ${flags.batch} already has ${existing} item(s); adding ${appendItems.length} would exceed the ${this.manifest.maxItems}-item limit.`
          )
        }

        const userId = String(user._id ?? user.id)
        const estimatedCredits = roundCredits(appendItems.length * CREDIT_COST_PER_MINT)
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

        this.output.log(
          flags,
          '[append-bulk-tokens] The API uses the batch template for project, metadata, customData, gallery, and destination; only file names and title are sent.'
        )
        this.output.log(
          flags,
        `[append-bulk-tokens] Batch ${flags.batch}: ${existing} existing item(s), appending ${appendItems.length}`
        )

        const defaultThumb = flags.defaultThumbnail || rawManifest.defaultThumbnail || ''
        const resolvedThumbs = []
        for (const item of appendItems) {
          const thumb = await this.thumbnailResolver.resolve({
            assetPath: item.file,
            explicitThumbnail: item.thumbnail,
            defaultThumbnail: defaultThumb,
            dryRun: Boolean(flags.dryRun)
          })
          generatedTemps.push(thumb)
          resolvedThumbs.push(thumb)
        }

        if (flags.dryRun) {
          const planItems = appendItems.map((item, i) => ({
            title: item.title,
            file: item.file,
            thumbnail: resolvedThumbs[i].displayLabel,
            thumbnailSource: resolvedThumbs[i].source
          }))

          if (this.output.isJson(flags)) {
            this.output.success('append-bulk-tokens', {
              dryRun: true,
              batchId: flags.batch,
              existingCount: existing,
              appendCount: appendItems.length,
              totalAfterAppend: existing + appendItems.length,
              estimatedCredits,
              availableCredits,
              remainingCredits,
              sufficientCredits,
              items: planItems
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
          console.log('[append-bulk-tokens] Dry run: no files uploaded and nothing queued.')
          this.printPlan(planItems, existing)
          return true
        }

        const uploaded = []
        for (let i = 0; i < appendItems.length; i++) {
          const item = appendItems[i]
          const thumb = resolvedThumbs[i]
          this.output.log(
            flags,
          `[append-bulk-tokens] Uploading item ${i + 1}/${appendItems.length}: ${item.title}`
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
          uploaded.push({
            originalFileName,
            thumbnailFileName,
            title: item.title
          })
        }

        const res = await this.axios.post(
        `${base}/macro/payload/bulk/${encodeURIComponent(flags.batch)}/items`,
        { items: uploaded },
        { headers: this.jsonHeaders(jwt) }
        )
        const data = res.data
        if (!data?.success || !data.batchId) {
          throw new CliError(ERROR_CODES.ERR_API, 'Bulk batch append failed.')
        }

        const appendedCount = data.itemCount ?? uploaded.length
        const status = data.status ?? 'queued'

        if (this.output.isJson(flags)) {
          this.output.success('append-bulk-tokens', {
            dryRun: false,
            batchId: data.batchId,
            appendedCount,
            estimatedCredits,
            status
          }, flags)
        } else {
          console.log(`Batch id: ${data.batchId}`)
          console.log(`Queued ${appendedCount} new item(s); status: ${status}`)
          console.log(
          `Poll with: node token-tiger-cli.js show-bulk-batch -b ${data.batchId} --watch`
          )
        }
        return true
      } finally {
        this.thumbnailResolver.cleanup(generatedTemps)
      }
    } catch (err) {
      this.output.error('append-bulk-tokens', err, flags, 'append-bulk-tokens/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.batch || String(flags.batch).trim() === '') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'You must provide a batch id with -b / --batch.'
      )
    }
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

  async fetchBatch (base, jwt, batchId) {
    const res = await this.axios.get(
      `${base}/macro/payload/bulk/${encodeURIComponent(batchId)}`,
      { headers: this.jsonHeaders(jwt) }
    )
    const data = res.data
    if (!data?.success || !Array.isArray(data.items)) {
      throw new CliError(ERROR_CODES.ERR_API, 'Could not load the batch.')
    }
    return data
  }

  jsonHeaders (jwt) {
    return {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    }
  }

  printPlan (items, existing) {
    const table = new this.Table({
      head: ['Title', 'Asset', 'Thumbnail'],
      colWidths: [30, 40, 40]
    })
    for (const item of items) {
      table.push([String(item.title ?? ''), String(item.file ?? ''), String(item.thumbnail ?? '')])
    }
    console.log(table.toString())
    console.log(`Batch would contain ${existing + items.length} item(s).`)
  }
}

export default AppendBulkTokens
