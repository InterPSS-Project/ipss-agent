// Shared MCP runtime used by the standalone `interpss-mcp` server and the
// Codex Desktop adapter. This module deliberately owns no workspace or JVM
// state: callers provide the tool definitions and the execution function.
import { Server } from '@modelcontextprotocol/server'

function typeProblem(spec, value, key) {
  const type = spec && typeof spec.type === 'string' ? spec.type : ''
  if (type === 'string' && typeof value !== 'string') return 'argument "' + key + '" must be a string'
  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
    return 'argument "' + key + '" must be a number'
  }
  if (type === 'integer' && !Number.isInteger(value)) return 'argument "' + key + '" must be an integer'
  if (type === 'boolean' && typeof value !== 'boolean') {
    return 'argument "' + key + '" must be a boolean'
  }
  if (type === 'array' && !Array.isArray(value)) return 'argument "' + key + '" must be an array'
  if (type === 'object' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
    return 'argument "' + key + '" must be an object'
  }
  if (Array.isArray(spec && spec.enum) && spec.enum.indexOf(value) < 0) {
    return 'argument "' + key + '" must be one of: ' + spec.enum.join(', ')
  }
  return null
}

export function checkArguments(schema, raw) {
  const value = raw === undefined || raw === null ? {} : raw
  if (typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'arguments must be an object' }
  const properties = schema && typeof schema.properties === 'object' ? schema.properties : {}
  if (schema && schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) continue
      return { ok: false, error: 'unknown argument: ' + key }
    }
  }
  const required = Array.isArray(schema && schema.required) ? schema.required : []
  for (const key of required) {
    if (Object.prototype.hasOwnProperty.call(value, key)) continue
    return { ok: false, error: 'missing required argument: ' + key }
  }
  for (const [key, spec] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    if (spec === null || typeof spec !== 'object') continue
    const problem = typeProblem(spec, value[key], key)
    if (problem !== null) return { ok: false, error: problem }
  }
  return { ok: true }
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function renderContent(definition, args, value) {
  const render = definition && definition.output ? definition.output.render : undefined
  if (typeof render === 'function') {
    let blocks = null
    try {
      blocks = render(args, value)
    } catch (e) {
      blocks = null
    }
    if (Array.isArray(blocks)) {
      const text = blocks
        .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
        .map((block) => ({ type: 'text', text: block.text }))
      if (text.length > 0) return text
    }
  }
  return [{
    type: 'text',
    text: isPlainObject(value) || Array.isArray(value) ? JSON.stringify(value, null, 2) : String(value),
  }]
}

export function callResult(content, value, failed) {
  const result = { content }
  if (isPlainObject(value)) result.structuredContent = value
  if (failed) result.isError = true
  return result
}

export function toolDescriptor(definition) {
  let readOnly = definition.annotations && definition.annotations.readOnlyHint === true
  if (definition.annotations === undefined) {
    try {
      const call = typeof definition.presentCall === 'function' ? definition.presentCall({}) : null
      readOnly = Boolean(call && call.kind === 'read')
    } catch (e) {}
  }
  return {
    name: definition.name,
    ...(definition.title === undefined ? {} : { title: definition.title }),
    description: definition.description,
    inputSchema: definition.parameters,
    ...(definition.output && definition.output.schema !== undefined
      ? { outputSchema: definition.output.schema }
      : {}),
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: Boolean(definition.annotations && definition.annotations.destructiveHint),
      openWorldHint: false,
      ...(definition.annotations || {}),
    },
    ...(definition.meta === undefined ? {} : { _meta: definition.meta }),
  }
}

/**
 * Build a low-level MCP server over a fixed set of InterPSS tool definitions.
 * `execute` may wrap the original definition, which is how the Codex adapter
 * adds workspace activation and jobs without forking the simulation tools.
 */
export function createInterpssMcpServer({
  name = 'interpss',
  version,
  instructions = '',
  definitions,
  execute,
  capabilities = { tools: {} },
  onLog = () => {},
}) {
  const tools = definitions.map(toolDescriptor)
  const byName = new Map(definitions.map((definition) => [definition.name, definition]))
  const server = new Server(
    { name, version },
    { capabilities, instructions },
  )

  server.setRequestHandler('tools/list', async () => ({ tools }))
  server.setRequestHandler('tools/call', async (request) => {
    const toolName = request && request.params && typeof request.params.name === 'string'
      ? request.params.name
      : ''
    const args = request && request.params ? request.params.arguments : undefined
    const definition = byName.get(toolName)
    if (definition === undefined) {
      return callResult([{ type: 'text', text: 'Unknown tool: ' + toolName }], null, true)
    }
    const checked = checkArguments(definition.parameters, args)
    if (checked.ok !== true) {
      return callResult([
        { type: 'text', text: 'Invalid arguments for ' + toolName + ': ' + checked.error },
      ], null, true)
    }
    onLog(toolName + ' ' + JSON.stringify(args === undefined ? {} : args).slice(0, 400))
    const input = args === undefined ? {} : args
    let value
    try {
      const run = typeof execute === 'function'
        ? execute
        : (target, targetArgs) => target.execute(targetArgs, { agent: { id: 'mcp' } })
      value = await run(definition, input, request)
    } catch (e) {
      const message = e && e.message ? e.message : String(e)
      onLog(toolName + ' failed: ' + message)
      return callResult([
        { type: 'text', text: toolName + ' failed: ' + message },
      ], null, true)
    }
    const failed = isPlainObject(value) && value.ok === false
    return callResult(renderContent(definition, input, value), value, failed)
  })

  return { server, tools, definitions, byName }
}
