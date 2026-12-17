/*
  Unit tests for src/lib/errors.js.
*/

import { assert } from 'chai'

import {
  CliError,
  ERROR_CODES,
  normalizeError,
  stripSensitiveFields
} from '../../../src/lib/errors.js'

describe('#errors.js', () => {
  describe('#CliError', () => {
    it('should store code, message, status, and details', () => {
      const err = new CliError(ERROR_CODES.ERR_INSUFFICIENT_CREDITS, 'Need more', {
        status: 422,
        details: { requiredCredits: 5, availableCredits: 2 }
      })

      assert.instanceOf(err, Error)
      assert.equal(err.name, 'CliError')
      assert.equal(err.code, ERROR_CODES.ERR_INSUFFICIENT_CREDITS)
      assert.equal(err.message, 'Need more')
      assert.equal(err.status, 422)
      assert.deepEqual(err.details, { requiredCredits: 5, availableCredits: 2 })
    })

    it('should default unknown codes to ERR_UNKNOWN and null status/details', () => {
      const err = new CliError('NOT_A_REAL_CODE', 'Oops')

      assert.equal(err.code, ERROR_CODES.ERR_UNKNOWN)
      assert.equal(err.status, null)
      assert.equal(err.details, null)
    })
  })

  describe('#stripSensitiveFields', () => {
    it('should strip mnemonic, wif, password, and emailVerificationCode recursively', () => {
      const input = {
        email: 'a@b.com',
        mnemonic: 'secret words',
        password: 'pw',
        emailVerificationCode: '1234',
        nftSharedCollections: [
          { publicId: '1', wif: 'L1secret', bchAddress: 'bitcoincash:q...' }
        ],
        nested: { safe: true, wif: 'nope' }
      }

      const out = stripSensitiveFields(input)

      assert.deepEqual(out, {
        email: 'a@b.com',
        nftSharedCollections: [
          { publicId: '1', bchAddress: 'bitcoincash:q...' }
        ],
        nested: { safe: true }
      })
    })

    it('should return primitives and null/undefined unchanged', () => {
      assert.equal(stripSensitiveFields(null), null)
      assert.equal(stripSensitiveFields(undefined), undefined)
      assert.equal(stripSensitiveFields(42), 42)
      assert.equal(stripSensitiveFields('ok'), 'ok')
    })
  })

  describe('#normalizeError', () => {
    it('should normalize CliError and scrub sensitive details', () => {
      const err = new CliError(ERROR_CODES.ERR_POLICY_CONFLICT, 'Conflict', {
        details: { wif: 'secret', reason: 'nsfw' }
      })

      assert.deepEqual(normalizeError(err), {
        code: ERROR_CODES.ERR_POLICY_CONFLICT,
        message: 'Conflict',
        status: null,
        details: { reason: 'nsfw' }
      })
    })

    it('should map Axios 401/403 to ERR_AUTH', () => {
      const err401 = { response: { status: 401, data: { error: 'Unauthorized' } } }
      const err403 = { response: { status: 403, data: { message: 'Forbidden' } } }

      assert.equal(normalizeError(err401).code, ERROR_CODES.ERR_AUTH)
      assert.equal(normalizeError(err401).status, 401)
      assert.equal(normalizeError(err401).message, 'Unauthorized')

      assert.equal(normalizeError(err403).code, ERROR_CODES.ERR_AUTH)
      assert.equal(normalizeError(err403).message, 'Forbidden')
    })

    it('should map Axios 422 credit error to ERR_INSUFFICIENT_CREDITS', () => {
      const err = {
        response: { status: 422, data: { error: 'Insufficient credits' } }
      }

      const norm = normalizeError(err)
      assert.equal(norm.code, ERROR_CODES.ERR_INSUFFICIENT_CREDITS)
      assert.equal(norm.status, 422)
    })

    it('should map other Axios errors to ERR_API and handle string/missing data', () => {
      const strData = { response: { status: 500, data: 'Internal error' } }
      assert.deepEqual(normalizeError(strData), {
        code: ERROR_CODES.ERR_API,
        message: 'Internal error',
        status: 500,
        details: 'Internal error'
      })

      const noData = { response: {}, message: 'Request failed' }
      assert.deepEqual(normalizeError(noData), {
        code: ERROR_CODES.ERR_API,
        message: 'Request failed',
        status: null,
        details: null
      })

      const empty = { response: { data: {} } }
      assert.equal(normalizeError(empty).message, 'API request failed.')
    })

    it('should map network errors to ERR_NETWORK', () => {
      const err = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      assert.deepEqual(normalizeError(err), {
        code: ERROR_CODES.ERR_NETWORK,
        message: 'connect ECONNREFUSED',
        status: null,
        details: { errno: 'ECONNREFUSED' }
      })

      const bareNet = { code: 'ETIMEDOUT' }
      assert.equal(normalizeError(bareNet).code, ERROR_CODES.ERR_NETWORK)
      assert.equal(normalizeError(bareNet).message, 'Network error.')
    })

    it('should classify plain Error instances by code or message', () => {
      const coded = Object.assign(new Error('bad'), { code: ERROR_CODES.ERR_VALIDATION })
      assert.equal(normalizeError(coded).code, ERROR_CODES.ERR_VALIDATION)

      assert.equal(
        normalizeError(new Error('User data not found! Run login command.')).code,
        ERROR_CODES.ERR_AUTH
      )
      assert.equal(
        normalizeError(new Error('Manifest not found: a.json')).code,
        ERROR_CODES.ERR_FILE_NOT_FOUND
      )
      const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' })
      assert.equal(normalizeError(enoent).code, ERROR_CODES.ERR_FILE_NOT_FOUND)

      assert.equal(
        normalizeError(new Error('something else')).code,
        ERROR_CODES.ERR_UNKNOWN
      )
    })

    it('should normalize string and non-Error values', () => {
      assert.deepEqual(normalizeError('plain failure'), {
        code: ERROR_CODES.ERR_UNKNOWN,
        message: 'plain failure',
        status: null,
        details: null
      })
      assert.deepEqual(normalizeError(Object.create(null)), {
        code: ERROR_CODES.ERR_UNKNOWN,
        message: 'An unknown error occurred.',
        status: null,
        details: null
      })
    })
  })
})
