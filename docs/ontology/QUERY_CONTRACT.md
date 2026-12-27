# Query contract

Pinned versions: `contractVersion` 1, `vocabularyVersion` 1.

Every successful read-only query reply carries those two fields, the case path, and whether the working copy was read.

## Error codes

Failures return `ok: false`, `error`, `errorCode`, and the same version pins.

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
| `INVALID_ARGUMENT` | Hops, band, type, or another argument is out of contract. |

Stale contingency results are not an error. The reply sets `mayBeStale` true and names the fingerprint mismatch.

## Branch IDs

Branch IDs are directional. Lookup accepts the reversed endpoint order and returns the canonical stored ID. The reply sets `storedId` false when the requested ID is not itself a stored object ID.

## Payload bounds

On large cases, list replies are capped and report the full count:

- contingency and redispatch rows: `QueryContract.MAX_ROWS` (100)
- buses outside a voltage band: `QueryContract.MAX_OUTSIDE_BUSES` (100)
- substation list: `QueryContract.MAX_SUBSTATIONS` (200)

`truncated` is true when the cap applied. Filter by ID to retrieve a specific row.

## Engine pin

This checkout's query tools run against `ipss.core.lib` 1.4.9 and the matching `ipss_runnable.jar` already bundled in the repository.