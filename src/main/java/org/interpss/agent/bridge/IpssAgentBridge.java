package org.interpss.agent.bridge;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.interpss.agent.input.NetworkLoader;
import org.interpss.agent.model.SimuModelRepository;
import org.interpss.agent.query.NetworkQuery;
import org.interpss.agent.query.ProcessQuery;
import org.interpss.agent.query.QueryContract;
import org.interpss.agent.query.QueryException;
import org.interpss.agent.query.StudyQuery;
import org.interpss.agent.report.ReportRunner;
import org.interpss.agent.report.ReportType;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.runner.ContingencyRunner;
import org.interpss.agent.runner.GvyScriptRunner;
import org.interpss.agent.runner.OptAdjRunner;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.runner.config.OptAdjRunConfig;
import org.interpss.agent.util.IpssNetworkInfo;
import org.interpss.agent.util.ProjectPaths;
import org.interpss.plugin.result.AclfResultAdapter;
import org.interpss.plugin.result.AclfResultContainer;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfNetwork;

/**
 * In-process facade for the Node (Cordis Host) bridge. All public methods are
 * {@code synchronized} so concurrent Host RPCs serialize on the single
 * repository. After {@link #copyCase()}, reads and mutations prefer the working
 * copy until a load/reload clears it. Return values are JSON strings (or plain
 * text for {@link #getNetworkInfo()}) so the JS bridge stays simple; the JS side
 * never touches EMF/{@link AclfNetwork} objects.
 */
public final class IpssAgentBridge {

    private static final Gson GSON = new Gson();

    private final SimuModelRepository repo = new SimuModelRepository();
    private String loadedInput = null;

