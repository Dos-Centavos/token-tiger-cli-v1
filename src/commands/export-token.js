/*
  Export a token to an SLP or BCH wallet — mirrors token-tiger-v1 exportProjectToken /
  exportSharableToken; routing uses the same collection id inference as show-collection-tokens.
*/

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { classifyCollectionTokenId } from '../lib/collection-id.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

import axios from 'axios'

const appUtils = new AppUtils()

function validateDestinationAddress (address) {
  const s = String(address).trim()
  if (
    !s.startsWith('simpleledger:') &&
    !s.startsWith('bitcoincash:')
  ) {
    throw new CliError(
      ERROR_CODES.ERR_VALIDATION,
      'Destination must be a simpleledger: or bitcoincash: address.'
    )
  }
  return s
}

class ExportToken {
  constructor () {
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.output = new CliOutput()
    this.run = this.run.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const classified = classifyCollectionTokenId(flags.collection)
      const tokenId = String(flags.tokenId).trim()
      const slpAddress = validateDestinationAddress(flags.address)

      const filename = 'user.json'
      const session = await this.appUtils.getSessionInfo(filename, { quiet: this.output.isJson(flags) })
      const jwt = session.JWT
      if (!jwt) {
        throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
      }

      const base = this.config.apiBaseUrl.replace(/\/$/, '')
      const headers = {
        Accept: 'application/json',
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      }

      let res
      if (classified.kind === 'collection') {
        res = await this.axios.post(
          `${base}/token/export/project`,
          {
            projectId: classified.id,
            tokenId,
            slpAddress
          },
          { headers }
        )
      } else {
        res = await this.axios.post(
          `${base}/token/export/sharable`,
          {
            tokenId,
            slpAddress,
            publicId: classified.id
          },
          { headers }
        )
      }

      const data = res.data
      if (this.output.isJson(flags)) {
        let txid = null
        if (data?.result != null) {
          txid = Array.isArray(data.result)
            ? (data.result.length === 1 ? data.result[0] : data.result)
            : String(data.result)
        }
        this.output.success('export-token', {
          kind: classified.kind,
          collectionId: classified.id,
          tokenId,
          address: slpAddress,
          txid
        }, flags)
        return true
      }

      if (classified.kind === 'collection') {
        console.log(`Export from collection ${classified.id}`)
      } else {
        console.log(`Export from sharable collection (publicId ${classified.id})`)
      }

      console.log('Export successful. Transaction ID:')
      if (data?.result != null) {
        const r = data.result
        console.log(Array.isArray(r) ? JSON.stringify(r, null, 2) : String(r))
      } else {
        console.log(JSON.stringify(data ?? {}, null, 2))
      }

      return true
    } catch (err) {
      this.output.error('export-token', err, flags, 'export-token/run()')
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (!flags.collection || String(flags.collection).trim() === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide -c / --collection <id>.')
    }
    if (!flags.tokenId || String(flags.tokenId).trim() === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide -t / --token-id <tokenId>.')
    }
    if (!flags.address || String(flags.address).trim() === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide -a / --address <address>.')
    }
    validateDestinationAddress(flags.address)
    return true
  }
}

export default ExportToken
