// Integration guard for the standalone InterPSS MCP server (1.1.0).
//
// Run after changing the MCP entry, the package manifest or the tool factories:
//
//   node scripts/test-interpss-mcp.mjs
//
// What it proves, end to end and against a *packed and installed* copy of the
// plugin (not the source tree):
//
//   1. the tarball actually contains lib/mcp.js and lib/headless.js — a missing
//      `files` entry ships a plugin whose server cannot start, and no static
//      read of the source can catch that;
//   2. the server completes an MCP handshake over stdio and lists the same
//      chat tools the DSH agent gets, with their JSON Schemas;
//   3. a real simulation round trip runs through the MCP layer: load IEEE 14,
//      copy it, solve the copy, read the network info;
//   4. bad calls come back as isError without killing the server;
//   5. nothing but JSON-RPC frames ever appears on stdout (a stray console.log
//      or a JVM print would corrupt the stream and the client would drop).
//
// The test never touches the base result/ directory: the ACLF runs with
// onCopy:true and writes under result/copied/.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = join(ROOT, 'interpss-persistent');
const NPM_CACHE = process.env.IPSS_NPM_CACHE || join(tmpdir(), 'npm-cache-ipss');
const WORKSPACE = ROOT;
const TEMP = join(tmpdir(), 'interpss-mcp-guard-' + process.pid);
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

let failures = 0;
function check(label, cond, detail) {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined ? '  -> ' + detail : ''));
  if (!cond) failures += 1;
}

function npm(args, options) {
  return execFileSync(NPM, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    shell: process.platform === 'win32',
    ...options,
    env: { ...process.env, npm_config_cache: NPM_CACHE, ...(options && options.env ? options.env : {}) },
  });
}

// --- 1. pack + install ------------------------------------------------------
let serverPath = '';
try {
  mkdirSync(TEMP, { recursive: true });
  const packed = npm(['pack', '--pack-destination', TEMP], { cwd: PLUGIN_DIR });
  const tarball = packed.trim().split('\n').filter((line) => line.trim() !== '').pop().trim();
  check('the plugin packs', /\.tgz$/.test(tarball), tarball);

  const installDir = join(TEMP, 'app');
  mkdirSync(installDir, { recursive: true });
  npm(['install', join(TEMP, tarball), '--prefix', installDir, '--no-audit', '--no-fund', '--loglevel=error']);

  const installed = join(installDir, 'node_modules', '@deepseek-ai', 'dsh-interpss');
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  check('the installed package is 1.1.1', manifest.version === '1.1.1', manifest.version);
  check('the tarball ships the MCP entry', existsSync(join(installed, 'lib', 'mcp.js')));
  check('the tarball ships the headless context', existsSync(join(installed, 'lib', 'headless.js')));
  check('the tarball declares the interpss-mcp bin',
    manifest.bin !== undefined && manifest.bin['interpss-mcp'] === './lib/mcp.js');
  serverPath = join(installed, 'lib', 'mcp.js');
} catch (e) {
  check('pack and install the plugin', false, e && e.message ? e.message.slice(0, 400) : String(e));
}

// --- 2. drive the server over stdio ----------------------------------------
function createClient(child) {
  const state = { buffer: '', nextId: 1, pending: new Map(), noise: [] };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk;
    for (;;) {
      const newline = state.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = state.buffer.slice(0, newline).replace(/\r$/, '');
      state.buffer = state.buffer.slice(newline + 1);
      if (line.trim() === '') continue;
      let message = null;
      try {
        message = JSON.parse(line);
      } catch (e) {
        state.noise.push(line);
        continue;
      }
      if (message && message.id !== undefined && state.pending.has(message.id)) {
        const settle = state.pending.get(message.id);
        state.pending.delete(message.id);
        settle(message);
      }
    }
  });
  child.stderr.setEncoding('utf8');
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  return {
    stderr: () => stderr,
    noise: () => state.noise,
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
    request(method, params, timeoutMs) {
      const id = state.nextId++;
      const payload = { jsonrpc: '2.0', id, method };
      if (params !== undefined) payload.params = params;
      return new Promise((resolvePromise, rejectPromise) => {
        const timer = setTimeout(() => {
          state.pending.delete(id);
          rejectPromise(new Error('timeout waiting for ' + method));
        }, timeoutMs === undefined ? 120000 : timeoutMs);
        state.pending.set(id, (message) => {
          clearTimeout(timer);
          resolvePromise(message);
        });
        child.stdin.write(JSON.stringify(payload) + '\n');
      });
    },
  };
}

