/*
  Centralized CLI output helper supporting human mode and --json single-envelope mode.
*/

import { normalizeError, stripSensitiveFields } from './errors.js'

class CliOutput {
  constructor () {
    this.isJson = this.isJson.bind(this)
    this.log = this.log.bind(this)
    this.success = this.success.bind(this)
    this.error = this.error.bind(this)
  }

  isJson (flags) {
    return Boolean(flags?.json)
  }

  log (flags, ...args) {
    if (!this.isJson(flags)) {
      console.log(...args)
    }
  }

  success (command, data, flags) {
    if (this.isJson(flags)) {
      const envelope = {
        ok: true,
        command,
        data: stripSensitiveFields(data)
      }
      console.log(JSON.stringify(envelope))
    }
  }

  error (command, err, flags, context = `${command}/run()`) {
    if (this.isJson(flags)) {
      const normalized = normalizeError(err)
      const envelope = {
        ok: false,
        command,
        error: normalized
      }
      console.log(JSON.stringify(envelope))
      return normalized
    }

    if (err?.response?.data) {
      console.log(JSON.stringify(stripSensitiveFields(err.response.data), null, 2))
    } else if (err?.message) {
      console.log(err.message)
    } else {
      console.log(`Error in ${context}: `, err)
    }
    return null
  }
}

export default CliOutput
