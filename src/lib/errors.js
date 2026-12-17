/*
  Standardized CLI error types, error codes, sensitive-field scrubbing, and
  error normalization for machine-readable --json output.
*/

const ERROR_CODES = Object.freeze({
  ERR_VALIDATION: 'ERR_VALIDATION',
  ERR_POLICY_CONFLICT: 'ERR_POLICY_CONFLICT',
  ERR_AUTH: 'ERR_AUTH',
  ERR_INSUFFICIENT_CREDITS: 'ERR_INSUFFICIENT_CREDITS',
  ERR_FILE_NOT_FOUND: 'ERR_FILE_NOT_FOUND',
  ERR_THUMBNAIL: 'ERR_THUMBNAIL',
  ERR_TIMEOUT: 'ERR_TIMEOUT',
  ERR_API: 'ERR_API',
  ERR_NETWORK: 'ERR_NETWORK',
  ERR_UNKNOWN: 'ERR_UNKNOWN'
})

const VALID_ERROR_CODE_SET = new Set(Object.values(ERROR_CODES))

const NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ERR_NETWORK'
])

const SENSITIVE_KEYS = new Set([
  'mnemonic',
  'wif',
  'password',
  'emailVerificationCode'
])

class CliError extends Error {
  constructor (code, message, { status = null, details = null } = {}) {
    super(message)
    this.name = 'CliError'
    this.code = VALID_ERROR_CODE_SET.has(code) ? code : ERROR_CODES.ERR_UNKNOWN
    this.status = status
    this.details = details
  }
}

function stripSensitiveFields (value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripSensitiveFields(item))
  }
  const clean = {}
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(k)) continue
    clean[k] = stripSensitiveFields(v)
  }
  return clean
}

function extractApiMessage (data, fallback) {
  if (typeof data === 'string' && data.trim() !== '') return data
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string' && data.error.trim() !== '') return data.error
    if (typeof data.message === 'string' && data.message.trim() !== '') return data.message
  }
  return fallback || 'API request failed.'
}

function normalizeError (err) {
  if (err instanceof CliError) {
    return {
      code: err.code,
      message: err.message,
      status: err.status,
      details: stripSensitiveFields(err.details)
    }
  }

  if (err && typeof err === 'object' && err.response) {
    const status = typeof err.response.status === 'number' ? err.response.status : null
    const rawData = err.response.data ?? null
    const safeDetails = stripSensitiveFields(rawData)
    const message = extractApiMessage(safeDetails, err.message)

    let code = ERROR_CODES.ERR_API
    if (status === 401 || status === 403) {
      code = ERROR_CODES.ERR_AUTH
    } else if (status === 422 && /credit/i.test(message)) {
      code = ERROR_CODES.ERR_INSUFFICIENT_CREDITS
    }

    return {
      code,
      message,
      status,
      details: safeDetails
    }
  }

  if (err && typeof err === 'object' && NETWORK_ERROR_CODES.has(err.code)) {
    return {
      code: ERROR_CODES.ERR_NETWORK,
      message: err.message || 'Network error.',
      status: null,
      details: { errno: err.code }
    }
  }

  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message !== '') {
    const msg = err.message
    let code = ERROR_CODES.ERR_UNKNOWN
    if (VALID_ERROR_CODE_SET.has(err.code)) {
      code = err.code
    } else if (/User data not found|No JWT in session|No user id in session/i.test(msg)) {
      code = ERROR_CODES.ERR_AUTH
    } else if (err.code === 'ENOENT' || (/not found/i.test(msg) && /file|thumbnail|manifest/i.test(msg))) {
      code = ERROR_CODES.ERR_FILE_NOT_FOUND
    }
    return {
      code,
      message: msg,
      status: null,
      details: null
    }
  }

  return {
    code: ERROR_CODES.ERR_UNKNOWN,
    message: typeof err === 'string' && err !== '' ? err : 'An unknown error occurred.',
    status: null,
    details: null
  }
}

export {
  ERROR_CODES,
  CliError,
  stripSensitiveFields,
  normalizeError
}