async function drive() {
  const child = spawn(process.execPath, [serverPath, '--workspace', WORKSPACE], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, IPSS_XMX: process.env.IPSS_XMX || '2g' },
  });
  const client = createClient(child);
  const exit = new Promise((resolvePromise) => child.on('exit', (code, signal) => resolvePromise({ code, signal })));

  const initialize = await client.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'interpss-mcp-guard', version: '0.0.0' },
  });
  check('the server answers initialize',
    Boolean(initialize.result) && initialize.result.serverInfo.name === 'interpss',
    initialize.error ? JSON.stringify(initialize.error) : (initialize.result ? initialize.result.serverInfo.version : 'no result'));
  client.notify('notifications/initialized');

  const listed = await client.request('tools/list', {});
  const tools = listed.result && Array.isArray(listed.result.tools) ? listed.result.tools : [];
  const expected = [
    'interpss_case_load',
    'interpss_case_copy',
    'interpss_network_info',
    'interpss_run_aclf',
    'interpss_case_summary',
    'interpss_run_gvy',
    'interpss_run_ca',
    'interpss_case_optadj',
    'ipss_onto_get_network_entity',
    'ipss_onto_get_neighborhood',
    'ipss_onto_get_contingency_context',
    'ipss_onto_get_voltage_context',
    'ipss_onto_get_sensitivity',
    'ipss_onto_get_redispatch_context',
    'ipss_onto_get_substation',
    'ipss_onto_get_study_context',
    'ipss_onto_get_aclf_context',
    'ipss_onto_get_optadj_result',
  ];
  check('tools/list serves the chat tools in order',
    tools.length === expected.length && tools.every((tool, index) => tool.name === expected[index]),
    tools.map((tool) => tool.name).join(', '));
  check('every tool carries a description and a JSON Schema',
    tools.every((tool) => typeof tool.description === 'string' && tool.description.length > 40
      && tool.inputSchema && tool.inputSchema.type === 'object'
      && tool.inputSchema.properties && typeof tool.inputSchema.properties === 'object'));
  const aclf = tools.find((tool) => tool.name === 'interpss_run_aclf');
  check('the ACLF tool keeps its onCopy / case schema',
    Boolean(aclf) && Object.prototype.hasOwnProperty.call(aclf.inputSchema.properties, 'onCopy')
    && Object.prototype.hasOwnProperty.call(aclf.inputSchema.properties, 'case'));
  const optadj = tools.find((tool) => tool.name === 'interpss_case_optadj');
  const typeSpec = optadj ? optadj.inputSchema.properties.optAdjType : undefined;
  check('the OptAdj tool keeps its mode enum',
    Boolean(typeSpec) && Array.isArray(typeSpec.enum) && typeSpec.enum.indexOf('genAdjBoth') >= 0);

  const callTool = async (name, args, timeoutMs) => {
    const reply = await client.request('tools/call', { name, arguments: args === undefined ? {} : args }, timeoutMs);
    if (reply.error) return { error: reply.error };
    return reply.result;
  };

  const load = await callTool('interpss_case_load', { case: 'data/ieee/Ieee14Bus/ieee14.ieee' });
  check('case_load loads IEEE 14 through MCP',
    Boolean(load && load.structuredContent) && load.structuredContent.ok === true
    && load.structuredContent.busCount === 14,
    load ? JSON.stringify(load.structuredContent || load.content).slice(0, 200) : 'no result');
  check('case_load renders the load card text',
    Boolean(load && Array.isArray(load.content) && load.content[0] && /Loaded: 14 buses/.test(load.content[0].text)),
    load && load.content && load.content[0] ? String(load.content[0].text).slice(0, 120) : 'no content');

  const copy = await callTool('interpss_case_copy', {});
  check('case_copy makes the working copy', Boolean(copy && copy.structuredContent) && copy.structuredContent.ok === true,
    copy ? JSON.stringify(copy.structuredContent || copy.content).slice(0, 200) : 'no result');

  const aclfRun = await callTool('interpss_run_aclf', { onCopy: true }, 240000);
  check('run_aclf solves the working copy through MCP',
    Boolean(aclfRun && aclfRun.structuredContent) && aclfRun.structuredContent.ok === true
    && aclfRun.structuredContent.converged === true,
    aclfRun ? JSON.stringify(aclfRun.structuredContent || aclfRun.content).slice(0, 300) : 'no result');
  check('the copied ACLF results land under result/copied',
    existsSync(join(WORKSPACE, 'wspace', 'data', 'ieee', 'Ieee14Bus', 'result', 'copied', 'ieee14_copy_DF_bus.csv')));

  const info = await callTool('interpss_network_info', {});
  const infoText = info && info.content && info.content[0] ? String(info.content[0].text) : '';
  check('network_info answers from the held case', /14/.test(infoText) && /bus/i.test(infoText),
    infoText.slice(0, 120));

  const query = async (name, args) => {
    const reply = await callTool(name, args);
    return (reply && reply.structuredContent) || {};
  };
  const entity = await query('ipss_onto_get_network_entity', { entityType: 'Bus', id: 'Bus1' });
  check('get_network_entity reads an object of the requested entityType',
    entity.ok === true && entity.type === 'Bus' && entity.id === 'Bus1' && entity.contractVersion === 5,
    JSON.stringify(entity).slice(0, 300));
  const untyped = await callTool('ipss_onto_get_network_entity', { id: 'Bus1' });
  check('get_network_entity requires entityType',
    Boolean(untyped) && untyped.isError === true && /missing required argument: entityType/.test(String(untyped.content[0].text)),
    untyped && untyped.content ? String(untyped.content[0].text).slice(0, 120) : 'no result');
  const neighborhood = await query('ipss_onto_get_neighborhood', { entityType: 'Bus', id: 'Bus1', hops: 1 });
  check('get_neighborhood walks from an object of the requested entityType',
    neighborhood.ok === true && neighborhood.type === 'Bus' && neighborhood.id === 'Bus1' && neighborhood.buses.length > 1,
    JSON.stringify(neighborhood).slice(0, 300));
  const untypedNeighborhood = await callTool('ipss_onto_get_neighborhood', { id: 'Bus1' });
  check('get_neighborhood requires entityType',
    Boolean(untypedNeighborhood) && untypedNeighborhood.isError === true
      && /missing required argument: entityType/.test(String(untypedNeighborhood.content[0].text)),
    untypedNeighborhood && untypedNeighborhood.content ? String(untypedNeighborhood.content[0].text).slice(0, 120) : 'no result');
  const study = await query('ipss_onto_get_study_context', {});
  check('get_study_context reports the copy and the resolved run settings',
    study.ok === true && study.workingCopyExists === true && study.vocabularyVersion === 2
    && ['case', 'project'].indexOf(study.runConfigs.aclf.source) >= 0
    && ['case', 'suggested'].indexOf(study.runConfigs.ca.source) >= 0
    && typeof study.runConfigs.optadj.defaultOptAdjType === 'string'
    && study.resultSets.some((set) => set.net === 'copy' && set.files.indexOf('ieee14_copy_DF_bus.csv') >= 0),
    JSON.stringify(study).slice(0, 300));
  const aclfContext = await query('ipss_onto_get_aclf_context', { id: 'Bus14' });
  check('get_aclf_context reports the reactive balance and the bus branches',
    aclfContext.ok === true && aclfContext.converged === true
    && Math.abs(aclfContext.reactiveBalance.residualMvar) < 0.1 && aclfContext.bus.branches.length === 2,
    JSON.stringify(aclfContext).slice(0, 300));
  const sized = await query('ipss_onto_get_sensitivity',
    { type: 'QVOLTAGE', injectId: 'Bus14', monitorId: 'Bus14', targetMinPu: 0.95, targetMaxPu: 1.05 });
  check('get_sensitivity adds a load-Q sizing estimate for a target band',
    sized.ok === true && sized.loadQSizing && sized.loadQSizing.needsAcConfirmation === true,
    JSON.stringify(sized).slice(0, 300));
  const cgsf = await query('ipss_onto_get_sensitivity',
    { type: 'CGSF', injectId: 'Bus3', monitorId: 'Bus2->Bus3(1)', outageBranchId: 'Bus2->Bus4(1)' });
  check('get_sensitivity returns CGSF for an outage branch',
    cgsf.ok === true && cgsf.type === 'CGSF' && cgsf.outageBranchId === 'Bus2->Bus4(1)'
    && Math.abs(cgsf.value - (cgsf.gsfMonitor + cgsf.gsfOutage * cgsf.lodf)) < 1e-9,
    JSON.stringify(cgsf).slice(0, 300));
  const misplaced = await query('ipss_onto_get_sensitivity',
    { type: 'BRANCH_FLOW', injectId: 'Bus3', monitorId: 'Bus2->Bus3(1)', outageBranchId: 'Bus2->Bus4(1)' });
  check('get_sensitivity rejects outageBranchId outside CGSF',
    misplaced.ok === false && /outageBranchId applies only to CGSF/.test(String(misplaced.error)),
    JSON.stringify(misplaced).slice(0, 300));
  const contingencyTool = tools.find((tool) => tool.name === 'ipss_onto_get_contingency_context');
  check('get_contingency_context offers the includeHighCgsfGenerators flag',
    Boolean(contingencyTool) && contingencyTool.inputSchema.properties.includeHighCgsfGenerators.type === 'boolean');
  const highCgsf = await query('ipss_onto_get_contingency_context', { includeHighCgsfGenerators: true, minLoadingPct: 0 });
  check('get_contingency_context accepts includeHighCgsfGenerators',
    highCgsf.errorCode === 'MISSING_RESULTS'
      || (highCgsf.ok === true && highCgsf.cgsfThreshold === 0.05
        && highCgsf.rows.every((row) => row.highCgsfGenerators || row.cgsfError)),
    JSON.stringify(highCgsf).slice(0, 300));
  const thresholded = await query('ipss_onto_get_contingency_context', { cgsfThreshold: 0.2, minLoadingPct: 0 });
  check('get_contingency_context uses the given cgsfThreshold',
    thresholded.errorCode === 'MISSING_RESULTS' || (thresholded.ok === true && thresholded.cgsfThreshold === 0.2),
    JSON.stringify(thresholded).slice(0, 300));
  const badThreshold = await query('ipss_onto_get_contingency_context', { cgsfThreshold: -1 });
  check('get_contingency_context rejects a negative cgsfThreshold',
    badThreshold.ok === false && /cgsfThreshold/.test(String(badThreshold.error)),
    JSON.stringify(badThreshold).slice(0, 300));
  const redispatch = await query('ipss_onto_get_redispatch_context', { minLoadingPct: 0 });
  check('get_redispatch_context lists high CGSF generators',
    redispatch.errorCode === 'MISSING_RESULTS'
      || (redispatch.ok === true && redispatch.sensitivity === 'CGSF' && redispatch.cgsfThreshold === 0.05
        && redispatch.rows.every((row) => row.highCgsfGenerators || row.cgsfError)),
    JSON.stringify(redispatch).slice(0, 300));
  const optadjResult = await query('ipss_onto_get_optadj_result', {});
  check('get_optadj_result answers with the query contract',
    optadjResult.contractVersion === 5 && (optadjResult.ok === true || optadjResult.errorCode === 'MISSING_RESULTS'),
    JSON.stringify(optadjResult).slice(0, 300));

  const unknown = await callTool('interpss_no_such_tool', {});
  check('an unknown tool is an error result, not a crash',
    Boolean(unknown) && unknown.isError === true && /Unknown tool/.test(String(unknown.content[0].text)));

  const badArgs = await callTool('interpss_case_load', { bogusKey: true });
  check('an unknown argument is rejected like the DSH registry rejects it',
    Boolean(badArgs) && badArgs.isError === true && /unknown argument: bogusKey/.test(String(badArgs.content[0].text)),
    badArgs && badArgs.content ? String(badArgs.content[0].text).slice(0, 120) : 'no result');

  const stillAlive = await client.request('tools/list', {});
  check('the server survives the error calls',
    Boolean(stillAlive.result) && Array.isArray(stillAlive.result.tools) && stillAlive.result.tools.length === expected.length);

  check('stdout carried nothing but JSON-RPC frames', client.noise().length === 0,
    client.noise().slice(0, 3).join(' | ').slice(0, 300));

  child.stdin.end();
  const ended = await Promise.race([
    exit,
    new Promise((resolvePromise) => setTimeout(() => resolvePromise({ code: 'timeout' }), 8000)),
  ]);
  check('the server exits when its stdin closes', ended.code === 0 || ended.signal === 'SIGTERM',
    JSON.stringify(ended));
  if (ended.code === 'timeout') child.kill('SIGKILL');
}

if (serverPath === '') {
  check('drive the MCP server', false, 'the package did not install');
} else {
  await drive();
}

if (failures === 0) {
  rmSync(TEMP, { recursive: true, force: true });
} else {
  console.log('  (kept the temp install at ' + TEMP + ' for inspection)');
}

console.log(failures === 0 ? '\nAll MCP checks passed.' : '\n' + failures + ' MCP check(s) failed.');
process.exitCode = failures === 0 ? 0 : 1;
