/*
  Show API base URL and login status (saved session email when logged in).
*/

// Global npm libraries
import Table from 'cli-table'

// Local libraries
import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import CliOutput from '../lib/output.js'

const appUtils = new AppUtils()

class Info {
  constructor () {
    this.Table = Table
    this.config = config
    this.appUtils = appUtils
    this.output = new CliOutput()

    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.resolveLoginState = this.resolveLoginState.bind(this)
    this.resolveLoginDisplay = this.resolveLoginDisplay.bind(this)
    this.buildTable = this.buildTable.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const { apiBaseUrl } = this.config

      if (this.output.isJson(flags)) {
        const state = await this.resolveLoginState({ quiet: true })
        this.output.success('info', {
          apiBaseUrl,
          loggedIn: state.loggedIn,
          email: state.email,
          userId: state.userId
        }, flags)
        return true
      }

      const loginDisplay = await this.resolveLoginDisplay()
      this.buildTable({ apiBaseUrl, loginDisplay })

      return true
    } catch (err) {
      this.output.error('info', err, flags, 'info')
      return 0
    }
  }

  validateFlags (_flags) {
    return true
  }

  async resolveLoginState ({ quiet = true } = {}) {
    try {
      const session = await this.appUtils.getSessionInfo('user.json', { quiet })
      if (!session.JWT) {
        return { loggedIn: false, email: null, userId: null }
      }
      const email = session.user?.email ?? null
      const userId = session.user?._id ?? session.user?.id ?? null
      return {
        loggedIn: true,
        email,
        userId: userId != null ? String(userId) : null
      }
    } catch {
      return { loggedIn: false, email: null, userId: null }
    }
  }

  async resolveLoginDisplay () {
    const state = await this.resolveLoginState({ quiet: true })
    if (!state.loggedIn) return 'not logged in'
    if (state.email) return `logged in as ${state.email}`
    return 'logged in'
  }

  buildTable ({ apiBaseUrl, loginDisplay }) {
    const table = new this.Table({
      head: ['Setting', 'Value'],
      colWidths: [28, 50]
    })

    table.push(
      ['API base URL', apiBaseUrl],
      ['Login', loginDisplay]
    )

    const tableStr = table.toString()
    console.log(tableStr)

    return tableStr
  }
}

export default Info
