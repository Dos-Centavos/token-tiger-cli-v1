/*
  Primary entry point for the Token Tiger CLI.
  Uses commander.js.
*/

// Global npm libraries
import { Command } from 'commander'

// Local libraries
import AppendBulkTokens from './src/commands/append-bulk-tokens.js'
import CheckBalance from './src/commands/check-balance.js'
import CreateBulkTokens from './src/commands/create-bulk-tokens.js'
import CreateCollection from './src/commands/create-collection.js'
import CreateSharableCollection from './src/commands/create-sharable-collection.js'
import CreateToken from './src/commands/create-token.js'
import CreateUser from './src/commands/create-user.js'
import ExportToken from './src/commands/export-token.js'
import Info from './src/commands/info.js'
import Login from './src/commands/login.js'
import ShowBulkBatch from './src/commands/show-bulk-batch.js'
import ShowBulkJobs from './src/commands/show-bulk-jobs.js'
import ShowCollectionTokens from './src/commands/show-collection-tokens.js'
import ShowCollections from './src/commands/show-collections.js'
import { ERROR_CODES } from './src/lib/errors.js'

// Instantiate subcommands
const appendBulkTokens = new AppendBulkTokens()
const checkBalance = new CheckBalance()
const createBulkTokens = new CreateBulkTokens()
const createCollection = new CreateCollection()
const createSharableCollection = new CreateSharableCollection()
const createToken = new CreateToken()
const createUser = new CreateUser()
const exportToken = new ExportToken()
const info = new Info()
const login = new Login()
const showBulkBatch = new ShowBulkBatch()
const showBulkJobs = new ShowBulkJobs()
const showCollections = new ShowCollections()
const showCollectionTokens = new ShowCollectionTokens()

function bindAction (commandName, instance) {
  return async function (...args) {
    const cmd = args[args.length - 1]
    const flags = typeof cmd?.optsWithGlobals === 'function'
      ? cmd.optsWithGlobals()
      : (args[0] || {})
    const ok = await instance.run(flags)
    if (ok !== true) {
      process.exitCode = 1
    }
  }
}

const program = new Command()

program
  .name('token-tiger')
  .description('Token Tiger CLI — auth, collections, single & bulk tokenization.')
  .option('--json', 'emit a single machine-readable JSON object to stdout', false)

program.command('check-balance')
  .description('Check available credits (and optionally reserved bulk credits)')
  .option('--detailed', 'include reserved bulk credits breakdown', false)
  .action(bindAction('check-balance', checkBalance))

program.command('create-collection')
  .description('Create a new collection')
  .requiredOption('-n, --name <string>', 'collection label')
  .option('-t, --tokens-type <number>', 'optional collection type: 1 (standard SLP / NFT) or 65 (Type-65 NFT Group + Child)')
  .action(bindAction('create-collection', createCollection))

program.command('create-sharable-collection')
  .description('Create a sharable NFT collection')
  .requiredOption('-n, --name <string>', 'collection label')
  .option('--public', 'collection is publicly discoverable', false)
  .action(bindAction('create-sharable-collection', createSharableCollection))

program.command('create-user')
  .description('Create an account and save session')
  .requiredOption('-e, --email <string>', 'account email')
  .requiredOption('-p, --password <string>', 'account password')
  .action(bindAction('create-user', createUser))

program.command('create-token')
  .description('Create an NFT (upload via Tus, metadata, tokenize)')
  .requiredOption('-n, --name <string>', 'token title')
  .requiredOption('-f, --file <path>', 'path to main asset file')
  .option('-t, --thumbnail <path>', 'path to thumbnail image (optional; auto-generated if omitted)')
  .option('--default-thumbnail <path>', 'fallback thumbnail image for non-image assets')
  .option('-c, --collection <id>', 'collection id; if omitted, uses your last NFT collection or creates one.')
  .option('-u, --url <string>', 'issuer / profile URL', '')
  .option('-d, --description <string>', 'about text', '')
  .option('--nsfw', 'mark sensitive/NSFW content', false)
  .option('--explicit', 'mark explicit/NSFW content (alias for --nsfw)', false)
  .option('--max-copies <n>', 'maximum copies policy (positive integer)')
  .option('--allow-resale', 'allow resale policy', false)
  .option('--skip-gallery', 'do not add token to inbox gallery', false)
  .option('--skip-balance-check', 'skip credit pre-flight balance check', false)
  .option('-p, --public', 'mark metadata as publicly available', false)
  .option('-a, --address <string>', 'optional destination address for tokenization')
  .action(bindAction('create-token', createToken))

