/*
  Show one bulk tokenization batch, optionally polling until every item is
  completed or failed.

  The API worker mints one queued item per timer tick (15 seconds), so a batch
  can stay in progress for several minutes.
*/

import axios from 'axios'
import Table from 'cli-table'

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { BULK_STATUSES } from '../lib/bulk-manifest.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

const appUtils = new AppUtils()

class ShowBulkBatch {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.Table = Table
    this.output = new CliOutput()

    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.loadSession = this.loadSession.bind(this)
    this.fetchBatch = this.fetchBatch.bind(this)
    this.watch = this.watch.bind(this)
    this.countStatuses = this.countStatuses.bind(this)
    this.isTerminal = this.isTerminal.bind(this)
    this.formatBatchData = this.formatBatchData.bind(this)
    this.printBatch = this.printBatch.bind(this)
    this.now = this.now.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)
      const { base, jwt } = await this.loadSession(flags)

      if (flags.watch) {
        return await this.watch(base, jwt, flags)
      }

      const data = await this.fetchBatch(base, jwt, flags.batch)
      if (this.output.isJson(flags)) {
        this.output.success(
          'show-bulk-batch',
          this.formatBatchData(data, { timedOut: false }),
          flags
        )
      } else {
        this.printBatch(data)
      }
      return true
    } catch (err) {
      this.output.error('show-bulk-batch', err, flags, 'show-bulk-batch/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.batch || String(flags.batch).trim() === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide a batch id with -b / --batch.')
    }
    const interval = Number(flags.interval ?? 15)
    if (!Number.isFinite(interval) || interval <= 0) {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, '--interval must be a positive number of seconds.')
    }
    const timeout = Number(flags.timeout ?? 0)
    if (!Number.isFinite(timeout) || timeout < 0) {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        '--timeout must be zero or a positive number of seconds.'
      )
    }
    return true
  }

  async loadSession (flags = {}) {
    const session = await this.appUtils.getSessionInfo('user.json', { quiet: this.output.isJson(flags) })
    const jwt = session.JWT
    if (!jwt) {
      throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
    }
    const base = this.config.apiBaseUrl.replace(/\/$/, '')
    return { base, jwt, session }
  }

  async fetchBatch (base, jwt, batchId) {
    const res = await this.axios.get(
      `${base}/macro/payload/bulk/${encodeURIComponent(batchId)}`,
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json'
        }
      }
    )
    const data = res.data
    if (!data?.success || !Array.isArray(data.items)) {
      throw new CliError(ERROR_CODES.ERR_API, 'Could not load the batch.')
    }
    return data
  }

  async watch (base, jwt, flags) {
    const intervalMs = Number(flags.interval ?? 15) * 1000
    const timeoutMs = Number(flags.timeout ?? 0) * 1000
    const started = this.now()

    for (;;) {
      const data = await this.fetchBatch(base, jwt, flags.batch)
      const counts = this.countStatuses(data.items)
      this.output.log(
        flags,
        `[show-bulk-batch] queued ${counts.queued} | processing ${counts.processing} | completed ${counts.completed} | failed ${counts.failed}`
      )

      if (this.isTerminal(data.items)) {
        if (this.output.isJson(flags)) {
          this.output.success(
            'show-bulk-batch',
            this.formatBatchData(data, { timedOut: false }),
            flags
          )
        } else {
          this.printBatch(data)
        }
        return true
      }

      if (timeoutMs > 0 && this.now() - started >= timeoutMs) {
        if (this.output.isJson(flags)) {
          const snapshot = this.formatBatchData(data, { timedOut: true })
          const timeoutErr = new CliError(
            ERROR_CODES.ERR_TIMEOUT,
            'Timed out waiting for the batch to finish.',
            { details: snapshot }
          )
          this.output.error('show-bulk-batch', timeoutErr, flags)
        } else {
          console.log('[show-bulk-batch] Timed out waiting for the batch to finish.')
          this.printBatch(data)
        }
        return 0
      }

      await this.appUtils.sleep(intervalMs)
    }
  }

  countStatuses (items) {
    const counts = {}
    for (const status of BULK_STATUSES) counts[status] = 0
    for (const item of items || []) {
      if (item && counts[item.status] !== undefined) counts[item.status] += 1
    }
    return counts
  }

  isTerminal (items) {
    const list = Array.isArray(items) ? items : []
    return list.every((item) => item && (item.status === 'completed' || item.status === 'failed'))
  }

  formatBatchData (data, { timedOut = false } = {}) {
    const items = Array.isArray(data.items) ? data.items : []
    return {
      batchId: String(data.batchId ?? ''),
      counts: this.countStatuses(items),
      terminal: this.isTerminal(items),
      timedOut: Boolean(timedOut),
      items: items.map((item) => ({
        title: String(item.title ?? ''),
        status: String(item.status ?? ''),
        payloadId: item.payloadId ?? null,
        txid: item.txid ?? null,
        error: item.error ?? null
      }))
    }
  }

  printBatch (data) {
    const items = Array.isArray(data.items) ? data.items : []
    const counts = this.countStatuses(items)
    console.log(
      `Batch ${data.batchId}: ${items.length} item(s) | queued ${counts.queued} | processing ${counts.processing} | completed ${counts.completed} | failed ${counts.failed}`
    )

    const table = new this.Table({
      head: ['Title', 'Status', 'Payload', 'Txid', 'Error'],
      colWidths: [28, 12, 26, 66, 36]
    })
    if (items.length === 0) {
      table.push(['—', '', '', '', ''])
    } else {
      for (const item of items) {
        table.push([
          String(item.title ?? ''),
          String(item.status ?? ''),
          String(item.payloadId ?? ''),
          String(item.txid ?? ''),
          String(item.error ?? '')
        ])
      }
    }
    console.log(table.toString())
  }

  now () {
    return Date.now()
  }
}

export default ShowBulkBatch
