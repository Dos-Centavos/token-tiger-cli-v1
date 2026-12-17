/*
    Log into pearson api
*/

import config from '../../config/index.js'
import AppUtils from '../lib/app-utils.js'
import { CliError, ERROR_CODES } from '../lib/errors.js'
import CliOutput from '../lib/output.js'

import fs from 'fs'
import axios from 'axios'

const appUtils = new AppUtils()

class Login {
  constructor () {
    this.fs = fs
    this.config = config
    this.axios = axios
    this.appUtils = appUtils
    this.output = new CliOutput()
    this.run = this.run.bind(this)
  }

  async run (flags = {}) {
    try {
      // Validate input flags
      this.validateFlags(flags)

      const filename = 'user.json'

      return await this.login(filename, flags.email, flags.password, flags)
    } catch (err) {
      this.output.error('login', err, flags, 'login.js/run()')
      return 0
    }
  }

  async login (filename, email, password, flags = {}) {
    try {
      const base = this.config.apiBaseUrl.replace(/\/$/, '')
      const endpoint = `${base}/auth`
      const result = await this.axios.post(endpoint, {
        email,
        password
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
        this.output.success('login', {
          email: user?.email ?? email,
          userId: userId != null ? String(userId) : null,
          token: JWT
        }, flags)
      } else {
        console.log('Login success!')
        console.log(`JWT : ${JWT}`)
      }
      return true
    } catch (err) {
      if (err.code !== 'EEXIT' && !this.output.isJson(flags)) {
        console.log('Error in login().')
      }
      throw err
    }
  }

  // Validate the proper flags are passed in.
  validateFlags (flags = {}) {
    const { email, password } = flags
    if (!email || email === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide an email with the -e flag.')
    }
    if (!password || password === '') {
      throw new CliError(ERROR_CODES.ERR_VALIDATION, 'You must provide an password with the -p flag.')
    }

    return true
  }
}

export default Login
