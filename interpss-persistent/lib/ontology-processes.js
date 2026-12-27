// Generated from docs/ontology/interpss-processes.json — keep the two in sync
// (the client guard asserts equality). A static module rather than a file read at run time:
// the DSH Host does not resolve a package-relative asset through import.meta.url.
export const ONTOLOGY_PROCESSES = {
  "catalogVersion": 1,
  "vocabularyVersion": 2,
  "description": "Descriptive catalog of InterPSS business processes. It records how each process is run and does not execute anything.",
  "processes": [
    {
      "id": "case_setup",
      "name": "Case setup",
      "goal": "Load a simulation case into the in-memory bridge and inspect its network.",
      "skill": "$ipss-case-load",
      "concepts": [
        "StudyCase",
        "Bus",
        "Branch",
        "Generator",
        "Load"
      ],
      "prerequisites": [
        "A case file under wspace/data/ in IEEE CDF, PSS/E RAW, or BPA Dat format."
      ],
      "steps": [
        {
          "action": "Load the case, or reuse it when the bridge already holds it.",
          "via": "interpss_case_load",
          "changesModel": true
        },
        {
          "action": "Check bus and branch counts, totals, and convergence.",
          "via": "interpss_network_info",
          "changesModel": false
        },
        {
          "action": "Inspect the study settings and readiness.",
          "via": "ipss_ontology_get_study_context",
          "changesModel": false
        }
      ],
      "outputs": [
        "The in-memory base case.",
        "Network information."
      ],
      "pitfalls": [
        "interpss_case_load does not re-parse a case the bridge already holds. Use the tab Load button or reload: true on a script run.",
        "Loading a different case discards the previous solution, script edits, and working copy.",
        "Without a case argument, tools use the tab selection and then the held case."
      ]
    },
    {
      "id": "aclf",
      "name": "AC load flow",
      "goal": "Solve the AC load flow and write the bus, branch, generator, and load tables.",
      "skill": "$ipss-case-aclf",
      "concepts": [
        "AclfRun",
        "RunConfig",
        "ResultSet",
        "Bus",
        "Branch"
      ],
      "prerequisites": [
        "A loaded case.",
        "ACLF settings in the case config/aclf_run.json, or the project config/aclf_run.json."
      ],
      "steps": [
        {
          "action": "Review the effective ACLF settings.",
          "via": "ipss_ontology_get_study_context",
          "changesModel": false
        },
        {
          "action": "Solve the base case.",
          "via": "interpss_run_aclf",
          "changesModel": true
        },
        {
          "action": "Rank voltages, generation, loads, and flows.",
          "via": "interpss_case_summary",
          "changesModel": false
        },
        {
          "action": "Check buses outside the voltage band.",
          "via": "ipss_ontology_get_voltage_context",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/<stem>_DF_bus.csv, _DF_branch.csv, _DF_gen.csv, _DF_load.csv",
        "result/<stem>_network_info.txt"
      ],
      "pitfalls": [
        "Converged: false is a completed call with an unsuccessful solve.",
        "interpss_run_aclf solves the base even when a working copy exists. Pass onCopy: true for the copy.",
        "Each solve overwrites the result files of its target.",
        "Summary branch ranking uses flow magnitude. Loading percent is in the branch table."
      ]
    },
    {
      "id": "ca",
      "name": "Contingency analysis",
      "goal": "Screen outages with DC contingency analysis and record branches at or above the scan threshold.",
      "skill": "$ipss-case-ca",
      "concepts": [
        "ContingencyRun",
        "ContingencySet",
        "MonitorSet",
        "ContingencyResult",
        "Criterion"
      ],
      "prerequisites": [
        "A loaded case.",
        "Branch ratings on the monitored branches.",
        "Optional config/ca_run.json, contingency JSON, and monitored-branch JSON in the case folder."
      ],
      "steps": [
        {
          "action": "Check CA readiness and the effective settings.",
          "via": "ipss_ontology_get_study_context",
          "changesModel": false
        },
        {
          "action": "Run the DC contingency analysis on the active network.",
          "via": "interpss_run_ca",
          "changesModel": false
        },
        {
          "action": "Read the flagged rows with their rating basis and run summary.",
          "via": "ipss_ontology_get_contingency_context",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/<stem>_DF_contingency.csv",
        "result/<stem>_DF_contingency_summary.json"
      ],
      "pitfalls": [
        "The default 90% scan threshold records near-limit rows. An overload is at least 100%.",
        "Default CA uses rating B. Base-case AC loading and OptAdj use rating A.",
        "Unrated branches produce no flagged rows.",
        "CA screens the working copy when one exists and writes under result/copied/.",
        "Results from an earlier network state are marked mayBeStale."
      ]
    },
    {
      "id": "working_copy",
      "name": "Working-copy what-if",
      "goal": "Try an edit on an in-memory copy while the base case stays unchanged.",
      "skill": "$ipss-case-copy",
      "concepts": [
        "WorkingCopy",
        "ScenarioScript",
        "AclfRun",
        "ResultSet"
      ],
      "prerequisites": [
        "A loaded base case.",
        "A Groovy script in the case scripts/ folder or inline Groovy."
      ],
      "steps": [
        {
          "action": "Create or refresh the working copy from the base.",
          "via": "interpss_case_copy",
          "changesModel": true
        },
        {
          "action": "Apply the edit to the copy with onCopy: true.",
          "via": "interpss_run_gvy",
          "changesModel": true
        },
        {
          "action": "Solve the copy with onCopy: true.",
          "via": "interpss_run_aclf",
          "changesModel": true
        },
        {
          "action": "Inspect the copy results.",
          "via": "interpss_case_summary",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/copied/<stem>_copy_*"
      ],
      "pitfalls": [
        "A script edits the model in place and does not solve. There is no rollback.",
        "Relative edits accumulate when repeated. Prefer absolute values.",
        "reload: true cannot be combined with onCopy: true and discards the copy.",
        "Summary and network information describe the copy while one exists."
      ]
    },
    {
      "id": "loadq",
      "name": "Load-Q adjustment",
      "goal": "Bring a bus voltage into a target band by changing reactive load.",
      "skill": "$ipss-adj-aclf-loadq",
      "concepts": [
        "LoadQAdjustment",
        "Sensitivity",
        "Load",
        "WorkingCopy",
        "ScenarioScript"
      ],
      "prerequisites": [
        "A loaded case and a target voltage band.",
        "The contribute-load ID to edit."
      ],
      "steps": [
        {
          "action": "Create the working copy.",
          "via": "interpss_case_copy",
          "changesModel": true
        },
        {
          "action": "Solve the copy.",
          "via": "interpss_run_aclf",
          "changesModel": true
        },
        {
          "action": "Measure dV/dQ and get a first-cut load-Q change for the band.",
          "via": "ipss_ontology_get_sensitivity",
          "changesModel": false
        },
        {
          "action": "Refresh the copy.",
          "via": "interpss_case_copy",
          "changesModel": true
        },
        {
          "action": "Set the contribute load Q on the copy.",
          "via": "interpss_run_gvy",
          "changesModel": true
        },
        {
          "action": "Solve the copy and confirm the voltage.",
          "via": "interpss_run_aclf",
          "changesModel": true
        }
      ],
      "outputs": [
        "result/copied/<stem>_copy_DF_bus.csv",
        "The confirmed load-Q value."
      ],
      "pitfalls": [
        "dV/dQ is for Q injection. Reduce load Q to raise voltage.",
        "The B″ estimate is a first cut. Refine it with AC solves on a stressed case.",
        "Edit getContributeLoad(loadId).loadCP. Changing the aggregate bus.loadQ has no effect.",
        "Refresh the copy between independent probes.",
        "Coupled buses need a matrix of sensitivities."
      ]
    },
    {
      "id": "optadj",
      "name": "OptAdj redispatch",
      "goal": "Redispatch generator active power to relieve base-case, N-1, or combined thermal overloads.",
      "skill": "$ipss-adj-optgenp",
      "concepts": [
        "OptAdjRun",
        "GenAdjustment",
        "OptAdjBranchResult",
        "ContingencySet",
        "MonitorSet",
        "Criterion"
      ],
      "prerequisites": [
        "A P limit on every active generator.",
        "Rating A on every branch.",
        "A fresh working copy for each onCopy run."
      ],
      "steps": [
        {
          "action": "Check OptAdj readiness and settings.",
          "via": "ipss_ontology_get_study_context",
          "changesModel": false
        },
        {
          "action": "Apply missing generator limits and branch ratings on the base.",
          "via": "interpss_run_gvy",
          "changesModel": true
        },
        {
          "action": "Create a fresh working copy.",
          "via": "interpss_case_copy",
          "changesModel": true
        },
        {
          "action": "Redispatch the copy with onCopy: true and applyAndSolve: true.",
          "via": "interpss_case_optadj",
          "changesModel": true
        },
        {
          "action": "Read the generator and branch results.",
          "via": "ipss_ontology_get_optadj_result",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/copied/<stem>_copy_DF_optadj_gen.csv",
        "result/copied/<stem>_copy_DF_optadj_branch.csv",
        "ACLF tables of the redispatched copy when applyAndSolve is true."
      ],
      "pitfalls": [
        "The skill defaults to genAdjBoth. The tool defaults to genAdjBaseCase.",
        "Without applyAndSolve the redispatch stays in the CSVs.",
        "Every mode writes the same CSV pair, so the last run wins.",
        "OptAdj generator values are MW. Generator entity values are pu.",
        "OptAdj uses rating A and a DC model.",
        "Some rows can stay above the enforce threshold when generator limits bind."
      ]
    },
    {
      "id": "diag_nonverge",
      "name": "Non-convergence diagnosis",
      "goal": "Decide whether a failed or implausible AC load flow is past its transfer limit, has a data error, or was masked by the load model.",
      "skill": "$ipss-diag-aclf-nonverge",
      "concepts": [
        "DiagnosisFinding",
        "AclfRun",
        "ReactiveBalance",
        "WorkingCopy"
      ],
      "prerequisites": [
        "An AC load flow that did not converge or returned an implausible solution."
      ],
      "steps": [
        {
          "action": "Reproduce the failure and record the mismatch bus.",
          "via": "interpss_run_aclf",
          "changesModel": true
        },
        {
          "action": "Re-parse the file on disk with reload: true.",
          "via": "interpss_run_gvy",
          "changesModel": true
        },
        {
          "action": "Compare with a reference case when one exists.",
          "via": "$ipss-diag-aclf-nonverge",
          "changesModel": false
        },
        {
          "action": "Check the load model and served load.",
          "via": "ipss_ontology_get_aclf_context",
          "changesModel": false
        },
        {
          "action": "Bracket and bisect the limit on refreshed working copies.",
          "via": "interpss_case_copy",
          "changesModel": true
        },
        {
          "action": "Validate the last converged state.",
          "via": "ipss_ontology_get_aclf_context",
          "changesModel": false
        }
      ],
      "outputs": [
        "A verdict, the limit value, and the state at the limit."
      ],
      "pitfalls": [
        "Do not quote totals from a diverged iterate.",
        "busLoadLowVoltAdj can shed load and make a case look converged.",
        "Refresh the copy after a failed trial."
      ]
    },
    {
      "id": "diag_lowvolt",
      "name": "Low-voltage diagnosis",
      "goal": "Explain why a group of buses sits below its voltage band on a converged AC load flow.",
      "skill": "$ipss-diag-aclf-low-volt",
      "concepts": [
        "DiagnosisFinding",
        "ReactiveBalance",
        "Generator",
        "Branch",
        "Load"
      ],
      "prerequisites": [
        "A converged AC load flow."
      ],
      "steps": [
        {
          "action": "Find the low buses and the band they violate.",
          "via": "ipss_ontology_get_voltage_context",
          "changesModel": false
        },
        {
          "action": "Check served load, angle spread, reactive balance, and generator Q limits.",
          "via": "ipss_ontology_get_aclf_context",
          "changesModel": false
        },
        {
          "action": "Compare with a reference case when one exists.",
          "via": "$ipss-diag-aclf-low-volt",
          "changesModel": false
        },
        {
          "action": "Attribute the voltage drop on the branches feeding each low bus.",
          "via": "ipss_ontology_get_aclf_context",
          "changesModel": false
        },
        {
          "action": "Classify buses as source, conduit, or victim and size the remedy.",
          "via": "$ipss-diag-aclf-low-volt",
          "changesModel": false
        }
      ],
      "outputs": [
        "A verdict, the classified low set, the reactive accounting, and a remedy."
      ],
      "pitfalls": [
        "Rank order is not a diagnosis.",
        "A PV bus below its setpoint may have converted at its Q limit.",
        "The PV bus limit controls count is not a violation count.",
        "Shunt output scales with V squared."
      ]
    },
    {
      "id": "reporting",
      "name": "Reporting",
      "goal": "Generate ACLF or NERC TPL-001-5 reports from result files.",
      "skill": "$nerc-report-html",
      "concepts": [
        "Report",
        "ResultSet",
        "Criterion"
      ],
      "prerequisites": [
        "ACLF result tables.",
        "A contingency CSV for a NERC report."
      ],
      "steps": [
        {
          "action": "Check which result files and reports exist.",
          "via": "ipss_ontology_get_study_context",
          "changesModel": false
        },
        {
          "action": "Generate the Markdown report from the result card or the InterPSS tab.",
          "via": "IpssCmd report",
          "changesModel": false
        },
        {
          "action": "Build an interactive HTML dashboard from a NERC report.",
          "via": "$nerc-report-html",
          "changesModel": false
        },
        {
          "action": "Convert a NERC report into slides.",
          "via": "$nerc-report-slides",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/AC_Loadflow_Report.md",
        "result/NERC_TPL_001_5_Report.md"
      ],
      "pitfalls": [
        "The Chat ACLF card always builds the ACLF report.",
        "Report criteria come from config/gen_report.json, where heavy loading is 80%.",
        "Older CA results without the summary sidecar leave screening totals inconclusive."
      ]
    },
    {
      "id": "diagram",
      "name": "One-line diagram",
      "goal": "Draw a one-line diagram of the case and view it with result annotations.",
      "skill": "$ipss-case-diagram",
      "concepts": [
        "Diagram",
        "ResultSet",
        "Criterion"
      ],
      "prerequisites": [
        "result/<stem>_DF_bus.csv and _DF_branch.csv.",
        "Generator and load tables when symbols are requested."
      ],
      "steps": [
        {
          "action": "Solve the base case.",
          "via": "interpss_run_aclf",
          "changesModel": true
        },
        {
          "action": "Generate the diagram.",
          "via": "$ipss-case-diagram",
          "changesModel": false
        },
        {
          "action": "Adjust layout or routing when needed.",
          "via": "$ipss-drawio-adjust",
          "changesModel": false
        },
        {
          "action": "View the diagram with Basecase or CopiedCase results.",
          "via": "Diagram tab",
          "changesModel": false
        }
      ],
      "outputs": [
        "diagram/<stem>-oneline-generate.drawio and a PNG preview."
      ],
      "pitfalls": [
        "Regenerating replaces the generated file. Save hand edits under another name.",
        "Diagram flags use config/net_diagram.json: 0.9 to 1.1 pu and 90% heavy loading.",
        "OptAdj loading appears only with the CopiedCase source."
      ]
    },
    {
      "id": "batch",
      "name": "Batch workflow",
      "goal": "Run ACLF, CA, and reporting in a separate CLI process.",
      "skill": "$ipss-sim",
      "concepts": [
        "StudyCase",
        "AclfRun",
        "ContingencyRun",
        "Report"
      ],
      "prerequisites": [
        "Java 21 and the built uber JAR.",
        "A case file under wspace/data/."
      ],
      "steps": [
        {
          "action": "Discover the case and companion JSON files in the case folder.",
          "via": "$ipss-sim",
          "changesModel": false
        },
        {
          "action": "Run ACLF, CA, and the report.",
          "via": "$ipss-sim",
          "changesModel": false
        },
        {
          "action": "Inspect the result files.",
          "via": "$ipss-sim",
          "changesModel": false
        }
      ],
      "outputs": [
        "result/<stem>_DF_*.csv",
        "result/AC_Loadflow_Report.md or result/NERC_TPL_001_5_Report.md"
      ],
      "pitfalls": [
        "Batch runs do not share state with the in-memory bridge.",
        "Batch runs overwrite the base result files."
      ]
    }
  ]
}
