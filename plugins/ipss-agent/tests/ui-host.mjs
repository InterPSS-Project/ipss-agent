#!/usr/bin/env node
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workspaceRoot = resolve(PLUGIN, '..', '..')
const port = Number(process.env.PORT || 43123)
const resultState = process.env.RESULT_STATE === 'running' ? 'running' : 'success'
const resultNet = process.env.RESULT_NET === 'copy' ? 'copy' : 'base'
const resultKind = process.env.RESULT_KIND === 'ca' ? 'ca' : 'aclf'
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
const aclfResult = {
  ok: true,
  workspaceRoot,
  case: 'data/ieee/Ieee14Bus/ieee14.ieee',
  source: 'argument',
  format: 'ieee',
  net: resultNet,
  converged: true,
  busCount: 14,
  branchCount: 20,
  elapsedMs: 95,
  resultDir: 'data/ieee/Ieee14Bus/result',
  contingencyCsv: 'ieee14_DF_contingency.csv',
  genFile: 'ieee14_DF_optadj_gen.csv',
  branchFile: 'ieee14_DF_optadj_branch.csv',
  files: [
    'ieee14_DF_bus.csv',
    'ieee14_DF_branch.csv',
    'ieee14_DF_gen.csv',
    'ieee14_DF_load.csv',
    'ieee14_network_info.txt',
  ],
  networkInfo: 'Number of Active Buses: 14\nNumber of Active Branches: 20\nLoadflow converged: true',
}
const initialResult = resultKind === 'ca'
  ? {
      ok: true,
      workspaceRoot,
      case: 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW',
      source: 'selection',
      format: 'psse',
      net: resultNet,
      resultDir: 'data/psse/Texas2K/result' + (resultNet === 'copy' ? '/copied' : ''),
      contingencyCsv: 'Texas2k_series24_case1_2016summerPeak_v36'
        + (resultNet === 'copy' ? '_copy' : '') + '_DF_contingency.csv',
      caSummary: 'ContAnalysisSummary:\nThreshold=90.0\nContingencies=2359\nMonitored Branches=1308\nOverloading Branches=53\n',
      threshold: 90,
      contingencies: 2359,
      monitoredBranches: 1308,
      overloads: 53,
    }
  : aclfResult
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
        if (message.params.arguments?.workspaceRoot !== ${JSON.stringify(workspaceRoot)}) {
          reply(message.id, toolResult({
            ok: false,
            error: 'Table request did not carry the workspace root bound to the card',
          }));
          return;
        }
        const path = String(message.params.arguments?.path || '');
        const optadjGen = path.includes('_DF_optadj_gen');
        const optadjBranch = path.includes('_DF_optadj_branch');
        const contingency = path.includes('_DF_contingency');
        const branch = path.includes('_DF_branch');
        const header = optadjGen
          ? 'genName,genP,adjP,limitMax,limitMin'
          : optadjBranch
            ? 'branchId,outageBranchId,loadingType,limitMW,baseFlowMW,loadingBeforePct,shiftedFlowMWAfter,loadingAfterPct'
          : contingency
          ? 'BranchID,BranchName,OutageBranchName,BasecaseFlowMW,PostFlowMW,LineRatingMW,LoadingPercent'
          : branch
            ? 'FromBus,ToBus,LimMvaA,LimMvaB,LimMvaC,PFrom2To,QFrom2To,Flow@FromSide,Loading%'
            : 'BusID,Name,VoltMag,VoltAng,GenP,GenQ,GenQMax,GenQMin,LoadP,LoadQ,AdjustableShuntB,AdjustableShuntBMax,AdjustableShuntBMin,BusInjP,BusInjQ,PGen,QGen';
        const rows = optadjGen
          ? [
              'Gen:1(4077),52.900000000000006,123.45,176.33,52.900000000000006',
              'Gen:1(4010),151.2,-90.72,201.6,60.480000000000004',
              'Gen:1(4047),195.7,-79.71688864850246,195.7,0.0',
            ]
          : optadjBranch
            ? [
                'Bus4044->Bus4119(1),,Basecase,221.0,220.1750108669852,99.62670174976705,0.0,58.5811852067012',
                'Bus1008->Bus1032(1),Bus1038->Bus1082(1),N-1,112.69999999999999,58.238869368482895,93.26490533239632,46.870678941127764,92.83802643774965',
                'Bus1041->Bus1065(1),Bus1056->Bus1065(1),N-1,112.69999999999999,-14.679623937443765,93.47223394664746,-90.66358372042791,93.030007521857',
              ]
          : contingency
          ? [
              'Bus3101->Bus3104(1),Bus3101_to_Bus3104_cirId_1,Bus3104_to_Bus6156_cirId_1,58.23865741211637,105.1092,112.69999999999999,93.26457395928672',
              'Bus1056->Bus1065(1),Bus1056_to_Bus1065_cirId_1,Bus1065_to_Bus1066_cirId_1,-14.67970969382357,-105.3432,112.69999999999999,93.47223394664736',
            ]
          : branch
            ? [
                'Bus-1,Bus-2,221.0,254.14999999999998,279.5651,0.679396,0.105082,0.6874755398394297,31.10749049047193',
                'Bus-2,Bus-3,600,800,0,1.23456,-0.000004,-0.00004,42.197',
              ]
            : [
                'Bus-1,North,1.06,-4.71524,0.25730000000000003,-0.049400000000000006,0.449456,-0.303856,0.63039,0.17861000000000002,1.23456,-0.000004,0.00004,-0.20781,-0.05888,1.23456,0.987654',
                'Bus-2,South,1.045,0.004,0,0,0,0,0,0,0,0,0,0,0,0,0',
                'Bus-3,East,1.010,-0.0,2,3,4,5,0.10013999999999998,0.02837,6,7,8,9,10,11,12',
              ];
        reply(message.id, toolResult({
          ok: true,
          header,
          rows,
          totalRows: optadjGen || optadjBranch ? 3 : contingency ? 2 : branch ? 2 : 3,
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
