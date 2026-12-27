# Query contract

Pinned versions: `contractVersion` 1, `vocabularyVersion` 1.

This contract covers the seven read-only `interpss_get_*` tools listed in [VOCABULARY.md](VOCABULARY.md). The versions are defined in `QueryContract.java` and repeated in [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json).

## Successful replies

Every successful reply carries:

| Field | Meaning |
| --- | --- |
| `ok` | `true` |
| `case` | Case path that was read |
| `net`, `onCopy` | `base` or `copy`, and whether the working copy was read |
| `contractVersion`, `vocabularyVersion` | Pinned versions |
| `source` or `sourceFile` | `live-network`, or the contingency CSV file name |

## Error codes

Failures from the Java query layer return `ok: false`, `error`, `errorCode`, and the same version pins. The Node tools pass these fields through.

| `errorCode` | Meaning |
| --- | --- |
| `NO_CASE` | No live network is loaded and no case path was given. |
| `LOAD_FAILED` | The case path could not be loaded. |
| `UNKNOWN_ID` | The requested InterPSS ID does not resolve. |
| `AMBIGUOUS_ID` | A name matches more than one substation, node, or switch. |
| `MISSING_RESULTS` | The contingency CSV for this case/copy is absent. |
| `NOT_SOLVED` | AC load flow has not converged. Required for voltage and `QVOLTAGE`. |
| `NOT_CONVERGED` | DC load flow did not converge for a sensitivity or redispatch query. |
| `NOT_NODE_BREAKER` | The case has no node-breaker substations. |
| `NO_CASE_VLIMIT` | Band `case` was requested and the bus has no usable `vLimit`. |
| `INVALID_ARGUMENT` | Hops, band, type, or another argument is out of contract. Unexpected Java exceptions also use this code. |

Errors raised by the Node tool before it calls Java return `ok: false`, `error`, and `source` without an `errorCode`. These include no selected case, a missing required argument, an unavailable bridge, and a failed case load.

Stale contingency results are not an error. The reply sets `mayBeStale` true and gives a `staleReason` when the live network fingerprint differs from the CA sidecar or the sidecar has no fingerprint. The fingerprint covers branch status and ratings and generator status and P limits.

## Branch IDs

Branch IDs are directional. Lookup accepts the reversed endpoint order and returns the canonical stored ID. `interpss_get_network_entity` sets `storedId` false when the requested ID is not itself a stored object ID, and adds `storedIdNote` for a reversed branch ID.

## Payload bounds

On large cases, list replies are capped and report the full count:

| Reply | Cap | Full count | Returned count |
| --- | --- | --- | --- |
| Contingency and redispatch rows | `QueryContract.MAX_ROWS` (100) | `matchCount` | `rowCount` |
| Buses outside a voltage band | `QueryContract.MAX_OUTSIDE_BUSES` (100) | `outsideCount` | Length of `busesOutsideBand` |
| Substation list | `QueryContract.MAX_SUBSTATIONS` (200) | `substationCount` | Length of `substations` |

`truncated` is true when the cap applied. Capped lists keep source order. Filter by ID to retrieve a specific row.

## Ontology tab RPCs

The DSH Ontology tab (1.1.1) uses two Host RPCs:

- `ontologyManifest` returns the vocabulary, both version pins, and each query tool's name, title, description, and parameter schema. It does not start the JVM.
- `runOntologyQuery({ tool, args, sessionId })` runs one `interpss_get_*` tool through that tool's own handler and returns its reply unchanged. Any other tool name is refused with `ok: false` and `error`.

## Engine pin

This checkout's query tools run against `ipss.core.lib` 1.4.9 and the matching `ipss_runnable.jar` already bundled in the repository.
