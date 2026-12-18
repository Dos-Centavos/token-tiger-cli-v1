/*
  List tokens for a collection or sharable collection; id format selects the correct API (hex collection id vs numeric publicId).
*/

import Table from 'cli-table'

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { classifyCollectionTokenId } from '../lib/collection-id.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

import axios from 'axios'

const appUtils = new AppUtils()

function normalizeTokenRecord (t) {
  const tokenId = String(t.tokenId ?? t.txid ?? '')
  const qty = t.qty != null ? String(t.qty) : ''
  const label = String(t.name ?? t.ticker ?? t.symbol ?? t.documentUri ?? '')
  return { tokenId, qty, label }
}

function tokenTableRow (t) {
  const rec = normalizeTokenRecord(t)
  return [rec.tokenId, rec.qty, rec.label.slice(0, 60)]
}

class ShowCollectionTokens {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.Table = Table
    this.output = new CliOutput()
    this.run = this.run.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const classified = classifyCollectionTokenId(flags.id)
      const filename = 'user.json'
      const session = await this.appUtils.getSessionInfo(filename, { quiet: this.output.isJson(flags) })
      const jwt = session.JWT
      if (!jwt) {
        throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
      }

      const base = this.config.apiBaseUrl.replace(/\/$/, '')
      const headers = {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      }

      let tokens = []
      if (classified.kind === 'collection') {
        const res = await this.axios.post(
          `${base}/token/project-tokens`,
          { projectId: classified.id },
          { headers }
        )
        tokens = res.data?.tokens ?? []
      } else {
        const res = await this.axios.get(
          `${base}/users/share/nft/tokens/${classified.id}`,
          { headers }
        )
        tokens = res.data?.tokens ?? []
      }

      const tokenList = Array.isArray(tokens) ? tokens.filter(Boolean) : []

      if (this.output.isJson(flags)) {
        this.output.success('show-collection-tokens', {
          kind: classified.kind,
          id: classified.id,
          tokens: tokenList.map(normalizeTokenRecord)
        }, flags)
        return true
      }

      if (classified.kind === 'collection') {
        console.log(`Collection ${classified.id}`)
      } else {
        console.log(`Sharable collection (publicId ${classified.id})`)
      }

      const table = new this.Table({
        head: ['tokenId', 'qty', 'ticker'],
        colWidths: [70, 10, 62]
      })

      if (tokenList.length === 0) {
        table.push(['—', '', '(no tokens)'])
      } else {
        for (const t of tokenList) {
          table.push(tokenTableRow(t))
        }
      }

      console.log(table.toString())

      return true
    } catch (err) {
      this.output.error('show-collection-tokens', err, flags, 'show-collection-tokens/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.id || String(flags.id).trim() === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide a collection id with -i / --id.')
    }
    return true
  }
}

export default ShowCollectionTokens
