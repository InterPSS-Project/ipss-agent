// Generated from docs/ontology/interpss-vocabulary.schema.json — keep the two in sync
// (the client guard asserts equality). A static module rather than a file read at run time:
// the DSH Host does not resolve a package-relative asset through import.meta.url.
export const ONTOLOGY_VOCABULARY = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://interpss.local/ontology/interpss-vocabulary.schema.json",
  "title": "InterPSS agent vocabulary",
  "description": "Schema-only vocabulary for the InterPSS agent. Instances stay in InterPSS. Object IDs are InterPSS IDs.",
  "vocabularyVersion": 1,
  "contractVersion": 1,
  "$defs": {
    "ratingProvider": {
      "type": "string",
      "enum": [
        "RATING_A",
        "RATING_B",
        "default"
      ],
      "description": "CA rating basis. default is the library provider, which is rating B on the current engine."
    },
    "voltageBand": {
      "type": "string",
      "enum": [
        "nerc_p0",
        "nerc_p1",
        "case",
        "custom"
      ],
      "description": "nerc_p0 is 0.95-1.05 pu. nerc_p1 is 0.90-1.05 pu. case uses the bus vLimit. custom uses caller vMinPu/vMaxPu."
    },
    "StudyCase": {
      "type": "object",
      "required": [
        "id",
        "path",
        "onCopy",
        "solved"
      ],
      "properties": {
        "id": {
          "type": "string",
          "description": "Case path."
        },
        "path": {
          "type": "string"
        },
        "format": {
          "type": "string",
          "enum": [
            "ieee",
            "psse",
            "bpa"
          ]
        },
        "onCopy": {
          "type": "boolean",
          "description": "True when the working copy is the active network."
        },
        "solved": {
          "type": "boolean",
          "description": "True when AC load flow has converged on the active network."
        }
      }
    },
    "Bus": {
      "type": "object",
      "required": [
        "id",
        "number"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "Bus16"
          ]
        },
        "number": {
          "type": "integer"
        },
        "name": {
          "type": "string"
        },
        "nomVoltV": {
          "type": "number",
          "description": "Nominal voltage in volts. 100000 is 100 kV."
        },
        "voltageMagPu": {
          "type": "number",
          "description": "Solved voltage magnitude in pu."
        },
        "vMinPu": {
          "type": "number",
          "description": "Case voltage lower limit in pu, when the bus stores a usable vLimit."
        },
        "vMaxPu": {
          "type": "number",
          "description": "Case voltage upper limit in pu, when the bus stores a usable vLimit."
        },
        "inService": {
          "type": "boolean"
        },
        "substationId": {
          "type": "string",
          "description": "Present on a node-breaker model."
        }
      }
    },
    "Branch": {
      "type": "object",
      "required": [
        "id",
        "from",
        "to",
        "circuit"
      ],
      "properties": {
        "id": {
          "type": "string",
          "description": "Canonical directional ID, for example Bus16->Bus15(1). Lookups accept the reversed endpoint order.",
          "examples": [
            "Bus16->Bus15(1)"
          ]
        },
        "from": {
          "type": "string"
        },
        "to": {
          "type": "string"
        },
        "circuit": {
          "type": "string"
        },
        "inService": {
          "type": "boolean"
        },
        "isXfmr": {
          "type": "boolean",
          "description": "IEEE CDF transformers are branches with isXfmr true."
        },
        "rateAMva": {
          "type": "number",
          "description": "Rating A in MVA. Base-case AC Loading% uses rating A."
        },
        "rateBMva": {
          "type": "number",
          "description": "Rating B in MVA. When rating MVA 2 is zero, lines use rating A x 1.15 and transformers use rating A x 1.35."
        }
      }
    },
    "Generator": {
      "type": "object",
      "required": [
        "id",
        "bus"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "Bus31-G1"
          ]
        },
        "bus": {
          "type": "string"
        },
        "pMinPu": {
          "type": "number",
          "description": "Minimum active power in pu on the 100 MVA system base."
        },
        "pMaxPu": {
          "type": "number",
          "description": "Maximum active power in pu on the 100 MVA system base."
        },
        "pGenPu": {
          "type": "number",
          "description": "Scheduled or solved active power in pu."
        },
        "upHeadroomPu": {
          "type": "number",
          "description": "Remaining raise margin to Pmax, in pu."
        }
      }
    },
    "Load": {
      "type": "object",
      "required": [
        "id",
        "bus"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "Bus3-L1"
          ]
        },
        "bus": {
          "type": "string"
        },
        "pPu": {
          "type": "number",
          "description": "Active load in pu."
        },
        "qPu": {
          "type": "number",
          "description": "Reactive load in pu."
        }
      }
    },
    "ContingencyResult": {
      "type": "object",
      "required": [
        "outageBranchId",
        "monitoredBranchId",
        "loadingPct",
        "ratingProvider"
      ],
      "properties": {
        "outageBranchId": {
          "type": "string"
        },
        "monitoredBranchId": {
          "type": "string"
        },
        "postFlowMw": {
          "type": "number",
          "description": "Post-contingency DC flow in MW."
        },
        "ratingMw": {
          "type": "number",
          "description": "The MVA rating used for LoadingPercent."
        },
        "loadingPct": {
          "type": "number"
        },
        "ratingProvider": {
          "$ref": "#/$defs/ratingProvider"
        },
        "analysis": {
          "const": "DCLF"
        },
        "overloaded": {
          "type": "boolean",
          "description": "True when loadingPct is at least 100 on the stated rating."
        }
      }
    },
    "Sensitivity": {
      "type": "object",
      "required": [
        "type",
        "injectBusId",
        "value",
        "unit",
        "analysis"
      ],
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "QVOLTAGE",
            "BRANCH_FLOW"
          ]
        },
        "injectBusId": {
          "type": "string"
        },
        "monitorBusId": {
          "type": "string"
        },
        "monitorBranchId": {
          "type": "string"
        },
        "value": {
          "type": "number"
        },
        "unit": {
          "const": "pu/pu"
        },
        "analysis": {
          "type": "string",
          "enum": [
            "Bprime",
            "DCLF"
          ]
        },
        "swingInjection": {
          "type": "boolean"
        }
      }
    },
    "Substation": {
      "type": "object",
      "required": [
        "id",
        "name"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "1"
          ]
        },
        "name": {
          "type": "string",
          "examples": [
            "STATION 1"
          ]
        },
        "nodeCount": {
          "type": "integer"
        },
        "switchCount": {
          "type": "integer"
        }
      }
    },
    "NBNode": {
      "type": "object",
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "NBNode_1-1@STATION 1"
          ]
        },
        "name": {
          "type": "string"
        },
        "substationId": {
          "type": "string"
        },
        "bus": {
          "type": "string"
        }
      }
    },
    "NBSwitch": {
      "type": "object",
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "examples": [
            "NBSwitch_1-1-2-1@STATION 1"
          ]
        },
        "name": {
          "type": "string",
          "examples": [
            "Sw-BusBars"
          ]
        },
        "switchType": {
          "type": "string"
        },
        "closed": {
          "type": "boolean",
          "description": "True when current status is 1."
        },
        "fromNodeId": {
          "type": "string"
        },
        "toNodeId": {
          "type": "string"
        }
      }
    }
  }
}
