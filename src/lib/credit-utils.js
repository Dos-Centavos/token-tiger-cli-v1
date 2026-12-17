/*
  Shared credit balance and bulk reservation helpers.
*/

import { CliError, ERROR_CODES } from './errors.js'

const CREDIT_COST_PER_MINT = 1

function roundCredits (value) {
  return Math.round(Number(value) * 100) / 100
}

async function fetchAvailableCredits (axiosInstance, base, jwt, userId) {
  const endpoint = `${base}/users/${userId}`
  const res = await axiosInstance.get(endpoint, {
    headers: { Authorization: `Bearer ${jwt}` }
  })
  const available = Number(res.data?.user?.credit?.available ?? 0)
  return roundCredits(available)
}

async function fetchReservedSummary (axiosInstance, base, jwt, userId) {
  const endpoint = `${base}/macro/payload/bulk/user/${encodeURIComponent(userId)}`
  const res = await axiosInstance.get(endpoint, {
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    }
  })

  const batches = Array.isArray(res.data?.batches) ? res.data.batches : []
  let queuedItems = 0
  let processingItems = 0
  let activeBatches = 0

  for (const batch of batches) {
    if (!batch) continue
    const queued = Number(batch.queued ?? 0)
    const processing = Number(batch.processing ?? 0)
    queuedItems += queued
    processingItems += processing
    if (queued + processing > 0) {
      activeBatches += 1
    }
  }

  const reservedCredits = roundCredits((queuedItems + processingItems) * CREDIT_COST_PER_MINT)

  return {
    queuedItems,
    processingItems,
    reservedCredits,
    activeBatches
  }
}

function assertSufficientCredits ({ availableCredits, requiredCredits }) {
  if (availableCredits < requiredCredits) {
    throw new CliError(
      ERROR_CODES.ERR_INSUFFICIENT_CREDITS,
      `Insufficient credits: need ${requiredCredits}, available ${availableCredits}.`,
      {
        details: {
          requiredCredits,
          availableCredits
        }
      }
    )
  }
}

export {
  CREDIT_COST_PER_MINT,
  roundCredits,
  fetchAvailableCredits,
  fetchReservedSummary,
  assertSufficientCredits
}
