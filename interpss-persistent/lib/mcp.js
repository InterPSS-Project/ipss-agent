#!/usr/bin/env node
// Standalone InterPSS MCP server (1.1.0) — stdio transport.
//
// Serves the eight chat tools that `lib/index.js` gives the DeepSeek Harness
// agent over the Model Context Protocol, so Claude Desktop, Cursor, another
// harness or a bare pipe can drive InterPSS with no DSH process running.
//
//   interpss-mcp [--workspace <dir>] [--jar <path>] [--xmx <size>] [--log <file>]
//   env: IPSS_WORKSPACE, IPSS_UBER_JAR, IPSS_XMX
//
// The tool bodies are the DSH ones, imported from `./index.js` through
// `createChatToolDefinitions`; nothing here re-declares a name, description or
// schema. This process owns its own JVM and its own base/copy state, which is
// independent of the InterPSS tab when DSH is also running.
//
// stdout belongs to the protocol: every byte written there must be a JSON-RPC
// frame. Anything diagnostic goes to stderr (or `--log`).
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'

import { serveStdio } from '@modelcontextprotocol/server/stdio'

import { createChatToolDefinitions, resolveUberJar } from './index.js'
import { createHeadlessContext, createSerialQueue } from './headless.js'
import { createInterpssMcpServer } from './mcp-runtime.js'

const PACKAGE_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch (e) {
    return '0.0.0'
  }
})()

const INSTRUCTIONS =
  'InterPSS power-system simulation. This server owns its own bridge: there is no '
  + 'InterPSS tab here, and the case loaded with interpss_case_load is the case later '
  + 'calls act on. Load a case first (or pass `case` on any tool, which loads on demand), '
  + 'then run an AC load flow, a DC contingency analysis (N-1), or the generator '
  + 'redispatch. interpss_case_copy creates a working copy; tools with onCopy act on it '
  + 'and leave the base case alone.'

const USAGE = [
  'interpss-mcp — InterPSS simulation tools over MCP (stdio)',
  '',
  'Usage: interpss-mcp [options]',
  '',
  'Options:',
  '  -w, --workspace <dir>  InterPSS workspace root (default: cwd, or IPSS_WORKSPACE)',
  '      --jar <path>       InterPSS uber JAR (default: target/ipss-agent-cmd-*-uber.jar)',
  '      --xmx <size>       JVM max heap, e.g. 4g (default: 8g, or IPSS_XMX)',
  '      --log <file>       append diagnostics to this file as well as stderr',
  '      --version          print the server version and exit',
  '  -h, --help             print this help and exit',
  '',
  'The workspace must contain wspace/ and a built target/ipss-agent-cmd-*-uber.jar.',
].join('\n')

// --- CLI -------------------------------------------------------------------
function parseArgs(argv) {
  const parsed = {
    workspace: typeof process.env.IPSS_WORKSPACE === 'string' ? process.env.IPSS_WORKSPACE : '',
    jar: typeof process.env.IPSS_UBER_JAR === 'string' ? process.env.IPSS_UBER_JAR : '',
    xmx: typeof process.env.IPSS_XMX === 'string' ? process.env.IPSS_XMX : '',
    log: '',
    version: false,
    help: false,
    error: '',
  }
  const takeValue = (argvList, index, inline) => {
    if (inline !== null) return { value: inline, next: index }
    return { value: argvList[index + 1] === undefined ? '' : argvList[index + 1], next: index + 1 }
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const eq = arg.indexOf('=')
    const name = eq > 0 ? arg.slice(0, eq) : arg
    const inline = eq > 0 ? arg.slice(eq + 1) : null
    if (name === '-w' || name === '--workspace') {
      const taken = takeValue(argv, i, inline)
      parsed.workspace = taken.value
      i = taken.next
    } else if (name === '--jar') {
      const taken = takeValue(argv, i, inline)
      parsed.jar = taken.value
      i = taken.next
    } else if (name === '--xmx') {
      const taken = takeValue(argv, i, inline)
      parsed.xmx = taken.value
      i = taken.next
    } else if (name === '--log') {
      const taken = takeValue(argv, i, inline)
      parsed.log = taken.value
      i = taken.next
    } else if (name === '--version') {
      parsed.version = true
    } else if (name === '-h' || name === '--help') {
      parsed.help = true
    } else {
      parsed.error = 'unknown argument: ' + arg
    }
  }
  return parsed
}

