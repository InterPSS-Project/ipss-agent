// Generated from docs/ontology/interpss-vocabulary.schema.json — keep the two in sync
// (the client guard asserts equality). A static module rather than a file read at run time:
// the DSH Host does not resolve a package-relative asset through import.meta.url.
export const ONTOLOGY_VOCABULARY = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://interpss.local/ontology/interpss-vocabulary.schema.json",
  "title": "InterPSS agent vocabulary",
  "description": "Schema-only vocabulary for the InterPSS agent. Instances stay in InterPSS. Object IDs are InterPSS IDs.",
  "vocabularyVersion": 2,
  "contractVersion": 5,
  "$defs": {
    "ratingProvider": {
      "type": "string",
      "enum": ["RATING_A", "RATING_B", "default"],
      "description": "CA rating basis. default is the library provider, which is rating B on the current engine."
    },
    "voltageBand": {
      "type": "string",
      "enum": ["nerc_p0", "nerc_p1", "case", "custom"],
      "description": "nerc_p0 is 0.95-1.05 pu. nerc_p1 is 0.90-1.05 pu. case uses the bus vLimit. custom uses caller vMinPu/vMaxPu."
    },
    "StudyCase": {
      "type": "object",
      "required": ["id", "path", "onCopy", "solved"],
      "properties": {
        "id": { "type": "string", "description": "Case path." },
        "path": { "type": "string" },
        "format": { "type": "string", "enum": ["ieee", "psse", "bpa"] },
        "onCopy": { "type": "boolean", "description": "True when the working copy is the active network." },
        "solved": { "type": "boolean", "description": "True when AC load flow has converged on the active network." }
      }
    },
    "Bus": {
      "type": "object",
      "required": ["id", "number"],
      "properties": {
        "id": { "type": "string", "examples": ["Bus16"] },
        "number": { "type": "integer" },
        "name": { "type": "string" },
        "nomVoltV": { "type": "number", "description": "Nominal voltage in volts. 100000 is 100 kV." },
        "voltageMagPu": { "type": "number", "description": "Solved voltage magnitude in pu." },
        "vMinPu": { "type": "number", "description": "Case voltage lower limit in pu, when the bus stores a usable vLimit." },
        "vMaxPu": { "type": "number", "description": "Case voltage upper limit in pu, when the bus stores a usable vLimit." },
        "inService": { "type": "boolean" },
        "substationId": { "type": "string", "description": "Present on a node-breaker model." },
        "areaNum": { "type": "integer", "description": "Area number." },
        "areaName": { "type": "string", "description": "Area name." },
        "zoneNum": { "type": "integer", "description": "Zone number." },
        "zoneName": { "type": "string", "description": "Zone name." },
        "busType": { "type": "string", "enum": ["Swing", "PV", "PQ"], "description": "Solved bus type. A PV bus that reached its Q limit reads PQ." },
        "voltageAngDeg": { "type": "number", "description": "Solved voltage angle in degrees. The bus CSV VoltAng column is in radians." }
      }
    },
    "Branch": {
      "type": "object",
      "required": ["id", "from", "to", "circuit"],
      "properties": {
        "id": { "type": "string", "description": "Canonical directional ID, for example Bus16->Bus15(1). Lookups accept the reversed endpoint order.", "examples": ["Bus16->Bus15(1)"] },
        "from": { "type": "string" },
        "to": { "type": "string" },
        "circuit": { "type": "string" },
        "inService": { "type": "boolean" },
        "isXfmr": { "type": "boolean", "description": "IEEE CDF transformers are branches with isXfmr true." },
        "rateAMva": { "type": "number", "description": "Rating A in MVA. Base-case AC Loading% uses rating A." },
        "rateBMva": { "type": "number", "description": "Rating B in MVA. When rating MVA 2 is zero, lines use rating A x 1.15 and transformers use rating A x 1.35." },
        "rPu": { "type": "number", "description": "Series resistance in pu on the system base." },
        "xPu": { "type": "number", "description": "Series reactance in pu on the system base." },
        "pFromPu": { "type": "number", "description": "Active power from the from bus toward the to bus, in pu." },
        "qFromPu": { "type": "number", "description": "Reactive power from the from bus toward the to bus, in pu." },
        "loadingPct": { "type": "number", "description": "Base-case AC loading: apparent power at the from bus divided by rating A, in percent. Absent when rating A is zero." }
      }
    },
    "Generator": {
      "type": "object",
      "required": ["id", "bus"],
      "properties": {
        "id": { "type": "string", "examples": ["Bus31-G1"] },
        "bus": { "type": "string" },
        "pMinPu": { "type": "number", "description": "Minimum active power in pu on the 100 MVA system base." },
        "pMaxPu": { "type": "number", "description": "Maximum active power in pu on the 100 MVA system base." },
        "pGenPu": { "type": "number", "description": "Scheduled or solved active power in pu." },
        "upHeadroomPu": { "type": "number", "description": "Remaining raise margin to Pmax, in pu." },
        "qGenPu": { "type": "number", "description": "Reactive output in pu." },
        "qMinPu": { "type": "number", "description": "Minimum reactive output in pu." },
        "qMaxPu": { "type": "number", "description": "Maximum reactive output in pu." },
        "vSchedPu": { "type": "number", "description": "Voltage setpoint in pu." }
      }
    },
    "Load": {
      "type": "object",
      "required": ["id", "bus"],
      "properties": {
        "id": { "type": "string", "examples": ["Bus3-L1"] },
        "bus": { "type": "string" },
        "pPu": { "type": "number", "description": "Active load in pu." },
        "qPu": { "type": "number", "description": "Reactive load in pu." },
        "loadCode": { "type": "string", "description": "Load model code of the bus, for example ConstP." },
        "pServedPu": { "type": "number", "description": "Active load served at the present bus voltage, in pu. Below pPu when low-voltage load adjustment is active." },
        "qServedPu": { "type": "number", "description": "Reactive load served at the present bus voltage, in pu." }
      }
    },
    "ContingencyResult": {
      "type": "object",
      "required": ["outageBranchId", "monitoredBranchId", "loadingPct", "ratingProvider"],
      "properties": {
        "outageBranchId": { "type": "string" },
        "monitoredBranchId": { "type": "string" },
        "postFlowMw": { "type": "number", "description": "Post-contingency DC flow in MW." },
        "ratingMw": { "type": "number", "description": "The MVA rating used for LoadingPercent." },
        "loadingPct": { "type": "number" },
        "ratingProvider": { "$ref": "#/$defs/ratingProvider" },
        "analysis": { "const": "DCLF" },
        "overloaded": { "type": "boolean", "description": "True when loadingPct is at least 100 on the stated rating." },
        "highCgsfGenerators": { "type": "object", "description": "Optional capped list of in-service generators with abs(CGSF) above cgsfThreshold for this outage, strongest first." }
      }
    },
    "Sensitivity": {
      "type": "object",
      "required": ["type", "injectBusId", "value", "unit", "analysis"],
      "properties": {
        "type": { "type": "string", "enum": ["QVOLTAGE", "BRANCH_FLOW", "CGSF"] },
        "injectBusId": { "type": "string" },
        "monitorBusId": { "type": "string" },
        "monitorBranchId": { "type": "string" },
        "outageBranchId": { "type": "string", "description": "Outaged branch for CGSF." },
        "value": { "type": "number" },
        "unit": { "const": "pu/pu" },
        "analysis": { "type": "string", "enum": ["Bprime", "DCLF"] },
        "swingInjection": { "type": "boolean" }
      }
    },
    "Substation": {
      "type": "object",
      "required": ["id", "name"],
      "properties": {
        "id": { "type": "string", "examples": ["1"] },
        "name": { "type": "string", "examples": ["STATION 1"] },
        "nodeCount": { "type": "integer" },
        "switchCount": { "type": "integer" }
      }
    },
    "NBNode": {
      "type": "object",
      "required": ["id"],
      "properties": {
        "id": { "type": "string", "examples": ["NBNode_1-1@STATION 1"] },
        "name": { "type": "string" },
        "substationId": { "type": "string" },
        "bus": { "type": "string" }
      }
    },
    "NBSwitch": {
      "type": "object",
      "required": ["id"],
      "properties": {
        "id": { "type": "string", "examples": ["NBSwitch_1-1-2-1@STATION 1"] },
        "name": { "type": "string", "examples": ["Sw-BusBars"] },
        "switchType": { "type": "string" },
        "closed": { "type": "boolean", "description": "True when current status is 1." },
        "fromNodeId": { "type": "string" },
        "toNodeId": { "type": "string" }
      }
    },
    "optAdjType": {
      "type": "string",
      "enum": ["genAdjBaseCase", "genAdjCA_N-1", "genAdjBoth"],
      "description": "OptAdj mode. The tool default is genAdjBaseCase; the $ipss-adj-optgenp skill defaults to genAdjBoth."
    },
    "loadingType": {
      "type": "string",
      "enum": ["Basecase", "N-1"],
      "description": "Family of an OptAdj branch row. Basecase rows have an empty outageBranchId."
    },
    "netTarget": {
      "type": "string",
      "enum": ["base", "copy"],
      "description": "Which in-memory network an operation reads or writes."
    },
    "WorkingCopy": {
      "type": "object",
      "description": "In-memory copy of the base case used for what-if studies. At most one exists.",
      "required": ["name", "resultDir"],
      "properties": {
        "name": { "type": "string", "description": "Copy name, <base>_copy." },
        "resultDir": { "type": "string", "description": "result/copied/ under the case folder." },
        "stem": { "type": "string", "description": "Result file stem, <stem>_copy." },
        "solved": { "type": "boolean", "description": "True when AC load flow has converged on the copy." }
      }
    },
    "RunConfig": {
      "type": "object",
      "description": "Settings a run uses, and where those settings came from.",
      "required": ["kind", "source"],
      "properties": {
        "kind": { "type": "string", "enum": ["aclf", "ca", "optadj"], "description": "Run the settings apply to." },
        "source": { "type": "string", "enum": ["case", "project", "suggested", "default", "request"], "description": "case is the case-folder file, project is the repository config/, suggested is filename discovery, default is built in, request is a tool argument." },
        "path": { "type": "string", "description": "Config file path when a file supplied the settings." },
        "settings": { "type": "object", "description": "Effective settings for the next run." }
      }
    },
    "AclfRun": {
      "type": "object",
      "description": "One AC load flow solve on the base or the working copy.",
      "required": ["net", "converged"],
      "properties": {
        "net": { "$ref": "#/$defs/netTarget", "description": "Network that was solved. interpss_run_aclf solves the base unless onCopy is true." },
        "converged": { "type": "boolean", "description": "True when the solver converged. false is a completed run with an unsuccessful solve." },
        "maxMismatchPu": { "type": "number", "description": "Largest remaining bus power mismatch in pu." },
        "mismatchBusId": { "type": "string", "description": "Bus with the largest mismatch." },
        "config": { "$ref": "#/$defs/RunConfig", "description": "ACLF settings." }
      }
    },
    "ContingencyRun": {
      "type": "object",
      "description": "One DC contingency analysis. Its CSV holds only rows at or above the scan threshold.",
      "required": ["scanThresholdPct", "contingencies", "monitoredBranches"],
      "properties": {
        "scanThresholdPct": { "type": "number", "description": "Loading percent at which a row is recorded. Default 90. Recorded rows below 100% are near-limit." },
        "contingencies": { "type": "integer", "description": "Number of contingencies screened." },
        "monitoredBranches": { "type": "integer", "description": "Number of branches monitored." },
        "resultRows": { "type": "integer", "description": "Number of rows in the contingency CSV." },
        "ratingProvider": { "$ref": "#/$defs/ratingProvider", "description": "Rating basis of the run." },
        "net": { "$ref": "#/$defs/netTarget", "description": "CA screens the working copy when one exists." }
      }
    },
    "ContingencySet": {
      "type": "object",
      "description": "Outages a CA or OptAdj run screens.",
      "required": ["mode"],
      "properties": {
        "mode": { "type": "string", "enum": ["all", "custom"], "description": "all is every N-1 branch outage except branches on the reference bus." },
        "file": { "type": "string", "description": "JSON file with a contingencies array when mode is custom." }
      }
    },
    "MonitorSet": {
      "type": "object",
      "description": "Branches a CA or OptAdj run watches.",
      "required": ["mode"],
      "properties": {
        "mode": { "type": "string", "enum": ["all", "custom"], "description": "all watches every branch." },
        "file": { "type": "string", "description": "JSON file with a monitored_branches array when mode is custom." }
      }
    },
    "ResultSet": {
      "type": "object",
      "description": "Result files written for one network of a case.",
      "required": ["net", "dir", "stem"],
      "properties": {
        "net": { "$ref": "#/$defs/netTarget", "description": "Network the files describe." },
        "dir": { "type": "string", "description": "result/ for the base, result/copied/ for the copy." },
        "stem": { "type": "string", "description": "File name prefix." },
        "files": { "type": "array", "items": { "type": "string" }, "description": "Result files present." }
      }
    },
    "ScenarioScript": {
      "type": "object",
      "description": "Groovy edit applied in place to an in-memory network.",
      "required": ["source", "net"],
      "properties": {
        "source": { "type": "string", "description": "Script file under the case scripts/ folder, or inline Groovy." },
        "net": { "$ref": "#/$defs/netTarget", "description": "Network the script edits." },
        "role": { "type": "string", "enum": ["probe", "adjuster", "setter"], "description": "probe only reads, adjuster derives new values, setter applies fixed values." },
        "reload": { "type": "boolean", "description": "Re-parses the base before running and discards any working copy." }
      }
    },
    "LoadQAdjustment": {
      "type": "object",
      "description": "Change in reactive load sized to bring a bus into a voltage band.",
      "required": ["busId", "targetMinPu", "targetMaxPu"],
      "properties": {
        "busId": { "type": "string", "description": "Bus whose voltage is targeted." },
        "loadId": { "type": "string", "description": "Contribute load that is edited." },
        "targetMinPu": { "type": "number", "description": "Lower edge of the target band in pu." },
        "targetMaxPu": { "type": "number", "description": "Upper edge of the target band in pu." },
        "targetPu": { "type": "number", "description": "Aim point in pu, normally the band midpoint." },
        "dvdq": { "type": "number", "description": "dV/dQ for Q injection in pu/pu. Reducing load Q raises voltage." },
        "loadQChangePu": { "type": "number", "description": "Estimated change in load Q in pu. Negative reduces load Q." },
        "method": { "type": "string", "enum": ["Bprime", "AC"], "description": "Bprime is a first cut. AC is confirmed by a load flow." }
      }
    },
    "OptAdjRun": {
      "type": "object",
      "description": "Generator redispatch that relieves branch thermal overloads with a DC linear program.",
      "required": ["optAdjType"],
      "properties": {
        "optAdjType": { "$ref": "#/$defs/optAdjType", "description": "Mode of the run." },
        "scanThresholdPct": { "type": "number", "description": "Loading percent above which branches enter the constraint set. Default 50 for basecase and 80 otherwise." },
        "enforceThresholdPct": { "type": "number", "description": "Loading percent the linear program enforces. Default 100." },
        "ratingProvider": { "const": "RATING_A", "description": "OptAdj measures loading against rating A." },
        "net": { "$ref": "#/$defs/netTarget", "description": "Redispatch target. The base unless onCopy is true." },
        "applyAndSolve": { "type": "boolean", "description": "Writes genP + adjP onto the target and solves it in AC. Without it the result stays in the CSVs." },
        "overLimitBefore": { "type": "integer", "description": "Rows at or above the enforce threshold before redispatch." },
        "overLimitAfter": { "type": "integer", "description": "Rows at or above the enforce threshold after redispatch." }
      }
    },
    "GenAdjustment": {
      "type": "object",
      "description": "One generator row of an OptAdj result.",
      "required": ["genName", "genPMw", "adjPMw"],
      "properties": {
        "genName": { "type": "string", "description": "Generator name." },
        "genPMw": { "type": "number", "description": "Active output before redispatch in MW." },
        "adjPMw": { "type": "number", "description": "Change in active output in MW." },
        "pMaxMw": { "type": "number", "description": "Maximum active output in MW." },
        "pMinMw": { "type": "number", "description": "Minimum active output in MW." }
      }
    },
    "OptAdjBranchResult": {
      "type": "object",
      "description": "One branch row of an OptAdj result.",
      "required": ["branchId", "loadingType", "loadingBeforePct"],
      "properties": {
        "branchId": { "type": "string", "description": "Monitored branch ID." },
        "outageBranchId": { "type": "string", "description": "Outage branch ID for an N-1 row." },
        "loadingType": { "$ref": "#/$defs/loadingType", "description": "Row family." },
        "limitMw": { "type": "number", "description": "Rating A used for the loading, in MVA." },
        "baseFlowMw": { "type": "number", "description": "DC flow before redispatch in MW." },
        "loadingBeforePct": { "type": "number", "description": "Loading before redispatch in percent." },
        "shiftedFlowMwAfter": { "type": "number", "description": "Change in flow after redispatch in MW." },
        "loadingAfterPct": { "type": "number", "description": "Loading after redispatch in percent." }
      }
    },
    "ReactiveBalance": {
      "type": "object",
      "description": "Reactive power accounting of a solved network: generation = load + branch loss - shunt.",
      "required": ["qGenMvar", "qLoadMvar", "qBranchLossMvar", "qShuntMvar"],
      "properties": {
        "qGenMvar": { "type": "number", "description": "Total generator reactive output in MVAr." },
        "qLoadMvar": { "type": "number", "description": "Total served reactive load in MVAr." },
        "qBranchLossMvar": { "type": "number", "description": "Reactive power absorbed by branches in MVAr. Negative when line charging dominates." },
        "qShuntMvar": { "type": "number", "description": "Reactive power injected by bus shunts at the present voltage in MVAr." },
        "residualMvar": { "type": "number", "description": "Remaining imbalance in MVAr." }
      }
    },
    "DiagnosisFinding": {
      "type": "object",
      "description": "Conclusion of an ACLF diagnosis, supported by measured evidence.",
      "required": ["process", "verdict"],
      "properties": {
        "process": { "type": "string", "enum": ["non_convergence", "low_voltage"], "description": "Diagnosis process." },
        "verdict": { "type": "string", "enum": ["no_solution", "data_error", "real_demand", "model_masking"], "description": "no_solution is past the P-V nose. model_masking is a converged but unphysical or shed-load state." },
        "busClass": { "type": "string", "enum": ["source", "conduit", "victim"], "description": "source has the demand, conduit carries reactive power through, victim inherits the voltage above it." },
        "bindingElementId": { "type": "string", "description": "Branch or generator that limits the solution." },
        "evidence": { "type": "array", "items": { "type": "string" }, "description": "Measurements that support the verdict." }
      }
    },
    "Report": {
      "type": "object",
      "description": "Markdown report generated from a result set.",
      "required": ["reportType", "path"],
      "properties": {
        "reportType": { "type": "string", "enum": ["aclf", "nerc"], "description": "aclf is AC_Loadflow_Report.md. nerc is NERC_TPL_001_5_Report.md and needs a contingency CSV." },
        "path": { "type": "string", "description": "Report file path." },
        "resultDir": { "type": "string", "description": "Result directory the report was built from." },
        "status": { "type": "string", "enum": ["PASS", "FAIL", "INCONCLUSIVE"], "description": "Assessment status in a NERC report." }
      }
    },
    "Diagram": {
      "type": "object",
      "description": "One-line diagram of a case stored in its diagram/ folder.",
      "required": ["path"],
      "properties": {
        "path": { "type": "string", "description": ".drawio file path." },
        "generated": { "type": "boolean", "description": "True for the generated <stem>-oneline-generate.drawio, which regeneration replaces." },
        "symbols": { "type": "string", "enum": ["none", "gen", "load", "both"], "description": "Equipment symbols drawn." },
        "resultSource": { "type": "string", "enum": ["Basecase", "CopiedCase"], "description": "Result set that annotates the Diagram tab view." }
      }
    },
    "Criterion": {
      "type": "object",
      "description": "A named threshold and the config it comes from. The same name can have different values in different processes.",
      "required": ["name", "value", "unit", "source"],
      "properties": {
        "name": { "type": "string", "description": "Criterion name, for example heavy_loading." },
        "value": { "type": "number", "description": "Threshold value." },
        "unit": { "type": "string", "enum": ["pu", "%"], "description": "Unit of the value." },
        "source": { "type": "string", "description": "Config file and key, or built-in default." },
        "process": { "type": "string", "enum": ["report", "diagram", "ca", "optadj", "query"], "description": "Process that applies the criterion." }
      }
    }
  }
}
