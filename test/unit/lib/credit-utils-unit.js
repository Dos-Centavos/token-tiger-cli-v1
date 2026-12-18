/*
  Unit tests for src/lib/credit-utils.js.
*/

import { assert } from 'chai'
import sinon from 'sinon'

import {
  assertSufficientCredits,
  CREDIT_COST_PER_MINT,
  fetchAvailableCredits,
  fetchReservedSummary,
  roundCredits
} from '../../../src/lib/credit-utils.js'
import { ERROR_CODES } from '../../../src/lib/errors.js'

describe('#credit-utils.js', () => {
  describe('#roundCredits', () => {
    it('should round to 2 decimal places', () => {
      assert.equal(CREDIT_COST_PER_MINT, 1)
      assert.equal(roundCredits(1.006), 1.01)
      assert.equal(roundCredits(12.504), 12.5)
    })
  })

  describe('#fetchAvailableCredits', () => {
    it('should extract only available credits from GET /users/:id', async () => {
      const axios = {
        get: sinon.stub().resolves({
          data: {
            user: {
              credit: { available: 12.5 },
              mnemonic: 'never-expose'
            }
          }
        })
      }

      const credits = await fetchAvailableCredits(axios, 'http://api', 'jwt-1', 'u1')

      assert.equal(credits, 12.5)
      sinon.assert.calledOnceWithExactly(
        axios.get,
        'http://api/users/u1',
        { headers: { Authorization: 'Bearer jwt-1' } }
      )
    })

    it('should default to 0 when credit field is missing', async () => {
      const axios = { get: sinon.stub().resolves({ data: {} }) }
      assert.equal(await fetchAvailableCredits(axios, 'http://api', 'jwt', 'u1'), 0)
    })
  })

  describe('#fetchReservedSummary', () => {
    it('should sum queued and processing across active batches without double-subtracting', async () => {
      const axios = {
        get: sinon.stub().resolves({
          data: {
            success: true,
            batches: [
              null,
              { batchId: 'b1', queued: 3, processing: 1, completed: 2, failed: 0 },
              { batchId: 'b2', queued: 0, processing: 0, completed: 5, failed: 1 },
              { batchId: 'b3' }
            ]
          }
        })
      }

      const summary = await fetchReservedSummary(axios, 'http://api', 'jwt-1', 'u1')

      assert.deepEqual(summary, {
        queuedItems: 3,
        processingItems: 1,
        reservedCredits: 4,
        activeBatches: 1
      })
    })

    it('should handle missing or non-array batches payload', async () => {
      const axios = { get: sinon.stub().resolves({ data: { success: true } }) }
      const summary = await fetchReservedSummary(axios, 'http://api', 'jwt-1', 'u1')
      assert.deepEqual(summary, {
        queuedItems: 0,
        processingItems: 0,
        reservedCredits: 0,
        activeBatches: 0
      })
    })
  })

  describe('#assertSufficientCredits', () => {
    it('should pass when available >= required', () => {
      assert.doesNotThrow(() => assertSufficientCredits({ availableCredits: 5, requiredCredits: 5 }))
      assert.doesNotThrow(() => assertSufficientCredits({ availableCredits: 10, requiredCredits: 1 }))
    })

    it('should throw ERR_INSUFFICIENT_CREDITS when available < required', () => {
      try {
        assertSufficientCredits({ availableCredits: 2, requiredCredits: 5 })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_INSUFFICIENT_CREDITS)
        assert.deepEqual(err.details, { requiredCredits: 5, availableCredits: 2 })
      }
    })
  })
})
