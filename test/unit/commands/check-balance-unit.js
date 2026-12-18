/*
  Unit tests for check-balance.js (check-balance command).
*/

// npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Mocking data libraries
import {
  mockAxiosUnauthorizedError,
  mockUserWithCredit
} from '../mocks/api-mocks.js'
import {
  mockSessionCheckBalance,
  mockSessionCheckBalanceAxiosError,
  mockSessionCheckBalanceNoJwt
} from '../mocks/session-mocks.js'

// Unit under test
import CheckBalance from '../../../src/commands/check-balance.js'

const uut = new CheckBalance()

describe('#check-balance.js', () => {
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#run', () => {
    it('should GET /users/:id with Bearer JWT and print credits', async () => {
      sandbox.stub(console, 'log')

      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalance)
      sandbox.stub(uut.axios, 'get').resolves({ data: mockUserWithCredit })

      const result = await uut.run({})

      assert.equal(result, true)
      sinon.assert.calledOnceWithExactly(
        uut.axios.get,
        sinon.match(/\/users\/user-id-1$/),
        { headers: { Authorization: 'Bearer test-jwt' } }
      )
      sinon.assert.calledWith(console.log, 'Available credits: 100')
    })

    it('should emit allowlisted JSON in --json mode without leaking mnemonic', async () => {
      const log = sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalance)
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          user: {
            credit: { available: 12.5 },
            mnemonic: 'secret words'
          }
        }
      })

      const result = await uut.run({ json: true })

      assert.equal(result, true)
      sinon.assert.calledOnce(log)
      const parsed = JSON.parse(log.firstCall.args[0])
      assert.deepEqual(parsed, {
        ok: true,
        command: 'check-balance',
        data: { availableCredits: 12.5 }
      })
      assert.notInclude(log.firstCall.args[0], 'mnemonic')
    })

    it('should print detailed reservation breakdown without double-subtracting', async () => {
      const log = sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalance)
      const get = sandbox.stub(uut.axios, 'get')
      get.onFirstCall().resolves({ data: { user: { credit: { available: 12 } } } })
      get.onSecondCall().resolves({
        data: {
          success: true,
          batches: [
            { batchId: 'b1', queued: 3, processing: 1, completed: 0, failed: 0 }
          ]
        }
      })

      const result = await uut.run({ detailed: true })

      assert.equal(result, true)
      const out = log.args.map((a) => a.join(' ')).join('\n')
      assert.include(out, 'Available credits:  12')
      assert.include(out, 'Reserved in bulk:   4 (3 queued, 1 processing across 1 active batch)')
      assert.include(out, 'Total (incl. held): 16')
    })

    it('should emit detailed JSON breakdown and pluralize active batches', async () => {
      const log = sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalance)
      const get = sandbox.stub(uut.axios, 'get')
      get.onFirstCall().resolves({ data: { user: { credit: { available: 10 } } } })
      get.onSecondCall().resolves({
        data: {
          success: true,
          batches: [
            { batchId: 'b1', queued: 2, processing: 0 },
            { batchId: 'b2', queued: 1, processing: 1 }
          ]
        }
      })

      const resHuman = await uut.run({ detailed: true })
      assert.equal(resHuman, true)
      assert.include(log.args.map((a) => a.join(' ')).join('\n'), '2 active batches')

      log.resetHistory()
      get.resetHistory()
      get.onCall(0).resolves({ data: { user: { credit: { available: 10 } } } })
      get.onCall(1).resolves({
        data: {
          success: true,
          batches: [
            { batchId: 'b1', queued: 2, processing: 0 },
            { batchId: 'b2', queued: 1, processing: 1 }
          ]
        }
      })

      const resJson = await uut.run({ detailed: true, json: true })
      assert.equal(resJson, true)
      const parsed = JSON.parse(log.firstCall.args[0])
      assert.deepEqual(parsed, {
        ok: true,
        command: 'check-balance',
        data: {
          availableCredits: 10,
          reservedCredits: 4,
          queuedItems: 3,
          processingItems: 1,
          effectiveTotalCredits: 14,
          activeBatches: 2
        }
      })
    })

    it('should return 0 when session has no JWT', async () => {
      sandbox.stub(console, 'log')
      const get = sandbox.stub(uut.axios, 'get').resolves({ data: {} })
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalanceNoJwt)

      const result = await uut.run()

      assert.equal(result, 0)
      sinon.assert.notCalled(get)
    })

    it('should return 0 on axios error and print response body', async () => {
      sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalanceAxiosError)
      sandbox.stub(uut.axios, 'get').rejects(mockAxiosUnauthorizedError)

      const result = await uut.run({})

      assert.equal(result, 0)
      sinon.assert.calledWith(
        console.log,
        JSON.stringify({ error: 'Unauthorized' }, null, 2)
      )
    })

    it('should return 0 when JWT present but user id is missing', async () => {
      sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves({
        JWT: 'only-jwt',
        user: {},
        projects: []
      })

      const result = await uut.run({})

      assert.equal(result, 0)
      sinon.assert.calledWith(
        console.log,
        'No user id in session. Run login again.'
      )
    })

    it('should return 0 and log generic error when err has no message', async () => {
      sandbox.stub(console, 'log')
      sandbox.stub(uut.appUtils, 'getSessionInfo').resolves(mockSessionCheckBalance)
      const bare = Object.create(null)
      sandbox.stub(uut.axios, 'get').rejects(bare)

      const result = await uut.run({})

      assert.equal(result, 0)
      sinon.assert.calledWith(
        console.log,
        'Error in check-balance/run(): ',
        bare
      )
    })
  })
})