// --- diagnostics -----------------------------------------------------------
// Never stdout: a stray line there breaks the JSON-RPC framing and the client
// drops the connection. `console.log` is redirected for the same reason, so any
// helper that logs cannot corrupt the stream.
let logFile = ''
function note(line) {
  const text = '[interpss-mcp] ' + line + '\n'
  try { process.stderr.write(text) } catch (e) {}
  if (logFile !== '') {
    try { appendFileSync(logFile, text) } catch (e) {}
  }
}

// --- main ------------------------------------------------------------------
function main() {
  const cli = parseArgs(process.argv.slice(2))
  if (cli.help) {
    process.stdout.write(USAGE + '\n')
    return
  }
  if (cli.version) {
    process.stdout.write(PACKAGE_VERSION + '\n')
    return
  }
  if (cli.error !== '') {
    note(cli.error)
    process.stderr.write(USAGE + '\n')
    process.exitCode = 2
    return
  }

  // stderr only from here on: stdout is the protocol.
  console.log = console.error
  console.info = console.error
  if (cli.log !== '') logFile = resolvePath(cli.log)

  const root = cli.workspace !== '' ? resolvePath(cli.workspace) : process.cwd()
  if (!existsSync(root + '/wspace')) {
    note('workspace "' + root + '" has no wspace/ directory; pass --workspace pointing at an '
      + 'InterPSS workspace (one that contains wspace/ and target/)')
    process.exitCode = 2
    return
  }
  const jar = cli.jar !== '' ? resolvePath(cli.jar) : resolveUberJar(root)
  if (!existsSync(jar)) {
    note('no InterPSS uber JAR at "' + jar + '"; build it with ./mvnw -q clean package, '
      + 'or pass --jar <path>')
    process.exitCode = 2
    return
  }
  if (cli.xmx !== '') process.env.IPSS_XMX = cli.xmx
  process.env.IPSS_UBER_JAR = jar
  // stdout is the JSON-RPC channel: the JVM must not write its log4j2 Console
  // output there (the file appender under wspace/logs/ keeps every line).
  if (process.env.IPSS_LOG_CONSOLE === undefined) process.env.IPSS_LOG_CONSOLE = 'off'

  const ctx = createHeadlessContext({ root })
  const definitions = createChatToolDefinitions(ctx)
  const enqueue = createSerialQueue()
  const { server, tools } = createInterpssMcpServer({
    name: 'interpss',
    version: PACKAGE_VERSION,
    instructions: INSTRUCTIONS,
    definitions,
    onLog: note,
    execute: (definition, args) => enqueue(
      () => definition.execute(args, { agent: { id: 'mcp' } }),
    ),
  })

  const handle = serveStdio(() => server, {
    onerror: (error) => note('transport error: ' + (error && error.message ? error.message : String(error))),
  })

  process.on('SIGINT', () => { handle.close().finally(() => process.exit(0)) })
  process.on('SIGTERM', () => { handle.close().finally(() => process.exit(0)) })
  process.on('uncaughtException', (error) => note('uncaught: ' + (error && error.stack ? error.stack : String(error))))
  process.on('unhandledRejection', (error) => note('unhandled: ' + (error && error.stack ? error.stack : String(error))))
  // The MCP stdio binding expects a server to exit when its stdin closes; the
  // JVM keeps its own threads alive, so this cannot rely on the event loop emptying.
  process.stdin.on('end', () => { setTimeout(() => process.exit(0), 100) })

  note('serving ' + tools.length + ' tools; workspace=' + root + '; jar=' + jar)
}

main()
