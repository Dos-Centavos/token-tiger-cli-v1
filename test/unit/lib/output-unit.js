/*
  Unit tests for src/lib/output.js.
*/

import { assert } from 'chai'
import sinon from 'sinon'

import { CliError, ERROR_CODES } from '../../../src/lib/errors.js'
import CliOutput from '../../../src/lib/output.js'

const uut = new CliOutput()

describe('#output.js', () => {
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#isJson and #log', () => {
    it('should log in human mode and stay silent in --json mode', () => {
      const log = sandbox.stub(console, 'log')

      assert.equal(uut.isJson({}), false)
      assert.equal(uut.isJson({ json: true }), true)

      uut.log({}, 'hello', 'world')
      uut.log({ json: true }, 'suppressed')

      sinon.assert.calledOnceWithExactly(log, 'hello', 'world')
    })
  })

  describe('#success', () => {
    it('should emit a single JSON success envelope with secrets scrubbed when --json is set', () => {
      const log = sandbox.stub(console, 'log')

      uut.success('check-balance', { availableCredits: 10, mnemonic: 'secret' }, { json: true })

      sinon.assert.calledOnce(log)
      const parsed = JSON.parse(log.firstCall.args[0])
      assert.deepEqual(parsed, {
        ok: true,
        command: 'check-balance',
        data: { availableCredits: 10 }
      })
    })

    it('should do nothing in human mode', () => {
      const log = sandbox.stub(console, 'log')

      uut.success('check-balance', { availableCredits: 10 }, {})

      sinon.assert.notCalled(log)
    })
  })

  describe('#error', () => {
    it('should emit a JSON error envelope when --json is set', () => {
      const log = sandbox.stub(console, 'log')
      const err = new CliError(ERROR_CODES.ERR_VALIDATION, 'Invalid flag')

      const norm = uut.error('create-token', err, { json: true })

      assert.equal(norm.code, ERROR_CODES.ERR_VALIDATION)
      sinon.assert.calledOnce(log)
      const parsed = JSON.parse(log.firstCall.args[0])
      assert.deepEqual(parsed, {
        ok: false,
        command: 'create-token',
        error: {
          code: 'ERR_VALIDATION',
          message: 'Invalid flag',
          status: null,
          details: null
        }
      })
    })

    it('should format axios response data, message, or fallback context in human mode', () => {
      const log = sandbox.stub(console, 'log')

      uut.error('cmd', { response: { data: { error: 'bad', wif: 'secret' } } }, {})
      sinon.assert.calledWith(log.firstCall, JSON.stringify({ error: 'bad' }, null, 2))

      uut.error('cmd', new Error('plain msg'), {})
      sinon.assert.calledWith(log.secondCall, 'plain msg')

      const bare = Object.create(null)
      uut.error('cmd', bare, {}, 'cmd/run()')
      sinon.assert.calledWith(log.thirdCall, 'Error in cmd/run(): ', bare)

      uut.error('cmd', bare, {})
      sinon.assert.calledWith(log.getCall(3), 'Error in cmd/run(): ', bare)
    })
  })
})
