package org.interpss.agent.query;

import com.google.gson.JsonObject;

/**
 * Pinned query-tool contract. Successful replies carry {@code contractVersion}
 * and {@code vocabularyVersion}. Failures carry {@code errorCode}.
 */
public final class QueryContract {

    public static final int CONTRACT_VERSION = 5;
    public static final int VOCABULARY_VERSION = 2;

    public static final int MAX_ROWS = 100;
    public static final int MAX_OUTSIDE_BUSES = 100;
    public static final int MAX_SUBSTATIONS = 200;

    public static final String NO_CASE = "NO_CASE";
    public static final String UNKNOWN_ID = "UNKNOWN_ID";
    public static final String AMBIGUOUS_ID = "AMBIGUOUS_ID";
    public static final String MISSING_RESULTS = "MISSING_RESULTS";
    public static final String NOT_SOLVED = "NOT_SOLVED";
    public static final String NOT_CONVERGED = "NOT_CONVERGED";
    public static final String NOT_NODE_BREAKER = "NOT_NODE_BREAKER";
    public static final String NO_CASE_VLIMIT = "NO_CASE_VLIMIT";
    public static final String INVALID_ARGUMENT = "INVALID_ARGUMENT";
    public static final String LOAD_FAILED = "LOAD_FAILED";

    private QueryContract() {
    }

    public static JsonObject stamp(JsonObject out) {
        out.addProperty("contractVersion", CONTRACT_VERSION);
        out.addProperty("vocabularyVersion", VOCABULARY_VERSION);
        return out;
    }

    public static String errorCode(Exception e) {
        if (e instanceof QueryException query) {
            return query.code();
        }
        String message = e.getMessage() == null ? "" : e.getMessage();
        if (message.contains("no loaded case")) {
            return NO_CASE;
        }
        if (message.startsWith("unknown ID:")) {
            return UNKNOWN_ID;
        }
        if (message.startsWith("ambiguous ID:")) {
            return AMBIGUOUS_ID;
        }
        if (message.startsWith("missing contingency results:")) {
            return MISSING_RESULTS;
        }
        if (message.contains("AC load flow has not converged")) {
            return NOT_SOLVED;
        }
        if (message.contains("did not converge")) {
            return NOT_CONVERGED;
        }
        if (message.contains("not a node-breaker")) {
            return NOT_NODE_BREAKER;
        }
        if (message.contains("no usable case voltage limit")) {
            return NO_CASE_VLIMIT;
        }
        if (message.contains("No such file") || message.contains("does not exist")
                || message.contains("not found")) {
            return LOAD_FAILED;
        }
        return INVALID_ARGUMENT;
    }

    public static JsonObject error(Exception e) {
        JsonObject out = new JsonObject();
        out.addProperty("ok", false);
        out.addProperty("error", e.getMessage() == null ? e.toString() : e.getMessage());
        out.addProperty("errorCode", errorCode(e));
        return stamp(out);
    }
}
