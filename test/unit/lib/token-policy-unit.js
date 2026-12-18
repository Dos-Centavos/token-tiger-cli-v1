/*
  Unit tests for src/lib/token-policy.js.
*/

import { assert } from 'chai'
import sinon from 'sinon'

import { ERROR_CODES } from '../../../src/lib/errors.js'
import {
  checkAppendItemPolicies,
  parseMaxCopies,
  resolveExplicitFlag,
  validateBulkItemPolicy,
  validateSingleTokenPolicy
} from '../../../src/lib/token-policy.js'

describe('#token-policy.js', () => {
  describe('#parseMaxCopies', () => {
    it('should return undefined when omitted', () => {
      assert.isUndefined(parseMaxCopies(undefined))
      assert.isUndefined(parseMaxCopies(null))
      assert.isUndefined(parseMaxCopies(''))
    })

    it('should accept positive integers and positive integer strings', () => {
      assert.equal(parseMaxCopies(1), 1)
      assert.equal(parseMaxCopies(100), 100)
      assert.equal(parseMaxCopies('10'), 10)
      assert.equal(parseMaxCopies(' 25 '), 25)
    })

    it('should reject 0, negative numbers, floats, non-numeric strings, and booleans', () => {
      for (const bad of [0, -1, 1.5, '0', '-5', '1.5', 'abc', true, {}]) {
        try {
          parseMaxCopies(bad, '--max-copies')
          assert.fail(`expected throw for ${String(bad)}`)
        } catch (err) {
          assert.equal(err.code, ERROR_CODES.ERR_VALIDATION)
          assert.include(err.message, '--max-copies')
        }
      }
    })
  })

  describe('#resolveExplicitFlag', () => {
    it('should return true when nsfw, explicit, or customDataNsfw is true', () => {
      assert.equal(resolveExplicitFlag({}), false)
      assert.equal(resolveExplicitFlag(), false)
      assert.equal(resolveExplicitFlag({ nsfw: true }), true)
      assert.equal(resolveExplicitFlag({ explicit: true }), true)
      assert.equal(resolveExplicitFlag({ customDataNsfw: true }), true)
      assert.equal(resolveExplicitFlag({ nsfw: true, explicit: true }), true)
    })

    it('should reject non-boolean nsfw or explicit values', () => {
      assert.throws(() => resolveExplicitFlag({ nsfw: 'yes', label: 'items[0]' }), /items\[0\]: nsfw must be a boolean/)
      assert.throws(() => resolveExplicitFlag({ explicit: 1 }), /explicit must be a boolean/)
    })

    it('should reject conflicting nsfw and explicit booleans', () => {
      try {
        resolveExplicitFlag({ nsfw: false, explicit: true, label: 'items[0]' })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_VALIDATION)
        assert.include(err.message, 'conflicting')
      }
    })
  })

  describe('#validateSingleTokenPolicy', () => {
    it('should validate defaults and valid policies', () => {
      assert.deepEqual(validateSingleTokenPolicy(), {
        maxCopies: undefined,
        allowResale: false,
        nsfw: false,
        public: false
      })
      assert.deepEqual(validateSingleTokenPolicy({
        maxCopies: '5',
        allowResale: true,
        public: true
      }), {
        maxCopies: 5,
        allowResale: true,
        nsfw: false,
        public: true
      })
      assert.equal(validateSingleTokenPolicy({ explicit: true }).nsfw, true)
    })

    it('should throw ERR_POLICY_CONFLICT when nsfw/explicit is combined with public', () => {
      for (const flags of [{ nsfw: true, public: true }, { explicit: true, public: true }]) {
        try {
          validateSingleTokenPolicy(flags)
          assert.fail('expected throw')
        } catch (err) {
          assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
        }
      }
    })
  })

  describe('#validateBulkItemPolicy', () => {
    it('should merge batch defaults with item policies', () => {
      const p = validateBulkItemPolicy({}, {
        flags: { maxCopies: '10', allowResale: true, gallery: true },
        index: 0
      })
      assert.deepEqual(p, {
        maxCopies: 10,
        allowResale: true,
        nsfw: false,
        public: false,
        addToGallery: true
      })

      assert.deepEqual(validateBulkItemPolicy(), {
        maxCopies: undefined,
        allowResale: false,
        nsfw: false,
        public: false,
        addToGallery: false
      })
    })

    it('should reject non-boolean allowResale in item or customData', () => {
      assert.throws(
        () => validateBulkItemPolicy({ allowResale: 'yes' }, { index: 1 }),
        /items\[1\]\.allowResale must be a boolean/
      )
      assert.throws(
        () => validateBulkItemPolicy({ customData: { allowResale: 1 } }, { index: 2 }),
        /items\[2\]\.customData\.allowResale must be a boolean/
      )
    })

    it('should reject explicit/NSFW combined with public or gallery', () => {
      try {
        validateBulkItemPolicy({ nsfw: true, public: true }, { index: 0 })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
      }

      try {
        validateBulkItemPolicy({ metadata: { isPubliclyAvailable: true } }, { flags: { explicit: true }, index: 0 })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
      }

      try {
        validateBulkItemPolicy({ explicit: true, addToGallery: true }, { index: 0 })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
      }

      try {
        validateBulkItemPolicy({ nsfw: true }, { flags: { gallery: true }, index: 0 })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
      }
    })
  })

  describe('#checkAppendItemPolicies', () => {
    it('should reject explicit/NSFW items with ERR_POLICY_CONFLICT', () => {
      for (const bad of [{ nsfw: true }, { explicit: true }, { customData: { nsfw: true } }]) {
        try {
          checkAppendItemPolicies([bad])
          assert.fail('expected throw')
        } catch (err) {
          assert.equal(err.code, ERROR_CODES.ERR_POLICY_CONFLICT)
        }
      }
    })

    it('should warn when append items specify template-inherited fields', () => {
      const warn = sinon.stub()
      checkAppendItemPolicies([
        null,
        { maxCopies: 5, allowResale: true, public: true, addToGallery: true },
        { customData: { maxCopies: 2, allowResale: true }, metadata: { isPubliclyAvailable: true } }
      ], { onWarn: warn })

      sinon.assert.calledTwice(warn)
      assert.include(warn.firstCall.args[0], 'maxCopies')
      assert.include(warn.firstCall.args[0], 'allowResale')
      assert.include(warn.firstCall.args[0], 'public')
      assert.include(warn.firstCall.args[0], 'addToGallery')
    })

    it('should succeed silently when no policies or no onWarn callback provided', () => {
      checkAppendItemPolicies()
      checkAppendItemPolicies([{ public: true }])
    })
  })
})
