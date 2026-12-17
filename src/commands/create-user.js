/*
    Create a Token Tiger account (POST /users) and persist session like login.
*/

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

import axios from 'axios'

const appUtils = new AppUtils()

class CreateUser {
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

      return await this.createUser(filename, flags.email, flags.password, flags)
    } catch (err) {
      this.output.error('create-user', err, flags, 'create-user.js/run()')
      return 0
    }
  }

  async createUser (filename, email, password, flags = {}) {
    try {
      const base = this.config.apiBaseUrl.replace(/\/$/, '')
      const endpoint = `${base}/users`
      const result = await this.axios.post(endpoint, {
        user: {
          email,
          password
        }
      })
      const JWT = result.data.token
      const user = result.data.user
      const data = {
        JWT,
        projects: user.projects,
        user
      }
      await this.appUtils.saveUserData(filename, data)

      if (this.output.isJson(flags)) {
        const userId = user?._id ?? user?.id ?? null
        this.output.success('create-user', {
          email: user?.email ?? email,
          userId: userId != null ? String(userId) : null,
          token: JWT
        }, flags)
      } else {
        console.log('User created successfully!')
        console.log(`JWT : ${JWT}`)
      }
      return true
    } catch (err) {
      if (!this.output.isJson(flags)) {
        if (err.response?.data) {
          console.log(JSON.stringify(err.response.data, null, 2))
        } else {
          console.log('Error in createUser().', err.message)
        }
      }
      throw err
    }
  }

  validateFlags (flags = {}) {
    const { email, password } = flags
    if (!email || email === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide an email with the -e flag.')
    }
    if (!password || password === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide a password with the -p flag.')
    }

    return true
  }
}

export default CreateUser
