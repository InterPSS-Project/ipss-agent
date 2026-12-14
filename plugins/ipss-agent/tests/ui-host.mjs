#!/usr/bin/env node
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.PORT || 43123)
const resultState = process.env.RESULT_STATE === 'running' ? 'running' : 'success'
const theme = process.env.THEME === 'light' ? 'light' : 'dark'
const hostStyles = theme === 'dark'
  ? {
      '--color-background-primary': 'rgb(24 24 24)',
      '--color-background-secondary': 'rgb(45 45 45)',
      '--color-background-tertiary': 'rgb(54 54 54)',
      '--color-background-info': 'rgb(13 39 63)',
      '--color-text-primary': 'rgb(255 255 255)',
      '--color-text-secondary': 'rgb(255 255 255 / 52%)',
      '--color-text-info': 'rgb(131 195 255)',
      '--color-text-inverse': 'rgb(13 13 13)',
      '--color-text-success': 'rgb(64 201 119)',
      '--color-text-warning': 'rgb(255 133 73)',
      '--color-text-danger': 'rgb(255 103 100)',
      '--color-border-primary': 'rgb(255 255 255 / 18%)',
      '--color-border-secondary': 'rgb(255 255 255 / 10%)',
      '--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '--font-mono': 'ui-monospace, SFMono-Regular, Menlo, monospace',
    }
  : {
      '--color-background-primary': 'rgb(255 255 255)',
      '--color-background-secondary': 'rgb(245 246 248)',
      '--color-background-tertiary': 'rgb(238 240 243)',
      '--color-background-info': 'rgb(229 242 255)',
      '--color-text-primary': 'rgb(26 28 31)',
      '--color-text-secondary': 'rgb(26 28 31 / 56%)',
      '--color-text-info': 'rgb(51 156 255)',
      '--color-text-inverse': 'rgb(255 255 255)',
      '--color-text-success': 'rgb(0 162 64)',
      '--color-text-warning': 'rgb(226 85 7)',
      '--color-text-danger': 'rgb(224 46 42)',
      '--color-border-primary': 'rgb(26 28 31 / 18%)',
      '--color-border-secondary': 'rgb(26 28 31 / 10%)',
      '--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '--font-mono': 'ui-monospace, SFMono-Regular, Menlo, monospace',
    }
const hostContext = {
  displayMode: 'inline',
  availableDisplayModes: ['inline'],
  theme,
  styles: { variables: hostStyles, css: {} },
}
const hostBackground = theme === 'dark' ? '#181818' : '#ffffff'
const hostForeground = theme === 'dark' ? '#ffffff' : '#1a1c1f'
const initialResult = {
  ok: true,
  case: 'data/ieee/Ieee14Bus/ieee14.ieee',
  source: 'argument',
  format: 'ieee',
  net: 'base',
  converged: true,
  busCount: 14,
  branchCount: 20,
  elapsedMs: 95,
  resultDir: 'data/ieee/Ieee14Bus/result',
  files: [
    'ieee14_DF_bus.csv',
    'ieee14_DF_branch.csv',
    'ieee14_DF_gen.csv',
    'ieee14_DF_load.csv',
    'ieee14_network_info.txt',
  ],
  networkInfo: 'Number of Active Buses: 14\nNumber of Active Branches: 20\nLoadflow converged: true',
}
const toolResult = resultState === 'running'
  ? {
      jobId: 'mock-job-1',
      type: 'interpss_run_aclf',
      status: 'running',
      stage: 'Solving AC load flow',
      elapsedMs: 40,
      input: { case: initialResult.case },
    }
  : initialResult
const completedJob = {
  jobId: 'mock-job-1',
  type: 'interpss_run_aclf',
  status: 'completed',
  stage: 'Completed',
  elapsedMs: 95,
  input: { case: initialResult.case },
  result: initialResult,
}

const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>InterPSS result-card harness</title>
  <style>html,body{height:100%;margin:0;background:${hostBackground};color:${hostForeground}}iframe{width:100%;height:calc(100% - 44px);border:0;background:transparent}#messages{height:44px;padding:8px;color:${hostForeground};font:12px monospace;box-sizing:border-box;background:${hostBackground};overflow:hidden;white-space:nowrap;text-overflow:ellipsis}</style>
</head>
<body>
  <div id="messages"></div>
  <iframe id="app" src="/result.html"></iframe>
  <script>
    const frame = document.getElementById('app');
    const hostContext = ${JSON.stringify(hostContext)};
    const initialResult = ${JSON.stringify(toolResult)};
    const completedJob = ${JSON.stringify(completedJob)};
    function send(message) { frame.contentWindow.postMessage(message, '*'); }
    function reply(id, result) { send({jsonrpc:'2.0', id, result}); }
    function toolResult(structuredContent) {
      return {content:[{type:'text',text:JSON.stringify(structuredContent)}], structuredContent, isError:false};
    }
    window.addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow) return;
      const message = event.data;
      if (!message || message.jsonrpc !== '2.0' || typeof message.id !== 'number') return;
      if (message.method === 'ui/initialize') {
        reply(message.id, {hostContext});
        return;
      }
      if (message.method === 'tools/call' && message.params?.name === 'interpss_read_rows') {
        const branch = String(message.params.arguments?.path || '').includes('_DF_branch');
        reply(message.id, toolResult({
          ok: true,
          header: branch ? 'FromBus,ToBus,LoadingPercent' : 'BusID,Name,VoltMag',
          rows: branch
            ? ['Bus-1,Bus-2,88.5', 'Bus-2,Bus-3,42.1']
            : ['Bus-1,North,1.060', 'Bus-2,South,1.045', 'Bus-3,East,1.010'],
          totalRows: branch ? 2 : 3,
          hasMore: false,
          sortColumn: message.params.arguments?.sortColumn || null,
          sortDesc: message.params.arguments?.sortDesc === true,
        }));
        return;
      }
      if (message.method === 'tools/call' && message.params?.name === 'interpss_generate_report') {
        reply(message.id, toolResult({
          ok: true,
          reportType: message.params.arguments?.reportType || 'aclf',
          case: completedJob.result.case,
          resultDir: completedJob.result.resultDir,
          reportPath: completedJob.result.resultDir + '/AC_Loadflow_Report.md',
        }));
        return;
      }
      if (message.method === 'tools/call' && message.params?.name === 'interpss_job_status') {
        reply(message.id, toolResult(completedJob));
        return;
      }
      if (message.method === 'ui/message') {
        document.getElementById('messages').textContent = JSON.stringify(message.params);
        reply(message.id, {});
        return;
      }
      reply(message.id, {});
    });
    frame.addEventListener('load', () => {
      setTimeout(() => {
        send({
          jsonrpc:'2.0',
          method:'ui/notifications/tool-input',
          params:{name:'interpss_run_aclf', arguments:{case:completedJob.input.case}},
        });
        send({jsonrpc:'2.0', method:'ui/notifications/tool-result', params:toolResult(initialResult)});
      }, 100);
    });
  </script>
</body>
</html>`

const server = createServer(async (request, response) => {
  if (request.url === '/result.html') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(await readFile(join(PLUGIN, 'ui', 'result.html')))
    return
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end(html)
})

server.listen(port, '127.0.0.1', () => {
  console.log('InterPSS result-card harness: http://127.0.0.1:' + port)
})
