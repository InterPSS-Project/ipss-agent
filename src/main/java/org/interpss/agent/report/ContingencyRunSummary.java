package org.interpss.agent.report;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

/**
 * Run-wide facts about a completed DC contingency analysis.
 *
 * <p>The contingency CSV lists only the monitored branches whose post-contingency
 * loading reached the run threshold, so it cannot tell an empty (zero-overload)
 * result from a missing file and cannot supply the number of contingencies
 * screened or branches monitored. Those facts are persisted beside the CSV and
 * consumed by the NERC report.</p>
 */
public record ContingencyRunSummary(
        double thresholdPct,
        int contingencies,
        int monitoredBranches,
        int resultRows) {

    public static final int SCHEMA_VERSION = 1;

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    /** Path of the sidecar written next to {@code <stem>_DF_contingency.csv}. */
    public static Path path(Path resultDir, String stem) {
        return resultDir.resolve(stem + "_DF_contingency_summary.json");
    }

    /** Persist the summary atomically after a successful contingency run. */
    public void write(Path resultDir, String stem) throws IOException {
        write(resultDir, stem, null, null);
    }

    /**
     * Persist the summary plus the live-network fingerprint and the rating
     * provider the run used. Extra fields are ignored by older readers.
     */
    public void write(Path resultDir, String stem, String networkFingerprint, String ratingProvider)
            throws IOException {
        JsonObject out = new JsonObject();
        out.addProperty("schemaVersion", SCHEMA_VERSION);
        out.addProperty("thresholdPct", thresholdPct);
        out.addProperty("contingencies", contingencies);
        out.addProperty("monitoredBranches", monitoredBranches);
        out.addProperty("resultRows", resultRows);
        if (networkFingerprint != null && !networkFingerprint.isBlank()) {
            out.addProperty("networkFingerprint", networkFingerprint);
        }
        if (ratingProvider != null && !ratingProvider.isBlank()) {
            out.addProperty("ratingProvider", ratingProvider);
        }

        Path target = path(resultDir, stem);
        Path tmp = target.resolveSibling(target.getFileName() + ".tmp");
        Files.writeString(tmp, GSON.toJson(out) + System.lineSeparator(), StandardCharsets.UTF_8);
        try {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException atomicUnsupported) {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    /** Fingerprint stored by a later run, or {@code null} when the sidecar has none. */
    public static String readFingerprint(Path resultDir, String stem) {
        return readOptionalString(resultDir, stem, "networkFingerprint");
    }

    /** Rating provider stored by a later run, or {@code null} when the sidecar has none. */
    public static String readRatingProvider(Path resultDir, String stem) {
        return readOptionalString(resultDir, stem, "ratingProvider");
    }

    private static String readOptionalString(Path resultDir, String stem, String field) {
        Path file = path(resultDir, stem);
        if (!Files.isRegularFile(file)) {
            return null;
        }
        try {
            JsonObject o = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8)).getAsJsonObject();
            if (!o.has(field) || o.get(field).isJsonNull()) {
                return null;
            }
            String value = o.get(field).getAsString();
            return value == null || value.isBlank() ? null : value;
        } catch (RuntimeException | IOException e) {
            return null;
        }
    }

    /**
     * Optional read result. {@code summary} is null when the sidecar is absent
     * or unusable; {@code warning} is non-null only for a present but unusable
     * or inconsistent sidecar.
     */
    public record Lookup(ContingencyRunSummary summary, String warning) {
        public static Lookup absent() {
            return new Lookup(null, null);
        }
    }

    /**
     * Read the optional summary for a case result directory. A missing sidecar
     * is normal for older results and returns {@link Lookup#absent()}.
     */
    public static Lookup read(Path caseBase, String prefix, int csvRows) {
        Path file = path(caseBase, prefix);
        if (!Files.isRegularFile(file)) {
            return Lookup.absent();
        }
        try {
            JsonObject o = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8)).getAsJsonObject();
            if (!o.has("schemaVersion") || o.get("schemaVersion").getAsInt() != SCHEMA_VERSION) {
                return new Lookup(null, "unsupported contingency summary schema");
            }
            double threshold = requiredFinite(o, "thresholdPct");
            int contingencies = requiredNonNegativeInt(o, "contingencies");
            int monitored = requiredNonNegativeInt(o, "monitoredBranches");
            int rows = requiredNonNegativeInt(o, "resultRows");
            if (rows != csvRows || csvRows < 0) {
                return new Lookup(null, "contingency summary lists " + rows
                        + " result rows but the CSV contains " + csvRows);
            }
            return new Lookup(new ContingencyRunSummary(threshold, contingencies, monitored, rows), null);
        } catch (RuntimeException | IOException e) {
            return new Lookup(null, "invalid contingency summary: " + e.getMessage());
        }
    }

    private static double requiredFinite(JsonObject o, String field) {
        double value = o.get(field).getAsDouble();
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException(field + " must be finite");
        }
        return value;
    }

    private static int requiredNonNegativeInt(JsonObject o, String field) {
        double raw = o.get(field).getAsDouble();
        if (!Double.isFinite(raw) || raw < 0 || raw != Math.rint(raw) || raw > Integer.MAX_VALUE) {
            throw new IllegalArgumentException(field + " must be a non-negative integer");
        }
        return (int) raw;
    }
}
