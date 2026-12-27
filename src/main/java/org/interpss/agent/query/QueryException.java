package org.interpss.agent.query;

/**
 * Explicit query failure with a stable {@code errorCode} for the tool contract.
 * Extends {@link IllegalArgumentException} so existing Java tests still catch
 * the same exception type.
 */
public final class QueryException extends IllegalArgumentException {

    private final String code;

    public QueryException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }

    public static QueryException noCase() {
        return new QueryException(QueryContract.NO_CASE, "no loaded case");
    }

    public static QueryException unknownId(String id) {
        return new QueryException(QueryContract.UNKNOWN_ID, "unknown ID: " + id);
    }

    public static QueryException ambiguousId(String id) {
        return new QueryException(QueryContract.AMBIGUOUS_ID, "ambiguous ID: " + id);
    }

    public static QueryException missingResults(String fileName) {
        return new QueryException(QueryContract.MISSING_RESULTS, "missing contingency results: " + fileName);
    }

    public static QueryException notSolved() {
        return new QueryException(QueryContract.NOT_SOLVED, "AC load flow has not converged");
    }

    public static QueryException notConverged(String what) {
        return new QueryException(QueryContract.NOT_CONVERGED, what);
    }

    public static QueryException notNodeBreaker() {
        return new QueryException(QueryContract.NOT_NODE_BREAKER, "network is not a node-breaker model");
    }

    public static QueryException noCaseVlimit(String busId) {
        return new QueryException(QueryContract.NO_CASE_VLIMIT, "bus has no usable case voltage limit: " + busId);
    }

    public static QueryException invalid(String message) {
        return new QueryException(QueryContract.INVALID_ARGUMENT, message);
    }

    public static QueryException loadFailed(String message) {
        return new QueryException(QueryContract.LOAD_FAILED, message);
    }
}
