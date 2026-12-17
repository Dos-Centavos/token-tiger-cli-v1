/*
  Shared token policy validation and enforcement for maxCopies, allowResale,
  and explicit/NSFW privacy & gallery guardrails.
*/

import { CliError, ERROR_CODES } from './errors.js'

function parseMaxCopies (value, fieldLabel = '--max-copies') {
  if (value === undefined || value === null || value === '') {
    return undefined
  }

  let parsed = NaN
  if (typeof value === 'number') {
    parsed = value
  } else if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      parsed = Number(trimmed)
    }
  }

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new CliError(
      ERROR_CODES.ERR_VALIDATION,
      `${fieldLabel} must be a positive integer (>= 1).`
    )
  }

  return parsed
}

function resolveExplicitFlag ({ nsfw, explicit, customDataNsfw, label = '' } = {}) {
  const prefix = label ? `${label}: ` : ''

  if (nsfw !== undefined && nsfw !== null && typeof nsfw !== 'boolean') {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `${prefix}nsfw must be a boolean.`)
  }
  if (explicit !== undefined && explicit !== null && typeof explicit !== 'boolean') {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `${prefix}explicit must be a boolean.`)
  }
  if (typeof nsfw === 'boolean' && typeof explicit === 'boolean' && nsfw !== explicit) {
    throw new CliError(
      ERROR_CODES.ERR_VALIDATION,
      `${prefix}conflicting nsfw (${nsfw}) and explicit (${explicit}) values.`
    )
  }

  return Boolean(nsfw || explicit || customDataNsfw)
}

function validateSingleTokenPolicy (flags = {}) {
  const maxCopies = parseMaxCopies(flags.maxCopies, '--max-copies')
  const allowResale = Boolean(flags.allowResale)
  const nsfw = Boolean(flags.nsfw || flags.explicit)
  const isPublic = Boolean(flags.public)

  if (nsfw && isPublic) {
    throw new CliError(
      ERROR_CODES.ERR_POLICY_CONFLICT,
      '--nsfw / --explicit tokens cannot be marked --public.'
    )
  }

  return {
    maxCopies,
    allowResale,
    nsfw,
    public: isPublic
  }
}

function validateBulkItemPolicy (item = {}, { flags = {}, index = 0 } = {}) {
  const prefix = `items[${index}]`

  const itemMaxCopies = parseMaxCopies(item.maxCopies, `${prefix}.maxCopies`)
  const customMaxCopies = parseMaxCopies(item.customData?.maxCopies, `${prefix}.customData.maxCopies`)
  const flagMaxCopies = parseMaxCopies(flags.maxCopies, '--max-copies')
  const maxCopies = customMaxCopies ?? itemMaxCopies ?? flagMaxCopies

  if (item.allowResale !== undefined && item.allowResale !== null && typeof item.allowResale !== 'boolean') {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `${prefix}.allowResale must be a boolean.`)
  }
  if (
    item.customData?.allowResale !== undefined &&
    item.customData?.allowResale !== null &&
    typeof item.customData.allowResale !== 'boolean'
  ) {
    throw new CliError(ERROR_CODES.ERR_VALIDATION, `${prefix}.customData.allowResale must be a boolean.`)
  }
  const allowResale = Boolean(
    item.customData?.allowResale ?? item.allowResale ?? flags.allowResale ?? false
  )

  const itemExplicit = resolveExplicitFlag({
    nsfw: item.nsfw,
    explicit: item.explicit,
    customDataNsfw: item.customData?.nsfw,
    label: prefix
  })
  const isExplicit = Boolean(itemExplicit || flags.nsfw || flags.explicit)

  const wantsPublic = item.public === true || item.metadata?.isPubliclyAvailable === true
  const wantsGallery = item.addToGallery === true || flags.gallery === true

  if (isExplicit && wantsPublic) {
    throw new CliError(
      ERROR_CODES.ERR_POLICY_CONFLICT,
      `${prefix}: explicit/NSFW tokens cannot set public=true.`
    )
  }
  if (isExplicit && wantsGallery) {
    throw new CliError(
      ERROR_CODES.ERR_POLICY_CONFLICT,
      `${prefix}: explicit/NSFW tokens cannot be added to the gallery.`
    )
  }

  return {
    maxCopies,
    allowResale,
    nsfw: isExplicit,
    public: wantsPublic,
    addToGallery: wantsGallery
  }
}

function checkAppendItemPolicies (items = [], { onWarn } = {}) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {}
    const isExplicit = Boolean(item.nsfw || item.explicit || item.customData?.nsfw)
    if (isExplicit) {
      throw new CliError(
        ERROR_CODES.ERR_POLICY_CONFLICT,
        `items[${i}]: explicit/NSFW items cannot be appended to an existing batch because appended items inherit the batch template.`
      )
    }

    const ignoredFields = []
    if (item.maxCopies !== undefined || item.customData?.maxCopies !== undefined) ignoredFields.push('maxCopies')
    if (item.allowResale === true || item.customData?.allowResale === true) ignoredFields.push('allowResale')
    if (item.public === true || item.metadata?.isPubliclyAvailable === true) ignoredFields.push('public')
    if (item.addToGallery === true) ignoredFields.push('addToGallery')

    if (ignoredFields.length > 0 && typeof onWarn === 'function') {
      onWarn(
        `[append-bulk-tokens] Warning: items[${i}] specifies ${ignoredFields.join(', ')}, which will be ignored because appended items inherit the batch template.`
      )
    }
  }
}

export {
  parseMaxCopies,
  resolveExplicitFlag,
  validateSingleTokenPolicy,
  validateBulkItemPolicy,
  checkAppendItemPolicies
}