program.command('create-bulk-tokens')
  .description('Queue a bulk tokenization batch (upload via Tus, then POST /macro/payload/bulk)')
  .requiredOption('-m, --manifest <path>', 'JSON manifest describing the batch (or - for stdin)')
  .option('-c, --collection <id>', 'collection id; overrides manifest.collection; if omitted, uses your last NFT collection or creates one.')
  .option('-a, --address <string>', 'default destination address for items without one')
  .option('--default-thumbnail <path>', 'fallback thumbnail image for non-image assets')
  .option('--gallery', 'add every item to the API inbox gallery', false)
  .option('--nsfw', 'mark all items as NSFW/explicit content', false)
  .option('--explicit', 'mark all items as explicit/NSFW content (alias for --nsfw)', false)
  .option('--max-copies <n>', 'default maximum copies policy for items (positive integer)')
  .option('--allow-resale', 'default allow-resale policy for items', false)
  .option('--skip-balance-check', 'skip credit pre-flight balance check', false)
  .option('--dry-run', 'validate and print the plan without uploading or queueing', false)
  .action(bindAction('create-bulk-tokens', createBulkTokens))

program.command('append-bulk-tokens')
  .description('Append items to an existing bulk batch (upload via Tus, then POST .../items)')
  .requiredOption('-b, --batch <id>', 'batch id to append to')
  .requiredOption('-m, --manifest <path>', 'JSON manifest describing the items to append (or - for stdin)')
  .option('--default-thumbnail <path>', 'fallback thumbnail image for non-image assets')
  .option('--skip-balance-check', 'skip credit pre-flight balance check', false)
  .option('--dry-run', 'validate and print the plan without uploading or queueing', false)
  .action(bindAction('append-bulk-tokens', appendBulkTokens))

program.command('show-bulk-batch')
  .description('Show one bulk batch, optionally polling until every item finishes')
  .requiredOption('-b, --batch <id>', 'batch id to inspect')
  .option('--watch', 'poll until every item is completed or failed', false)
  .option('--interval <seconds>', 'poll interval in seconds', '15')
  .option('--timeout <seconds>', 'stop watching after N seconds (0 = no timeout)', '0')
  .action(bindAction('show-bulk-batch', showBulkBatch))

program.command('show-bulk-jobs')
  .description('List your bulk tokenization jobs and per-batch status counts')
  .option('--status <status>', 'filter by queued, processing, completed, or failed')
  .option('--project <id>', 'filter by collection / project id')
  .action(bindAction('show-bulk-jobs', showBulkJobs))

program.command('export-token')
  .description('Export a token from a collection to an SLP or BCH wallet address')
  .requiredOption('-c, --collection <id>', 'Collection ID currently holding the token')
  .requiredOption('-t, --token-id <string>', 'token id to send')
  .requiredOption('-a, --address <string>', 'destination simpleledger: or bitcoincash: address')
  .action(bindAction('export-token', exportToken))

program.command('info')
  .description('Show login status')
  .action(bindAction('info', info))

program.command('login')
  .description('Sign in and save session')
  .requiredOption('-e, --email <string>', 'account email')
  .requiredOption('-p, --password <string>', 'account password')
  .action(bindAction('login', login))

program.command('show-collections')
  .description('List your collections and sharable collections')
  .action(bindAction('show-collections', showCollections))

program.command('show-collection-tokens')
  .description('List tokens for a collection or sharable collection by id')
  .requiredOption('-i, --id <string>', 'collection id (24 hex) or sharable public id (digits)')
  .action(bindAction('show-collection-tokens', showCollectionTokens))

const isJsonMode = process.argv.includes('--json')
if (isJsonMode) {
  program.exitOverride()
  program.configureOutput({ writeErr: () => {} })
  for (const cmd of program.commands) {
    cmd.exitOverride()
    cmd.configureOutput({ writeErr: () => {} })
  }
}

try {
  await program.parseAsync(process.argv)
} catch (err) {
  if (isJsonMode && err?.code !== 'commander.helpDisplayed' && err?.code !== 'commander.version') {
    const knownCommands = new Set(program.commands.map((c) => c.name()))
    const cmdArg = process.argv.slice(2).find((a) => knownCommands.has(a)) || 'token-tiger'
    const message = String(err?.message || 'Invalid command arguments.').replace(/^error:\s*/i, '')
    console.log(JSON.stringify({
      ok: false,
      command: cmdArg,
      error: {
        code: ERROR_CODES.ERR_VALIDATION,
        message,
        status: null,
        details: err?.code ? { commanderCode: err.code } : null
      }
    }))
    process.exitCode = 1
  } else if (err?.exitCode !== undefined && err.exitCode !== 0) {
    process.exitCode = err.exitCode
  }
}