    /** Load ieee|psse into the base-case cache; does not run load flow. */
    public synchronized String loadCase(String format, String absoluteCasePath) {
        try {
            AclfNetwork net = NetworkLoader.loadNetwork(format, absoluteCasePath);
            repo.setAclfNetBase(net);
            loadedInput = absoluteCasePath;
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("format", format);
            o.addProperty("input", absoluteCasePath);
            o.addProperty("busCount", net.getNoActiveBus());
            o.addProperty("branchCount", net.getNoActiveBranch());
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Deep-copy the held base case into the working-copy slot. Later
     * summarize / ACLF / CA / Groovy / OptAdj calls prefer that copy until a
     * load or {@code reload: true} replaces the base (and clears the copy).
     */
    public synchronized String copyCase() {
        AclfNetwork base = repo.getAclfNetBase();
        if (base == null || loadedInput == null) {
            JsonObject e = new JsonObject();
            e.addProperty("ok", false);
            e.addProperty("error", "no loaded network (run loadCase or runAclf first)");
            return GSON.toJson(e);
        }
        if (!repo.copyAclfNetBase()) {
            JsonObject e = new JsonObject();
            e.addProperty("ok", false);
            e.addProperty("error", "failed to copy the loaded base case");
            return GSON.toJson(e);
        }
        AclfNetwork copy = repo.getAclfNetCopy();
        JsonObject o = new JsonObject();
        o.addProperty("ok", true);
        o.addProperty("case", loadedInput);
        o.addProperty("copyName", copy.getName());
        o.addProperty("busCount", copy.getNoActiveBus());
        o.addProperty("branchCount", copy.getNoActiveBranch());
        o.addProperty("usingCopy", true);
        return GSON.toJson(o);
    }

    /**
     * Run ACLF on the active cached net (working copy when present, else base),
     * reusing it when the path matches, or load it first. Writes
     * {@code *_network_info.txt} + {@code *_DF_*.csv} under
     * {@code absoluteResultsDir} using {@code absoluteConfigPath}.
     */
    public synchronized String runAclf(String format, String absoluteCasePath,
            String absoluteConfigPath, String absoluteResultsDir, String stem) {
        try {
            AclfNetwork net = cachedOrLoad(format, absoluteCasePath);
            // When this call lands on the working copy, its tables belong beside the copy's other
            // results under `result/copied` with the `_copy` stem (0.9.26) — the same place OptAdj's
            // copy runs write, so one what-if surface never leaves a base result set behind.
            boolean onCopy = repo.getAclfNetCopy() != null;
            Path resultsDir = onCopy
                    ? Paths.get(absoluteResultsDir).resolve("copied")
                    : Paths.get(absoluteResultsDir);
            String outputStem = onCopy ? stem + "_copy" : stem;
            Files.createDirectories(resultsDir);
            AclfRunner.runOnNet(net, absoluteConfigPath, resultsDir, outputStem);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("net", activeNetLabel());
            o.addProperty("stem", outputStem);
            o.addProperty("subDir", onCopy ? "copied" : "");
            o.addProperty("converged", net.isLfConverged());
            o.addProperty("networkInfo", IpssNetworkInfo.format(net));
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Run ACLF on the working copy created by {@link #copyCase()}. The caller
     * chooses the results directory and stem (the chat tool passes
     * {@code .../result/copied} and a {@code <stem>_copy} stem), so a copy run never
     * touches the base-case result files. The loaded base and {@link #loadedInput}
     * are left unchanged; only the copy is solved.
     */
    public synchronized String runAclfOnCopy(String format, String absoluteCasePath,
            String absoluteConfigPath, String absoluteResultsDir, String stem) {
        AclfNetwork copy = repo.getAclfNetCopy();
        if (copy == null) {
            return errorJson("no working copy; run interpss_case_copy first");
        }
        if (loadedInput == null || !loadedInput.equals(absoluteCasePath)) {
            return errorJson("the working copy belongs to " + loadedInput + ", not " + absoluteCasePath);
        }
        try {
            Path resultsDir = Paths.get(absoluteResultsDir);
            Files.createDirectories(resultsDir);
            AclfRunner.runOnNet(copy, absoluteConfigPath, resultsDir, stem);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("net", "copy");
            o.addProperty("converged", copy.isLfConverged());
            o.addProperty("networkInfo", IpssNetworkInfo.format(copy));
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    private String errorJson(String message) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", false);
        o.addProperty("error", message);
        return GSON.toJson(o);
    }

    /**
     * Run DC contingency analysis on the cached base case (reusing it when the
     * path matches), or load it first. Writes {@code stem_DF_contingency.csv}
     * under {@code absoluteResultsDir}. Contingency and monitor JSON paths are
     * independently optional: null or blank uses N-1 / all-branch defaults in
     * {@link ContingencyRunner}.
     */
    public synchronized String runContingency(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteMonitorPath,
            String absoluteResultsDir, String stem) {
        return runContingencyWith(format, absoluteCasePath, absoluteContPath, absoluteMonitorPath,
                absoluteResultsDir, stem, CaRunConfig.DEFAULT);
    }

    /**
     * As above, with the violation-check loading (%) the caller asked for — the CA
     * dialog's field, the tool's `overloadThreshold`, or `config/ca_run.json`.
     */
    public synchronized String runContingency(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteMonitorPath,
            String absoluteResultsDir, String stem, double overloadThreshold) {
        return runContingencyWith(format, absoluteCasePath, absoluteContPath, absoluteMonitorPath,
                absoluteResultsDir, stem, CaRunConfig.DEFAULT.withOverloadThreshold(overloadThreshold));
    }

    /**
     * As above, driven by the whole run configuration as JSON — the CA dialog's
     * threshold plus every solver knob of `config/ca_run.json` (loss inclusion,
     * screening cutoffs, solution method, islanding/replay handling, rating
     * provider, worker count). A blank payload means the defaults, and an
     * unusable value is rejected with the reason instead of being silently
     * ignored. Named distinctly from the 7-argument calls so the bridge's
     * reflection cannot pick the wrong overload.
     */
    public synchronized String runContingencyWithConfig(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteMonitorPath,
            String absoluteResultsDir, String stem, String caConfigJson) {
        CaRunConfig config;
        try {
            config = CaRunConfig.fromJson(caConfigJson, "the run configuration");
        } catch (RuntimeException e) {
            return error(e);
        }
        return runContingencyWith(format, absoluteCasePath, absoluteContPath, absoluteMonitorPath,
                absoluteResultsDir, stem, config);
    }

    /**
     * Generator redispatch (OptAdj) for thermal limits. {@code optAdjType} selects the mode
     * ({@code genAdjBaseCase} or {@code genAdjCA_N-1}); {@code optAdjConfigJson} is the
     * {@code config/opt_adj_run.json} payload (thresholds, contingency input, sparse flag, worker
     * count) — the mode is <em>not</em> a config-file key. A blank config means the defaults, and
     * an unusable value is rejected with the reason instead of being silently ignored.
     * <p>
     * {@code reload} re-parses the case first, because the run overwrites the held model's
     * generator P ({@code AclfNetSsaHelper} + the optimizer redispatch the cached network).
     * Writes {@code stem_DF_optadj_gen.csv} + {@code stem_DF_optadj_branch.csv}, or the
     * same {@code _DF_optadj_} pair for every mode, under {@code absoluteResultsDir}; the reply's
     * {@code genFile} / {@code branchFile} name the two files actually written.
     * <p>
     * This is the <em>base</em> run: it redispatches the cached base case even when a working copy
     * exists, and leaves that copy untouched (the counterpart of {@link #runAclfOnBase}). Use
     * {@link #runOptAdjOnCopy} to redispatch the copy instead.
     */
    public synchronized String runOptAdjWithConfig(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteResultsDir, String stem, boolean reload,
            String optAdjType, String optAdjConfigJson) {
        return runOptAdjOn(false, format, absoluteCasePath, absoluteContPath, absoluteResultsDir,
                stem, reload, optAdjType, optAdjConfigJson, false, null);
    }

    /**
     * Base run whose redispatch is then <em>applied</em> to the cached base case and solved in AC —
     * the option that closes the gap the runner's own contract leaves open (the LP's per-generator
     * {@code adjP} otherwise lives only in the two CSVs). Writes the OptAdj pair, moves every
     * reported generator to {@code genP + adjP}, runs {@code AclfRunner.runOnNet} on the same net
     * into the same results directory, and adds {@code aclfRan} / {@code aclfConverged} /
     * {@code networkInfo} to the reply. {@code absoluteAclfConfigPath} is the case's
     * {@code config/aclf_run.json}; null means the runner's defaults.
     */
    public synchronized String runOptAdjAndSolve(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteResultsDir, String stem, boolean reload,
            String optAdjType, String optAdjConfigJson, String absoluteAclfConfigPath) {
        return runOptAdjOn(false, format, absoluteCasePath, absoluteContPath, absoluteResultsDir,
                stem, reload, optAdjType, optAdjConfigJson, true, absoluteAclfConfigPath);
    }

    /**
     * OptAdj on the working copy created by {@link #copyCase()}, so a what-if redispatch leaves
     * the stored base case and its {@code result/} files alone. The copy is redispatched exactly
     * as the base would be (its generator P is mutated), and the caller chooses the results
     * directory and stem — the chat tool passes {@code .../result/copied} and a {@code <stem>_copy}
     * stem, so the pair lands beside the copy's ACLF tables as
     * {@code <stem>_copy_DF_optadj_gen.csv} / {@code <stem>_copy_DF_optadj_branch.csv}.
     * <p>
     * There is no {@code reload} here: re-parsing replaces the base and clears the copy, so the
     * caller must reload, copy again, then re-run (the Host refuses the combination outright).
     */
    public synchronized String runOptAdjOnCopy(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteResultsDir, String stem,
            String optAdjType, String optAdjConfigJson) {
        return runOptAdjOn(true, format, absoluteCasePath, absoluteContPath, absoluteResultsDir,
                stem, false, optAdjType, optAdjConfigJson, false, null);
    }

    /**
     * Copy run that also applies the redispatch to the copy and solves <em>that</em> net in AC,
     * writing the ACLF tables beside the OptAdj pair under {@code absoluteResultsDir}
     * ({@code .../result/copied} with the {@code <stem>_copy} stem for the chat tool). See
     * {@link #runOptAdjAndSolve} for the reply fields.
     */
    public synchronized String runOptAdjOnCopyAndSolve(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteResultsDir, String stem,
            String optAdjType, String optAdjConfigJson, String absoluteAclfConfigPath) {
        return runOptAdjOn(true, format, absoluteCasePath, absoluteContPath, absoluteResultsDir,
                stem, false, optAdjType, optAdjConfigJson, true, absoluteAclfConfigPath);
    }

    /**
     * The shared body of the four OptAdj entry points: resolve the net the caller asked for (base or
     * working copy), redispatch it, optionally apply that redispatch and solve it in AC, and reply.
     * {@code applyAndSolve} is the flag; {@code absoluteAclfConfigPath} is only the ACLF solver
     * config ({@code config/aclf_run.json}), and a null there means the loader's defaults — the flag
     * stays the sole decision, so a case without that file can still ask for the apply.
     */
    private String runOptAdjOn(boolean onCopy, String format, String absoluteCasePath,
            String absoluteContPath, String absoluteResultsDir, String stem, boolean reload,
            String optAdjType, String optAdjConfigJson, boolean applyAndSolve,
            String absoluteAclfConfigPath) {
        String type;
        OptAdjRunConfig config;
        try {
            type = OptAdjRunConfig.parseType(optAdjType, "optAdjType");
            config = OptAdjRunConfig.fromJson(optAdjConfigJson, "the run configuration");
        } catch (RuntimeException e) {
            return error(e);
        }
        AclfNetwork net;
        if (onCopy) {
            net = copyForCase(absoluteCasePath);
            if (net == null) {
                return copyUnavailable(absoluteCasePath);
            }
        } else {
            try {
                net = targetBaseNet(format, absoluteCasePath, reload);
            } catch (Exception e) {
                return error(e);
            }
        }
        try {
            Path resultsDir = Paths.get(absoluteResultsDir);
            Files.createDirectories(resultsDir);
            // The monitor pair travels in the config (0.9.11), and its file is wspace-relative like
            // `contingencyFile` — resolve it against the wspace root that holds this case.
            Path monitorPath = optionalPath(resolveWspacePath(config.monitoredBranchInput(),
                    absoluteCasePath));
            OptAdjRunner.OptAdjSummary summary = OptAdjRunner.runOnNet(net, resultsDir, stem,
                    optionalPath(absoluteContPath), monitorPath, type, config, applyAndSolve);
            JsonObject o = optAdjJson(format, absoluteCasePath, summary);
            if (applyAndSolve) {
                AclfRunner.runOnNet(net, absoluteAclfConfigPath, resultsDir, stem);
                o.addProperty("aclfRan", true);
                o.addProperty("aclfConverged", net.isLfConverged());
                o.addProperty("networkInfo", IpssNetworkInfo.format(net));
            }
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /** The OptAdj reply both entry points share: the summary fields plus the two CSV names. */
    private JsonObject optAdjJson(String format, String absoluteCasePath,
            OptAdjRunner.OptAdjSummary summary) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", true);
        o.addProperty("format", format);
        o.addProperty("input", absoluteCasePath);
        o.addProperty("optAdjType", summary.optAdjType());
        o.addProperty("scanLoadingThreshold", summary.scanThreshold());
        o.addProperty("optAdjLoadingThreshold", summary.optAdjThreshold());
        o.addProperty("contingencies", summary.contingencies());
        o.addProperty("scanned", summary.scanned());
        o.addProperty("overLimitBefore", summary.overLimitBefore());
        o.addProperty("overLimitAfter", summary.overLimitAfter());
        o.addProperty("controlGens", summary.controlGens());
        o.addProperty("gensAdjusted", summary.gensAdjusted());
        o.addProperty("gensWithoutPLimit", summary.gensWithoutPLimit());
        o.addProperty("genFile", summary.genCsv());
        o.addProperty("branchFile", summary.branchCsv());
        o.addProperty("optAdjSummary", summary.toString());
        return o;
    }

    /** The shared body: cached-or-loaded net in, contingency CSV out, JSON reply. */
    private String runContingencyWith(String format, String absoluteCasePath,
            String absoluteContPath, String absoluteMonitorPath,
            String absoluteResultsDir, String stem, CaRunConfig config) {
        try {
            AclfNetwork net = cachedOrLoad(format, absoluteCasePath);
            // A run that screens the working copy keeps its CSV out of the base result set: same
            // `result/copied` + `_copy` rule the ACLF and OptAdj copy runs follow (0.9.26).
            boolean onCopy = repo.getAclfNetCopy() != null;
            Path resultsDir = onCopy
                    ? Paths.get(absoluteResultsDir).resolve("copied")
                    : Paths.get(absoluteResultsDir);
            String outputStem = onCopy ? stem + "_copy" : stem;
            Files.createDirectories(resultsDir);
            ContingencyRunner.ContAnalysisSummary summary = ContingencyRunner.runOnNet(net, resultsDir, outputStem,
                    optionalPath(absoluteContPath), optionalPath(absoluteMonitorPath), config);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("format", format);
            o.addProperty("input", absoluteCasePath);
            o.addProperty("subDir", onCopy ? "copied" : "");
            o.addProperty("contingencyFile", outputStem + "_DF_contingency.csv");
            o.addProperty("net", activeNetLabel());
            o.addProperty("caSummary", summary.toString());
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /** Null or blank string → null Path (defaults in ContingencyRunner). */
    /**
     * A {@code data/…}-style path from a case config, resolved against the {@code wspace} root that
     * holds the case ({@code <root>/wspace/<case>}). An absolute path, or one that cannot be traced
     * back to a {@code wspace} directory, is returned unchanged.
     */
    private static String resolveWspacePath(String relative, String absoluteCasePath) {
        if (relative == null || relative.isBlank()) {
            return null;
        }
        Path candidate = Paths.get(relative);
        if (candidate.isAbsolute()) {
            return candidate.normalize().toString();
        }
        Path dir = Paths.get(absoluteCasePath).toAbsolutePath().normalize().getParent();
        for (Path p = dir; p != null; p = p.getParent()) {
            if (p.getFileName() != null && "wspace".equals(p.getFileName().toString())) {
                return p.resolve(relative).normalize().toString();
            }
        }
        return relative;
    }

    private static Path optionalPath(String absolutePath) {
        if (absolutePath == null || absolutePath.isBlank()) {
            return null;
        }
        return Paths.get(absolutePath);
    }

    /**
     * In-memory summary from the active cached net (working copy when present).
     * {@code scope} ∈ net|bus|gen|load|branch; {@code sortRule} is a human-readable
     * ordering such as "Lowest Bus Voltage".
     */
    public synchronized String summarize(String scope, String sortRule, int numRec) {
        try {
            AclfNetwork net = activeNet();
            if (net == null) {
                JsonObject e = new JsonObject();
                e.addProperty("ok", false);
                e.addProperty("error", "no loaded network (run loadCase or runAclf first)");
                return GSON.toJson(e);
            }
            AclfResultContainer container = buildAdapter(scope, sortRule, numRec).accept(net);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("scope", scope);
            o.addProperty("text", container.toString());
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Read-only lookup of one live-network object by entity type and InterPSS ID.
     * Branch IDs accept either endpoint order and return the canonical directional ID.
     */
    public synchronized String getNetworkEntity(String format, String absoluteCasePath,
            String entityType, String id) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(NetworkQuery.entity(net, queryContext(), entityType, id));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    /**
     * Search live-network IDs of one entity type by a case-insensitive substring
     * of the ID or its display detail. Read-only; the reply is capped at {@code limit}.
     */
    public synchronized String getNetworkEntityIds(String format, String absoluteCasePath,
            String entityType, String query, int limit) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(NetworkQuery.entityIds(net, queryContext(), entityType, query, limit));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    /**
     * Read-only neighborhood of the object named by entity type and InterPSS ID:
     * a bus, branch, generator, load, substation, or node. {@code hops} is limited
     * to {@link NetworkQuery#MAX_HOPS}. An optional outage branch is removed from
     * the topology walk without mutating the network.
     */
    public synchronized String getNeighborhood(String format, String absoluteCasePath, String entityType,
            String id, int hops, String outageBranchId) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(NetworkQuery.neighborhood(net, queryContext(), entityType, id, hops,
                    outageBranchId));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    /**
     * Contingency rows at or above {@code minLoadingPct}, with rating basis
     * and a stale-result check against the live network.
     */
    public synchronized String getContingencyContext(String format, String absoluteCasePath,
            String absoluteResultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct) {
        return contingencyContext(format, absoluteCasePath, absoluteResultsDir, stem, monitoredBranchId,
                outageBranchId, minLoadingPct, null);
    }

    /** As {@link #getContingencyContext}, with each row's generators above {@code cgsfThreshold}. */
    public synchronized String getContingencyContextWithCgsf(String format, String absoluteCasePath,
            String absoluteResultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct, double cgsfThreshold) {
        return contingencyContext(format, absoluteCasePath, absoluteResultsDir, stem, monitoredBranchId,
                outageBranchId, minLoadingPct, cgsfThreshold);
    }

    private String contingencyContext(String format, String absoluteCasePath,
            String absoluteResultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct, Double cgsfThreshold) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            boolean onCopy = repo.getAclfNetCopy() != null;
            Path baseDir = Paths.get(absoluteResultsDir);
            Path copyDir = baseDir.resolve("copied");
            String copyStem = stem + "_copy";
            // Prefer the copy's own CA table; fall back to the base case's table when the copy
            // has none (the table's fingerprint still decides mayBeStale against the live net).
            Path resultsDir;
            String outputStem;
            if (onCopy && Files.isRegularFile(copyDir.resolve(copyStem + "_DF_contingency.csv"))) {
                resultsDir = copyDir;
                outputStem = copyStem;
            } else {
                resultsDir = baseDir;
                outputStem = stem;
            }
            if (cgsfThreshold != null) {
                return GSON.toJson(StudyQuery.contingencyContextWithCgsf(net, queryContext(), resultsDir,
                        outputStem, monitoredBranchId, outageBranchId, minLoadingPct, cgsfThreshold));
            }
            return GSON.toJson(NetworkQuery.contingencyContext(net, queryContext(), resultsDir,
                    outputStem, monitoredBranchId, outageBranchId, minLoadingPct));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getVoltageContext(String format, String absoluteCasePath, String busId,
            String band, Double vMinPu, Double vMaxPu) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(StudyQuery.voltageContext(net, queryContext(), busId, band, vMinPu, vMaxPu));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getSensitivity(String format, String absoluteCasePath, String type,
            String injectId, String monitorId, String withdrawId) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(StudyQuery.sensitivity(net, queryContext(), type, injectId, monitorId, withdrawId));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getRedispatchContext(String format, String absoluteCasePath,
            String absoluteResultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct, double cgsfThreshold) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            boolean onCopy = repo.getAclfNetCopy() != null;
            Path baseDir = Paths.get(absoluteResultsDir);
            Path copyDir = baseDir.resolve("copied");
            String copyStem = stem + "_copy";
            // Prefer the copy's own CA table; fall back to the base case's table when the copy
            // has none (the table's fingerprint still decides mayBeStale against the live net).
            Path resultsDir;
            String outputStem;
            if (onCopy && Files.isRegularFile(copyDir.resolve(copyStem + "_DF_contingency.csv"))) {
                resultsDir = copyDir;
                outputStem = copyStem;
            } else {
                resultsDir = baseDir;
                outputStem = stem;
            }
            return GSON.toJson(StudyQuery.redispatchContext(net, queryContext(), resultsDir,
                    outputStem, monitoredBranchId, outageBranchId, minLoadingPct, cgsfThreshold));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getSubstation(String format, String absoluteCasePath, String id) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(StudyQuery.substation(net, queryContext(), id));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getSensitivityWithBand(String format, String absoluteCasePath, String type,
            String injectId, String monitorId, String withdrawId, Double targetMinPu, Double targetMaxPu) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(StudyQuery.sensitivity(net, queryContext(), type, injectId, monitorId,
                    withdrawId, targetMinPu, targetMaxPu));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    /** Combined generator shift factor of {@code monitorId} with {@code outageBranchId} outaged. */
    public synchronized String getCgsfSensitivity(String format, String absoluteCasePath, String injectId,
            String monitorId, String withdrawId, String outageBranchId) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(StudyQuery.sensitivity(net, queryContext(), "CGSF", injectId, monitorId,
                    withdrawId, null, null, outageBranchId));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    /** {@code runConfigsJson} is the Host's resolved ACLF, CA, and OptAdj settings, or empty. */
    public synchronized String getStudyContext(String format, String absoluteCasePath,
            String absoluteProjectRoot, String absoluteResultsDir, String stem, String runConfigsJson) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            JsonObject configs = runConfigsJson == null || runConfigsJson.isBlank()
                    ? null : GSON.fromJson(runConfigsJson, JsonObject.class);
            return GSON.toJson(ProcessQuery.studyContext(net, repo.getAclfNetBase(), queryContext(),
                    Paths.get(absoluteProjectRoot), Paths.get(absoluteResultsDir), stem, configs));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getAclfContext(String format, String absoluteCasePath,
            String absoluteProjectRoot, String busId) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            return GSON.toJson(ProcessQuery.aclfContext(net, queryContext(), Paths.get(absoluteProjectRoot), busId));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    public synchronized String getOptAdjResult(String format, String absoluteCasePath,
            String absoluteResultsDir, String stem, String loadingType) {
        try {
            AclfNetwork net = queryNet(format, absoluteCasePath);
            Path baseDir = Paths.get(absoluteResultsDir);
            Path copyDir = baseDir.resolve("copied");
            String copyStem = stem + "_copy";
            // Prefer the copy's OptAdj table pair when it exists on disk (the copy may not be
            // loaded after a restart), and fall back to the base pair when the copy has none.
            boolean copyResults = Files.isRegularFile(copyDir.resolve(copyStem + "_DF_optadj_gen.csv"))
                    && Files.isRegularFile(copyDir.resolve(copyStem + "_DF_optadj_branch.csv"));
            Path resultsDir = copyResults ? copyDir : baseDir;
            String outputStem = copyResults ? copyStem : stem;
            Path casePath = absoluteCasePath == null || absoluteCasePath.isBlank()
                    ? null : Paths.get(absoluteCasePath).toAbsolutePath().normalize();
            Path runConfig = casePath == null ? null
                    : casePath.getParent().resolve("config/opt_adj_run.json");
            return GSON.toJson(ProcessQuery.optAdjResult(net, queryContext(), resultsDir, outputStem,
                    loadingType, runConfig));
        } catch (Exception e) {
            return queryError(e);
        }
    }

    private AclfNetwork queryNet(String format, String absoluteCasePath) throws Exception {
        if (absoluteCasePath == null || absoluteCasePath.isBlank()) {
            AclfNetwork net = activeNet();
            if (net == null) {
                throw QueryException.noCase();
            }
            return net;
        }
        try {
            return cachedOrLoad(format, absoluteCasePath);
        } catch (QueryException e) {
            throw e;
        } catch (Exception e) {
            throw QueryException.loadFailed(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    private String queryError(Exception e) {
        return GSON.toJson(QueryContract.error(e));
    }

    private NetworkQuery.QueryContext queryContext() {
        return new NetworkQuery.QueryContext(loadedInput, repo.getAclfNetCopy() != null);
    }

    /** {@link IpssNetworkInfo#format(AclfNetwork)} on the active cached net. */
    public synchronized String getNetworkInfo() {
        AclfNetwork net = activeNet();
        if (net == null) {
            return "";
        }
        return IpssNetworkInfo.format(net);
    }

    /** Drop the cached base case (and any working copy) so they can be garbage collected. */
    public synchronized void clear() {
        repo.setAclfNetBase(null);
        loadedInput = null;
    }

    /**
     * Generate a Markdown report from CSV outputs under {@code resultDirRelative}.
     * {@code reportType} is {@code nerc} or {@code aclf}.
     * {@code absoluteProjectRoot} is the ipss-agent repository root (contains {@code wspace/} and {@code config/}).
     */
    public synchronized String runReport(
            String reportType,
            String displayName,
            String absoluteProjectRoot,
            String resultDirRelative,
            String csvPrefix) {
        try {
            ProjectPaths paths = new ProjectPaths(Paths.get(absoluteProjectRoot));
            ReportRunner runner = new ReportRunner(paths);
            ReportType type = ReportType.parse(reportType);
            ReportRunner.ReportOutput output = runner.run(type, displayName, resultDirRelative, csvPrefix);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("markdown", output.markdown());
            o.addProperty("resultDir", output.resultDirRelative());
            o.addProperty("reportFile", output.reportFile().getFileName().toString());
            o.addProperty("displayName", displayName);
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Evaluate a Groovy {@code .gvy} script against the cached base case, loading it
     * first when {@code absoluteCasePath} is not the case the JVM already holds (or
     * when {@code reload} forces a fresh parse). Mutations are in place and are not
     * rolled back, so a failing script leaves what it already changed.
     *
     * <p>The script must live in the case folder's {@code scripts/} directory; the Host
     * enforces the same rule, and this check keeps a direct bridge caller honest.
     */
    public synchronized String runGvy(String format, String absoluteCasePath,
            String absoluteScriptPath, boolean reload) {
        try {
            Path script = requireScriptInCaseScriptsDir(absoluteCasePath, absoluteScriptPath);
            AclfNetwork net = targetNet(format, absoluteCasePath, reload);
            return gvyJson(absoluteCasePath, GvyScriptRunner.runOnNet(net, script));
        } catch (GvyScriptRunner.ScriptError e) {
            return gvyError(e);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Evaluate <em>inline</em> Groovy source against the cached base case — the adapter's
     * other entry point, so a caller need not write a {@code .gvy} file. The loading,
     * digest and error contract are identical to
     * {@link #runGvy(String, String, String, boolean)}; mutations are in place and are
     * never rolled back.
     */
    public synchronized String runGvySource(String format, String absoluteCasePath,
            String source, boolean reload) {
        if (source == null || source.isBlank()) {
            return gvyFail("the script source is empty");
        }
        try {
            AclfNetwork net = targetNet(format, absoluteCasePath, reload);
            return gvyJson(absoluteCasePath, GvyScriptRunner.runSourceOnNet(net, source, inlineLabel(source)));
        } catch (GvyScriptRunner.ScriptError e) {
            return gvyError(e);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Run ACLF on the base case explicitly, even when a working copy exists. The
     * working copy is left untouched, so a later onCopy run still has its model.
     */
    public synchronized String runAclfOnBase(String format, String absoluteCasePath,
            String absoluteConfigPath, String absoluteResultsDir, String stem) {
        AclfNetwork base = repo.getAclfNetBase();
        if (base == null) {
            return errorJson("no base case; run interpss_case_load first");
        }
        if (loadedInput == null || !loadedInput.equals(absoluteCasePath)) {
            return errorJson("the base case belongs to " + loadedInput + ", not " + absoluteCasePath);
        }
        try {
            Path resultsDir = Paths.get(absoluteResultsDir);
            Files.createDirectories(resultsDir);
            AclfRunner.runOnNet(base, absoluteConfigPath, resultsDir, stem);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("net", "base");
            o.addProperty("converged", base.isLfConverged());
            o.addProperty("networkInfo", IpssNetworkInfo.format(base));
            return GSON.toJson(o);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Apply a Groovy script file to the working copy created by {@link #copyCase()}.
     * A reload would replace the base and clear that copy, so it is refused here; the
     * caller must reload, copy again, then re-run.
     */
    public synchronized String runGvyOnCopy(String format, String absoluteCasePath,
            String absoluteScriptPath, boolean reload) {
        if (reload) {
            return errorJson("reload replaces the base and clears the working copy; reload, call interpss_case_copy, then run the script");
        }
        AclfNetwork copy = copyForCase(absoluteCasePath);
        if (copy == null) return copyUnavailable(absoluteCasePath);
        try {
            Path script = requireScriptInCaseScriptsDir(absoluteCasePath, absoluteScriptPath);
            return gvyJson(absoluteCasePath, GvyScriptRunner.runOnNet(copy, script));
        } catch (GvyScriptRunner.ScriptError e) {
            return gvyError(e);
        } catch (Exception e) {
            return error(e);
        }
    }

    /**
     * Inline-source form of {@link #runGvyOnCopy(String, String, String, boolean)}.
     */
    public synchronized String runGvySourceOnCopy(String format, String absoluteCasePath,
            String source, boolean reload) {
        if (reload) {
            return errorJson("reload replaces the base and clears the working copy; reload, call interpss_case_copy, then run the script");
        }
        if (source == null || source.isBlank()) {
            return gvyFail("the script source is empty");
        }
        AclfNetwork copy = copyForCase(absoluteCasePath);
        if (copy == null) return copyUnavailable(absoluteCasePath);
        try {
            return gvyJson(absoluteCasePath, GvyScriptRunner.runSourceOnNet(copy, source, inlineLabel(source)));
        } catch (GvyScriptRunner.ScriptError e) {
            return gvyError(e);
        } catch (Exception e) {
            return error(e);
        }
    }

    /** The working copy when it belongs to {@code absoluteCasePath}; null otherwise. */
    private AclfNetwork copyForCase(String absoluteCasePath) {
        if (loadedInput == null || !loadedInput.equals(absoluteCasePath)) return null;
        return repo.getAclfNetCopy();
    }

    private String copyUnavailable(String absoluteCasePath) {
        if (repo.getAclfNetCopy() == null) {
            return errorJson("no working copy; run interpss_case_copy first");
        }
        return errorJson("the working copy belongs to " + loadedInput + ", not " + absoluteCasePath);
    }

    /**
     * The network a mutating call runs against — a Groovy evaluation or an OptAdj redispatch:
     * the active held case (working copy when present), or a fresh parse when the caller asks
     * for one or the path changed (which clears any prior copy).
     */
    private AclfNetwork targetNet(String format, String absoluteCasePath, boolean reload) throws Exception {
        if (reload || repo.getAclfNetBase() == null || loadedInput == null
                || !loadedInput.equals(absoluteCasePath)) {
            AclfNetwork net = NetworkLoader.loadNetwork(format, absoluteCasePath);
            repo.setAclfNetBase(net);
            loadedInput = absoluteCasePath;
            return net;
        }
        return activeNet();
    }

    /**
     * The cached <em>base</em> case, never the working copy — the OptAdj counterpart of
     * {@link #activeNet()}. OptAdj is an explicit base/copy tool ({@code runOptAdjWithConfig} vs
     * {@link #runOptAdjOnCopy}), so its default run must not silently redispatch the copy the way
     * a summary read may prefer it.
     */
    private AclfNetwork targetBaseNet(String format, String absoluteCasePath, boolean reload) throws Exception {
        if (reload || repo.getAclfNetBase() == null || loadedInput == null
                || !loadedInput.equals(absoluteCasePath)) {
            AclfNetwork net = NetworkLoader.loadNetwork(format, absoluteCasePath);
            repo.setAclfNetBase(net);
            loadedInput = absoluteCasePath;
            return net;
        }
        return repo.getAclfNetBase();
    }

    /**
     * Cached net for ACLF / CA when the path already matches: prefer the working copy.
     * Otherwise load into the base slot (clearing any copy).
     */
    private AclfNetwork cachedOrLoad(String format, String absoluteCasePath) throws Exception {
        if (repo.getAclfNetBase() == null || loadedInput == null || !loadedInput.equals(absoluteCasePath)) {
            AclfNetwork net = NetworkLoader.loadNetwork(format, absoluteCasePath);
            repo.setAclfNetBase(net);
            loadedInput = absoluteCasePath;
            return net;
        }
        return activeNet();
    }

    /** Working copy when present, otherwise the base case. */
    private AclfNetwork activeNet() {
        AclfNetwork copy = repo.getAclfNetCopy();
        return copy != null ? copy : repo.getAclfNetBase();
    }

    /**
     * Which net the cached-case tools acted on: the working copy when one exists (that is what
     * {@link #activeNet()} returns), otherwise the base case (0.9.16). The reply carries it because a
     * copy that has been redispatched or solved is a different operating point, and a caller
     * comparing a CA run with an OptAdj "before" column must know which one it is looking at.
     */
    private String activeNetLabel() {
        return repo.getAclfNetCopy() != null ? "copy" : "base";
    }

    /** Package-visible for tests: whether a working copy is active. */
    boolean hasWorkingCopy() {
        return repo.getAclfNetCopy() != null;
    }

    /** The script result as JSON, with only scalars — never a live model object. */
    private static String gvyJson(String absoluteCasePath, GvyScriptRunner.Result result) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", true);
        o.addProperty("case", absoluteCasePath);
        o.addProperty("script", result.script);
        if (result.returnValue != null) {
            o.addProperty("returnValue", result.returnValue);
        }
        if (result.returnType != null) {
            o.addProperty("returnType", result.returnType);
        }
        o.addProperty("elapsedMs", result.elapsedMs);
        o.addProperty("buses", result.busCount);
        o.addProperty("branches", result.branchCount);
        o.addProperty("loadMw", result.loadMw);
        o.addProperty("generationMw", result.generationMw);
        o.addProperty("loadMwBefore", result.loadMwBefore);
        o.addProperty("generationMwBefore", result.generationMwBefore);
        o.addProperty("lfConverged", result.lfConverged);
        return GSON.toJson(o);
    }

    private static String gvyFail(String message) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", false);
        o.addProperty("error", message);
        return GSON.toJson(o);
    }

    private static String gvyError(GvyScriptRunner.ScriptError e) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", false);
        o.addProperty("error", e.getMessage());
        if (e.line() > 0) {
            o.addProperty("line", e.line());
        }
        return GSON.toJson(o);
    }

    /** {@code inline Groovy (3 lines)} — the digest label for source with no file name. */
    static String inlineLabel(String source) {
        if (source == null || source.isBlank()) {
            return "inline Groovy";
        }
        int lines = 1;
        for (int i = 0; i < source.length(); i++) {
            if (source.charAt(i) == '\n') {
                lines++;
            }
        }
        return "inline Groovy (" + lines + (lines == 1 ? " line)" : " lines)");
    }

    /**
     * The script must be a regular {@code .gvy} file under {@code <case folder>/scripts/}.
     * Both paths are resolved to real paths first, so {@code ..} cannot escape the folder
     * and a symlink cannot point outside it.
     */
    private static Path requireScriptInCaseScriptsDir(String absoluteCasePath, String absoluteScriptPath)
            throws IOException {
        if (absoluteScriptPath == null || absoluteScriptPath.isBlank()) {
            throw new IOException("no script path was given");
        }
        if (!absoluteScriptPath.toLowerCase().endsWith(".gvy")) {
            throw new IOException("not a Groovy script (expected a .gvy file): " + absoluteScriptPath);
        }
        Path script = Paths.get(absoluteScriptPath).toAbsolutePath().normalize();
        Path casePath = Paths.get(absoluteCasePath == null ? "" : absoluteCasePath).toAbsolutePath().normalize();
        Path caseDir = casePath.getParent();
        if (caseDir == null) {
            throw new IOException("cannot resolve the case folder of " + absoluteCasePath);
        }
        Path scriptsDir = caseDir.resolve("scripts");
        Path realScript;
        Path realScripts;
        try {
            realScript = script.toRealPath();
            realScripts = scriptsDir.toRealPath();
        } catch (IOException e) {
            throw new IOException("script not found: " + absoluteScriptPath);
        }
        if (!realScript.startsWith(realScripts)) {
            throw new IOException("the script must live in " + scriptsDir + ": " + absoluteScriptPath);
        }
        if (!Files.isRegularFile(realScript)) {
            throw new IOException("not a regular file: " + absoluteScriptPath);
        }
        return realScript;
    }

    private AclfResultAdapter buildAdapter(String scope, String sortRule, int numRec) {
        AclfResultAdapter a = new AclfResultAdapter();
        int n = numRec > 0 ? numRec : AclfResultAdapter.MaxNumOfResults;
        String s = scope == null ? "" : scope.toLowerCase();
        switch (s) {
            case "bus":
                if (sortRule != null && sortRule.contains("High")) {
                    a.busComparator(AclfResultAdapter.busVoltHigherComparator);
                } else {
                    a.busComparator(AclfResultAdapter.busVoltLowerComparator);
                }
                return a.numOfBusResults(n);
            case "branch":
                return a.branchComparator(AclfResultAdapter.branchFlowLargerComparator).numOfBranchResults(n);
            case "gen":
                return a.genComparator(AclfResultAdapter.genLargerComparator).numOfGenResults(n);
            case "load":
                return a.loadComparator(AclfResultAdapter.loadLargerComparator).numOfLoadResults(n);
            case "net":
            default:
                return a.numOfBusResults(n).numOfBranchResults(n).numOfGenResults(n).numOfLoadResults(n);
        }
    }

    private String error(Exception e) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", false);
        o.addProperty("error", e.getMessage() == null ? e.toString() : e.getMessage());
        return GSON.toJson(o);
    }
}
