/*
  Integration tests for the Token Tiger CLI (real process, no stubs).
*/

// npm libraries
import { execSync, spawnSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'

import { assert } from 'chai'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.join(__dirname, '..', '..')
const cliEntry = path.join(projectRoot, 'token-tiger-cli.js')

describe('#token-tiger-cli.js', () => {
  describe('#info', () => {
    it('should print API base URL and login rows', () => {
      const out = execSync(`node "${cliEntry}" info`, {
        encoding: 'utf8',
        cwd: projectRoot
      })

      assert.include(out, 'API base URL')
      assert.include(out, 'Login')
    })

    it('should emit a valid JSON envelope with --json before or after subcommand', () => {
      for (const args of [['info', '--json'], ['--json', 'info']]) {
        const res = spawnSync(process.execPath, [cliEntry, ...args], {
          encoding: 'utf8',
          cwd: projectRoot
        })

        assert.equal(res.status, 0)
        const parsed = JSON.parse(res.stdout)
        assert.equal(parsed.ok, true)
        assert.equal(parsed.command, 'info')
        assert.isString(parsed.data.apiBaseUrl)
        assert.isBoolean(parsed.data.loggedIn)
      }
    })
  })

  describe('#exit codes and --json error envelopes', () => {
    it('should exit 1 and emit ERR_VALIDATION JSON on missing required Commander options', () => {
      const res = spawnSync(process.execPath, [cliEntry, 'create-token', '--json'], {
        encoding: 'utf8',
        cwd: projectRoot
      })

      assert.equal(res.status, 1)
      const parsed = JSON.parse(res.stdout)
      assert.equal(parsed.ok, false)
      assert.equal(parsed.command, 'create-token')
      assert.equal(parsed.error.code, 'ERR_VALIDATION')
    })

    it('should exit 1 and emit ERR_POLICY_CONFLICT JSON when --explicit is combined with --public', () => {
      const res = spawnSync(
        process.execPath,
        [cliEntry, 'create-token', '-n', 'Test', '-f', path.join(projectRoot, 'package.json'), '--explicit', '--public', '--json'],
        {
          encoding: 'utf8',
          cwd: projectRoot
        }
      )

      assert.equal(res.status, 1)
      const parsed = JSON.parse(res.stdout)
      assert.equal(parsed.ok, false)
      assert.equal(parsed.command, 'create-token')
      assert.equal(parsed.error.code, 'ERR_POLICY_CONFLICT')
    })
  })
})
