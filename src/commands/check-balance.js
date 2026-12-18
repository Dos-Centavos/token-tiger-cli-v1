/*
  Fetch current user credits from the API (GET /users/:id) and optionally
  compute in-flight bulk reservations (GET /macro/payload/bulk/user/:userId).
*/

import axios from 'axios'

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import {
  fetchAvailableCredits,
  fetchReservedSummary,
  roundCredits
} from '../lib/credit-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

const appUtils = new AppUtils()

class CheckBalance {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.output = new CliOutput()
    this.creditUtils = { fetchAvailableCredits, fetchReservedSummary }
    this.run = this.run.bind(this)
  }

  async run (flags = {}) {
    try {
      const filename = 'user.json'
      const session = await this.appUtils.getSessionInfo(filename, { quiet: this.output.isJson(flags) })

      const jwt = session.JWT
      const userId = session.user?._id ?? session.user?.id
      if (!jwt) {
        throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
      }
      if (!userId) {
        throw new CliError(ERROR_CODES.ERR_AUTH, 'No user id in session. Run login again.')
      }

      const base = this.config.apiBaseUrl.replace(/\/$/, '')

      if (flags.detailed) {
        const [availableCredits, reserved] = await Promise.all([
          this.creditUtils.fetchAvailableCredits(this.axios, base, jwt, userId),
          this.creditUtils.fetchReservedSummary(this.axios, base, jwt, userId)
        ])
        const effectiveTotalCredits = roundCredits(availableCredits + reserved.reservedCredits)
        const payload = {
          availableCredits,
          reservedCredits: reserved.reservedCredits,
          queuedItems: reserved.queuedItems,
          processingItems: reserved.processingItems,
          effectiveTotalCredits,
          activeBatches: reserved.activeBatches
        }

        if (this.output.isJson(flags)) {
          this.output.success('check-balance', payload, flags)
        } else {
          const batchWord = reserved.activeBatches === 1 ? 'batch' : 'batches'
          console.log(`Available credits:  ${availableCredits}`)
          console.log(
            `Reserved in bulk:   ${reserved.reservedCredits} (${reserved.queuedItems} queued, ${reserved.processingItems} processing across ${reserved.activeBatches} active ${batchWord})`
          )
          console.log(`Total (incl. held): ${effectiveTotalCredits}`)
        }
        return true
      }

      const availableCredits = await this.creditUtils.fetchAvailableCredits(
        this.axios,
        base,
        jwt,
        userId
      )

      if (this.output.isJson(flags)) {
        this.output.success('check-balance', { availableCredits }, flags)
      } else {
        console.log(`Available credits: ${availableCredits}`)
      }
      return true
    } catch (err) {
      this.output.error('check-balance', err, flags, 'check-balance/run()')
      return 0
    }
  }
}

export default CheckBalance
