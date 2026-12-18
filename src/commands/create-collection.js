/*
  Create a collection — same body shape as token-tiger-v1 newProject().
*/

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

import axios from 'axios'

const appUtils = new AppUtils()

const ALLOWED_PROJECT_TOKENS_TYPES = Object.freeze([1, 65])

class CreateCollection {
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

      const filename = 'user.json'
      const session = await this.appUtils.getSessionInfo(filename, { quiet: this.output.isJson(flags) })
      const jwt = session.JWT
      if (!jwt) {
        throw new CliError(ERROR_CODES.ERR_AUTH, 'No JWT in session. Run login first.')
      }

      const base = this.config.apiBaseUrl.replace(/\/$/, '')
      const endpoint = `${base}/projects/`
      const project = {
        schemaVersion: 1,
        projectLabel: flags.name.trim()
      }
      if (this.shouldIncludeTokensType(flags)) {
        project.tokensType = Number(flags.tokensType)
      }

      const res = await this.axios.post(
        endpoint,
        { project },
        {
          headers: {
            Authorization: `Bearer ${jwt}`,
            'Content-Type': 'application/json'
          }
        }
      )
      const data = res.data
      if (!data?.success || !data.project?._id) {
        throw new CliError(ERROR_CODES.ERR_API, 'Failed to create collection.')
      }

      const id = data.project._id
      await this.persistProjectOnSession(session, id, filename)

      const label =
        data.project.projectLabel != null && String(data.project.projectLabel).trim() !== ''
          ? String(data.project.projectLabel).trim()
          : project.projectLabel
      const tokensType = data.project.tokensType ?? project.tokensType ?? null

      if (this.output.isJson(flags)) {
        this.output.success('create-collection', {
          collectionId: String(id),
          label,
          tokensType
        }, flags)
      } else {
        console.log('Collection created successfully.')
        console.log(`Collection id: ${id}`)
        console.log(`Label: ${label}`)
      }
      return true
    } catch (err) {
      this.output.error('create-collection', err, flags, 'create-collection/run()')
      return 0
    }
  }

  shouldIncludeTokensType (flags) {
    if (flags.tokensType === undefined || flags.tokensType === null) return false
    if (typeof flags.tokensType === 'string' && flags.tokensType.trim() === '') return false
    return true
  }

  validateFlags (flags = {}) {
    if (!flags.name || String(flags.name).trim() === '') {
      throw new CliError(
        ERROR_CODES.ERR_VALIDATION,
        'You must provide a collection name with -n / --name.'
      )
    }
    if (this.shouldIncludeTokensType(flags)) {
      const n = Number(flags.tokensType)
      if (!ALLOWED_PROJECT_TOKENS_TYPES.includes(n)) {
        throw new CliError(
          ERROR_CODES.ERR_VALIDATION,
          'tokens-type must be 1 or 65 (integer). Omit the flag if the API should choose a default.'
        )
      }
    }
    return true
  }

  async persistProjectOnSession (session, id, filename) {
    if (!session.projects) session.projects = []
    if (!session.projects.includes(id)) session.projects.push(id)
    if (session.user) {
      if (!Array.isArray(session.user.projects)) session.user.projects = []
      if (!session.user.projects.includes(id)) session.user.projects.push(id)
    }
    await this.appUtils.saveUserData(filename, session)
  }
}

export default CreateCollection
