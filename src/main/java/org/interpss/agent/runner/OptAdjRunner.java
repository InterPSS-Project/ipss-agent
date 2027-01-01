package org.interpss.agent.runner;

import static com.interpss.core.DclfAlgoObjectFactory.createContingencyAnalysisAlgorithm;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.apache.commons.math3.complex.Complex;
import org.dflib.DataFrame;
import org.dflib.csv.Csv;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import org.interpss.agent.cli.CliArgs;
import org.interpss.agent.input.NetworkLoader;
import org.interpss.agent.runner.config.OptAdjRunConfig;
import org.interpss.agent.util.ProjectPaths;
import org.interpss.plugin.contingency.definition.BranchContingencyRecord;
import org.interpss.plugin.contingency.util.ContingencyFileUtil;
import org.interpss.plugin.contingency.util.DclfContingencyHelper;
import com.interpss.monitor.definition.MonitoredBranchRecord;

import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfNetwork;
import com.interpss.core.algo.dclf.ContingencyAnalysisAlgorithm;
import com.interpss.core.algo.dclf.DclfMethod;
import com.interpss.core.algo.dclf.solver.IDclfSolver;
import com.interpss.core.contingency.dclf.DclfBranchOutage;
import com.interpss.core.funcImpl.dclf.AclfNetSsaHelper;

import com.interpss.core.net.Branch;
import com.interpss.optadj.algo.lf.AclfNetContigencyOptimizer;
import com.interpss.optadj.algo.lf.AclfNetLoadFlowOptimizer;
import com.interpss.optadj.result.OptAdjResultContainer;
import com.interpss.optadj.result.OptAdjResultContainer.GenAdjustResult;
import com.interpss.optadj.result.SsaBranchOverLimitInfo;
import com.interpss.optadj.result.SsaResultContainer;

/**
 * Generator redispatch for thermal limits (OptAdj): an SSA scan collects the branches (or
 * post-contingency pairs) above a scan threshold, a linear program redispatches the control
 * generators so the monitored loadings stay under a percent-of-rating threshold, and the same
 * monitored set is re-scanned after the adjustment.
 * <p>
 * The method, its prerequisites and the two regression anchors are documented in
 * {@code docs/gen_opt_adjustment.md}; this runner is the CLI/bridge entry point of the two
 * {@code org.interpss.sample.optadj} samples. Two differences from the samples are deliberate:
 * the worker count is configurable ({@code OptAdjRunConfig.threads}, {@code 0} = one per available
 * processor, which {@code AclfNetSsaHelper} applies itself), and a case whose generators carry no
 * P gen limit is refused before the optimizer runs — the library's constraint builder dereferences
 * {@code getPGenLimit()} without a null check, so the alternative is an opaque
 * {@code NullPointerException} halfway through the LP.
 * <p>
 * The mode ({@link OptAdjRunConfig#GEN_ADJ_BASE_CASE} / {@link OptAdjRunConfig#GEN_ADJ_CA_N1} /
 * {@link OptAdjRunConfig#GEN_ADJ_BOTH}) is a call argument, not a {@code config/opt_adj_run.json}
 * key. The {@code GEN_ADJ_BOTH} branch is
 * {@code IEEE39_OptBoth_SsaResult_Sparse_Sample} in this repository: one basecase scan and one N-1
 * scan at the same threshold, merged with {@code new SsaResultContainer(base, n1)} and optimized as
 * a single constraint set by {@code AclfNetContigencyOptimizer}, then re-checked per family. The CLI infers N-1 when a contingency
 * path is present and otherwise runs the basecase; the bridge / chat tool pass the mode explicitly.
 * <p>
 * The adjustment is applied to the {@code AclfNetwork} the caller passes in (the DCLF model's gen
 * P is overwritten), so a second run continues from the redispatched state.
 */
public final class OptAdjRunner {

    private OptAdjRunner() {
    }

    public static OptAdjSummary run(ProjectPaths paths, CliArgs cli, String caseFilePath,
            Path resultsDir, String stem) throws Exception {
        AclfNetwork net = NetworkLoader.loadNetwork(cli.format(), caseFilePath);
        ValidatedOptAdjInputs inputs = resolveInputs(paths, cli);
        return runOnNet(net, resultsDir, stem, inputs.contPath(), inputs.optAdjType(), inputs.config());
    }

    /**
     * In-process core: run the OptAdj flow on an already-loaded {@code net} and write
     * {@code stem_DF_optadj_gen.csv} (one row per adjusted generator) and
     * {@code stem_DF_optadj_branch.csv} (one row per scanned entry, before and after).
     * <p>
     * Every mode writes the same pair — {@code stem_DF_optadj_gen.csv} /
     * {@code stem_DF_optadj_branch.csv} — so the names identify the case's OptAdj result, not the
     * mode that produced it; the last run of a case overwrites the previous one (the mode is in the
     * file's rows: the {@code loadingType} column spells out {@code Basecase} / {@code N-1}, and an
     * empty {@code outageBranchId} is the same statement the other way round).
     * <p>
     * Shared by the CLI ({@code IpssCmd}) and the in-process bridge ({@code IpssAgentBridge}).
     * <p>
     * A non-null {@code contPath} is only meaningful for
     * {@link OptAdjRunConfig#GEN_ADJ_CA_N1} and {@link OptAdjRunConfig#GEN_ADJ_BOTH}; the basecase
     * mode has no contingencies and rejects one rather than ignoring it.
     */
    public static OptAdjSummary runOnNet(AclfNetwork net, Path resultsDir, String stem,
            Path contPath, String optAdjType, OptAdjRunConfig config) throws Exception {
        return runOnNet(net, resultsDir, stem, contPath, null, optAdjType, config, false);
    }

    /**
     * As above with an explicit monitored-branch file: when the config's {@code monitorMode} is
     * {@code custom}, only the branches that file lists are scanned, constrained and written to the
     * result pair (0.9.11). A null {@code monitorPath} means "every branch in the case", which is
     * what a run without the pair has always done.
     */
    public static OptAdjSummary runOnNet(AclfNetwork net, Path resultsDir, String stem,
            Path contPath, Path monitorPath, String optAdjType, OptAdjRunConfig config)
            throws Exception {
        return runOnNet(net, resultsDir, stem, contPath, monitorPath, optAdjType, config, false);
    }

    /**
     * As above, with {@code applyToNet} controlling whether the optimizer's own {@code adjP} rows are
     * written back onto {@code net}'s generator P. The default run reports the redispatch and leaves
     * the model's schedule alone; {@code applyToNet} moves each reported generator to
     * {@code genP + adjP} (absolute, in pu on the network's MVA base) so a following AC load flow —
     * or any other tool reading the held model — sees the redispatched operating point. The reactive
     * part of every generator is left untouched.
     */
    public static OptAdjSummary runOnNet(AclfNetwork net, Path resultsDir, String stem,
            Path contPath, String optAdjType, OptAdjRunConfig config, boolean applyToNet) throws Exception {
        return runOnNet(net, resultsDir, stem, contPath, null, optAdjType, config, applyToNet);
    }

    /** The full form: contingency input, monitored-branch input, mode, config, apply flag. */
    public static OptAdjSummary runOnNet(AclfNetwork net, Path resultsDir, String stem,
            Path contPath, Path monitorPath, String optAdjType, OptAdjRunConfig config,
            boolean applyToNet) throws Exception {
        OptAdjRunConfig cfg = config == null ? OptAdjRunConfig.DEFAULT : config;
        String type = OptAdjRunConfig.parseType(optAdjType, "optAdjType");
        boolean caN1 = OptAdjRunConfig.isCaN1(type);
        boolean both = OptAdjRunConfig.isBoth(type);
        if (contPath != null && !(caN1 || both)) {
            throw new IllegalStateException("a basecase OptAdj run has no contingencies: use optAdjType '"
                    + OptAdjRunConfig.GEN_ADJ_CA_N1 + "' or '" + OptAdjRunConfig.GEN_ADJ_BOTH
                    + "', or drop the contingency file");
        }

        List<AclfGen> gensWithLimits = gensWithPLimit(net);
        List<String> missing = gensWithoutPLimit(net);
        if (!missing.isEmpty()) {
            throw new IllegalStateException(missing.size() + " generator(s) have no P gen limit: "
                    + String.join(", ", missing.subList(0, Math.min(5, missing.size())))
                    + (missing.size() > 5 ? ", …" : "")
                    + " — apply the case's generator limit script (the ieee39"
                    + " scripts/ieee39_limit_setup.gvy pattern) before running OptAdj");
        }

        // The SSA scan measures loading against every branch's rating MVA 1
        // (`Math.abs(flow / getRatingMvaA()) * 100`), so an unrated branch would read as
        // infinite loading and the LP would try to relieve it. Refuse rather than
        // compute a meaningless redispatch.
        List<String> unrated = branchesWithoutRatingMva1(net);
        if (!unrated.isEmpty()) {
            throw new IllegalStateException(unrated.size() + " branch(es) have no rating MVA 1 (LimMvaA): "
                    + String.join(", ", unrated.subList(0, Math.min(5, unrated.size())))
                    + (unrated.size() > 5 ? ", …" : "")
                    + " — the OptAdj scan measures loading against rating MVA 1, so rate the branches"
                    + " first (the ieee39 scripts/ieee39_limit_setup.gvy pattern)");
        }

        ContingencyAnalysisAlgorithm algo = createContingencyAnalysisAlgorithm(net,
                IDclfSolver.CacheType.SenNotCached, true);
        algo.calculateDclf(DclfMethod.INC_LOSS);

        List<DclfBranchOutage> contList = null;
        if (caN1 || both) {
            contList = contingencyList(algo, contPath);
        }

        // Which branches the scan and the LP watch (the CA table's monitor pair). `custom` narrows
        // the constraint set to the named branches; `all` keeps the whole case.
        Set<String> monitoredIds = null;
        if (cfg.monitorIsCustom()) {
            if (monitorPath == null) {
                throw new IllegalStateException("monitorMode is 'custom' but no monitoredBranchFile"
                        + " is set — name the monitored-branch JSON, or set monitorMode 'all'");
            }
            monitoredIds = monitoredBranchIds(monitorPath);
            if (monitoredIds.isEmpty()) {
                throw new IllegalStateException("the monitored-branch file lists no branch: "
                        + monitorPath);
            }
        }

        AclfNetSsaHelper ssaHelper = new AclfNetSsaHelper(algo, cfg.threadsOrDefault());
        double scanThreshold = cfg.scanLoadingThresholdOrDefault(type);
        double optAdjThreshold = cfg.optAdjLoadingThresholdOrDefault();
        SsaResultContainer scanned;
        if (both) {
            // The sample's shape: one basecase scan plus one N-1 scan at the same threshold, then a
            // combined container so the optimizer sees both constraint families at once.
            SsaResultContainer baseScan = limitToMonitored(ssaHelper.baseCaseScan(scanThreshold),
                    monitoredIds);
            SsaResultContainer n1Scan = monitoredIds == null
                    ? ssaHelper.contingencyScan(contList, scanThreshold)
                    : ssaHelper.contingencyScan(contList, monitoredIds, scanThreshold);
            scanned = new SsaResultContainer(baseScan, n1Scan);
        } else if (caN1) {
            scanned = monitoredIds == null
                    ? ssaHelper.contingencyScan(contList, scanThreshold)
                    : ssaHelper.contingencyScan(contList, monitoredIds, scanThreshold);
        } else {
            scanned = limitToMonitored(ssaHelper.baseCaseScan(scanThreshold), monitoredIds);
        }
        List<SsaBranchOverLimitInfo> before = overLimitInfo(scanned, caN1, both);
        requireFiniteLoadings(before);

        // Nothing above the scan threshold means there is no constraint to relieve: skip the LP
        // (an empty section-constraint set has nothing to optimize) and still write both CSVs.
        Map<String, GenAdjustResult> adjustments = Map.of();
        Map<String, SsaBranchOverLimitInfo> after = new LinkedHashMap<>();
        if (!before.isEmpty()) {
            OptAdjResultContainer optAdjResult = new OptAdjResultContainer(scanned);
            boolean sparseSenMatrix = cfg.sparseSenMatrixOrDefault();
            // The combined base + N-1 set needs the contingency optimizer's constraint builder
            // (the sample uses it for the merged container too).
            Map<String, GenAdjustResult> optimized = (caN1 || both)
                    ? new AclfNetContigencyOptimizer(sparseSenMatrix).optimize(algo, optAdjResult, optAdjThreshold)
                    : new AclfNetLoadFlowOptimizer(sparseSenMatrix).optimize(algo, optAdjResult, optAdjThreshold);
            adjustments = optimized != null
                    ? optimized
                    : (optAdjResult.getOptAdjResults() == null ? Map.of() : optAdjResult.getOptAdjResults());

            // Apply the redispatch to the network first, so the post-opt check describes the
            // dispatch this run reports. It is rolled back below when the caller did not ask
            // for the model to change.
            Map<AclfGen, Complex> previousGenP = applyAdjustments(net, adjustments);
            try {
                // Re-evaluate the SAME monitored set after the redispatch. This must start from
                // a FRESH contingency algorithm built on the adjusted network: the pre-run
                // algorithm and its SSA helper keep the outage term (the contingency shift of
                // the old dispatch), so re-scanning them after calculateDclf() moved only the
                // base-flow part of the result. A fresh algorithm recomputes base flow AND
                // outage redistribution, the same way ContingencyRunner does.
                ContingencyAnalysisAlgorithm postAlgo = createContingencyAnalysisAlgorithm(net,
                        IDclfSolver.CacheType.SenNotCached, true);
                postAlgo.calculateDclf(DclfMethod.INC_LOSS);
                AclfNetSsaHelper postHelper = new AclfNetSsaHelper(postAlgo, cfg.threadsOrDefault());
                SsaResultContainer rescanned;
                if (both) {
                    // Each family is re-checked against its own entry set: the basecase loading
                    // for the base entries, a fresh contingency scan for the outage pairs.
                    List<DclfBranchOutage> postContList = contingencyList(postAlgo, contPath);
                    SsaResultContainer baseAfter = postHelper.calBaseCaseLoading(scanned.getBaseOverLimitInfo());
                    SsaResultContainer n1After = postHelper.contingencyScan(postContList,
                            scanned.getCaOverLimitInfo());
                    rescanned = new SsaResultContainer(baseAfter, n1After);
                } else if (caN1) {
                    rescanned = postHelper.contingencyScan(contingencyList(postAlgo, contPath), before);
                } else {
                    rescanned = postHelper.calBaseCaseLoading(before);
                }
                for (SsaBranchOverLimitInfo entry : overLimitInfo(rescanned, caN1, both)) {
                    after.put(entryKey(entry), entry);
                }
            } finally {
                if (!applyToNet) {
                    restoreAdjustments(previousGenP);
                }
            }
        }

        Files.createDirectories(resultsDir);
        // One pair for every mode, by design (0.9.4): the basecase, the N-1 scan and the combined
        // run all write `_DF_optadj_gen.csv` / `_DF_optadj_branch.csv`, so the file names say
        // "this case's OptAdj result" and nothing else. The trade-off is that the last run of a
        // case wins — re-run the mode you want to read before opening the tables.
        String suffix = "_DF_optadj";
        String genCsv = stem + suffix + "_gen.csv";
        String branchCsv = stem + suffix + "_branch.csv";
        String configJson = stem + "_optadj.json";
        Csv.saver().save(genFrame(adjustments), resultsDir.resolve(genCsv).toString());
        Csv.saver().save(branchFrame(before, after, caN1 || both), resultsDir.resolve(branchCsv).toString());
        writeRunConfig(resultsDir.resolve(configJson), type, cfg, scanThreshold, optAdjThreshold);

        int gensAdjusted = 0;
        for (GenAdjustResult result : adjustments.values()) {
            if (result != null && Math.abs(result.adjP()) > 1e-6) {
                gensAdjusted++;
            }
        }
        OptAdjSummary summary = new OptAdjSummary(type, scanThreshold, optAdjThreshold,
                contList == null ? 0 : contList.size(),
                before.size(),
                countAtOrAbove(before, optAdjThreshold),
                countAtOrAbove(new ArrayList<>(after.values()), optAdjThreshold),
                gensWithLimits.size(),
                gensAdjusted,
                0,
                genCsv,
                branchCsv,
                configJson);
        System.out.println(summary);
        return summary;
    }

    /** Persist the effective run settings beside the result pair as {@code <stem>_optadj.json}. */
    private static void writeRunConfig(Path target, String optAdjType, OptAdjRunConfig cfg,
            double scanThreshold, double optAdjThreshold) throws IOException {
        JsonObject out = new JsonObject();
        out.addProperty("schemaVersion", 1);
        out.addProperty("optAdjType", optAdjType);
        out.addProperty("scanLoadingThreshold", scanThreshold);
        out.addProperty("optAdjLoadingThreshold", optAdjThreshold);
        out.addProperty("contingencyMode",
                cfg.contingencyIsCustom() ? OptAdjRunConfig.CUSTOM : OptAdjRunConfig.ALL);
        out.addProperty("contingencyFile", cfg.contingencyInput());
        out.addProperty("monitorMode", cfg.monitorIsCustom() ? OptAdjRunConfig.CUSTOM : OptAdjRunConfig.ALL);
        out.addProperty("monitoredBranchFile", cfg.monitoredBranchInput());
        out.addProperty("sparseSenMatrix", cfg.sparseSenMatrixOrDefault());
        out.addProperty("threads", cfg.threadsOrDefault());
        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        Files.writeString(target, gson.toJson(out) + System.lineSeparator(), StandardCharsets.UTF_8);
    }

    /**
     * Effective run inputs for a CLI run: the case's {@code config/opt_adj_run.json} (thresholds /
     * contingency / sparse / threads) unless the CLI names a contingency file, which pins the
     * {@code custom} mode to that file. The OptAdj mode is inferred: a contingency path means
     * {@link OptAdjRunConfig#GEN_ADJ_CA_N1}, otherwise {@link OptAdjRunConfig#GEN_ADJ_BASE_CASE}.
     */
    public static ValidatedOptAdjInputs resolveInputs(ProjectPaths paths, CliArgs cli) {
        Path explicitCont = null;
        if (cli.contFile() != null) {
            explicitCont = paths.resolveWspace(cli.contFile());
            if (!Files.isRegularFile(explicitCont)) {
                throw new IllegalStateException("Contingency file not found: " + explicitCont);
            }
        }

        Path configFile = paths.caseOptAdjRunConfig(cli.input());
        OptAdjRunConfig config = OptAdjRunConfig.DEFAULT;
        if (Files.isRegularFile(configFile)) {
            try {
                config = OptAdjRunConfig.load(configFile);
            } catch (IOException e) {
                throw new IllegalStateException("Cannot read " + configFile + ": " + e.getMessage(), e);
            }
            System.out.println("Using opt_adj_run.json: " + configFile);
        }

        Path contPath;
        if (explicitCont != null) {
            config = new OptAdjRunConfig(config.scanLoadingThreshold(),
                    config.optAdjLoadingThreshold(), OptAdjRunConfig.CUSTOM, cli.contFile(),
                    config.monitorMode(), config.monitoredBranchFile(),
                    config.sparseSenMatrix(), config.threads());
            contPath = explicitCont;
        } else {
            contPath = ContingencyRunner.resolveConfigEntry(paths, configFile, config.contingencyInput(),
                    config.contingencyIsCustom(), "contingencyFile", "custom contingencies");
        }
        String optAdjType = contPath != null
                ? OptAdjRunConfig.GEN_ADJ_CA_N1
                : OptAdjRunConfig.GEN_ADJ_BASE_CASE;
        return new ValidatedOptAdjInputs(contPath, optAdjType, config);
    }

    /** The contingency list a {@code custom} N-1 run scans, from the same JSON CA reads. */
    private static List<DclfBranchOutage> dclfContList(ContingencyAnalysisAlgorithm algo, Path contPath)
            throws Exception {
        List<BranchContingencyRecord> records =
                ContingencyFileUtil.importContingenciesFromJson(contPath.toFile());
        return new DclfContingencyHelper(algo).createDclfContList(records);
    }

    /**
     * The outage list for this run: the named contingency JSON when there is one, otherwise
     * every branch not connected to the reference bus. The helper that creates it is bound to
     * {@code algo}, so build it once per algorithm — including the fresh one the post-opt
     * re-check uses after the redispatch.
     */
    private static List<DclfBranchOutage> contingencyList(ContingencyAnalysisAlgorithm algo, Path contPath)
            throws Exception {
        return contPath != null
                ? dclfContList(algo, contPath)
                : ContingencyRunner.n1BranchOutageList(algo);
    }

    /**
     * The container's own list for the mode: the basecase entries, the outage/monitored pairs, or —
     * for {@code genAdjBoth} — both families concatenated, basecase first.
     */
    private static List<SsaBranchOverLimitInfo> overLimitInfo(SsaResultContainer container, boolean caN1,
            boolean both) {
        if (container == null) {
            return new ArrayList<>();
        }
        if (both) {
            List<SsaBranchOverLimitInfo> merged = new ArrayList<>();
            if (container.getBaseOverLimitInfo() != null) {
                merged.addAll(container.getBaseOverLimitInfo());
            }
            if (container.getCaOverLimitInfo() != null) {
                merged.addAll(container.getCaOverLimitInfo());
            }
            return merged;
        }
        List<SsaBranchOverLimitInfo> list = caN1 ? container.getCaOverLimitInfo() : container.getBaseOverLimitInfo();
        return list == null ? new ArrayList<>() : list;
    }

    /** The ids in a monitored-branch JSON, read the way the CA runner reads that file. */
    private static Set<String> monitoredBranchIds(Path monitorPath) throws Exception {
        List<MonitoredBranchRecord> records;
        try {
            records = ContingencyFileUtil.importMonitoredBranchRecordsFromJson(monitorPath.toFile());
        } catch (RuntimeException e) {
            // The reader needs from_bus / to_bus / circuit / base_kv per row; say which file is
            // unusable instead of letting its NPE escape.
            throw new IllegalStateException("the monitored-branch file is unusable (" + monitorPath
                    + "): " + e.getMessage(), e);
        }
        Set<String> ids = new HashSet<>();
        for (MonitoredBranchRecord record : records) {
            if (record.getBranchId() != null && !record.getBranchId().isBlank()) {
                ids.add(record.getBranchId().trim());
            }
        }
        return ids;
    }

    /**
     * The basecase scan's container narrowed to the monitored branches. The library's basecase scan
     * has no monitored-set overload (the N-1 scan does), so the filter runs on its result: only an
     * entry whose monitored branch is in the set can become a constraint or a row.
     */
    private static SsaResultContainer limitToMonitored(SsaResultContainer scan, Set<String> monitoredIds) {
        if (monitoredIds == null) {
            return scan;
        }
        List<SsaBranchOverLimitInfo> kept = new ArrayList<>();
        for (SsaBranchOverLimitInfo entry : scan.getBaseOverLimitInfo()) {
            if (monitoredIds.contains(entry.getOverLimitBranchId())) {
                kept.add(entry);
            }
        }
        SsaResultContainer out = new SsaResultContainer();
        out.getBaseOverLimitInfo().addAll(kept);
        out.getCaOverLimitInfo();
        return out;
    }

    /** One scanned entry as a key: monitored branch plus (N-1) the outage it belongs to. */
    private static String entryKey(SsaBranchOverLimitInfo entry) {
        String outage = entry.getOutageBranchId();
        return entry.getOverLimitBranchId() + "|" + (outage == null ? "" : outage);
    }

    private static int countAtOrAbove(List<SsaBranchOverLimitInfo> entries, double threshold) {
        int count = 0;
        for (SsaBranchOverLimitInfo entry : entries) {
            if (entry != null && entry.getLoadingPercent() >= threshold) {
                count++;
            }
        }
        return count;
    }

    /** Active generators that carry a P gen limit — the LP's control candidates. */
    private static List<AclfGen> gensWithPLimit(AclfNetwork net) {
        List<AclfGen> gens = new ArrayList<>();
        net.createAclfGenUIDLookupTable(true).values().stream()
                .filter(AclfGen::isActive)
                .filter(gen -> gen.getPGenLimit() != null)
                .forEach(gens::add);
        return gens;
    }

    /** Names of the active generators the LP would dereference without a limit. */
    public static List<String> gensWithoutPLimit(AclfNetwork net) {
        List<String> names = new ArrayList<>();
        net.createAclfGenUIDLookupTable(true).values().stream()
                .filter(AclfGen::isActive)
                .filter(gen -> gen.getPGenLimit() == null)
                .forEach(gen -> names.add(gen.getName() == null ? gen.getId() : gen.getName()));
        return names;
    }

    /** Ids of the branches the scan could not measure: no rating MVA 1 to divide by. */
    public static List<String> branchesWithoutRatingMva1(AclfNetwork net) {
        List<String> ids = new ArrayList<>();
        for (Branch branch : net.getBranchList()) {
            if (branch instanceof AclfBranch aclfBranch && aclfBranch.getRatingMvaA() <= 0.0) {
                ids.add(aclfBranch.getId());
            }
        }
        return ids;
    }

    /**
     * A loading that is not finite means the scan divided by a rating the case does not carry.
     * The pre-check above already refuses such a case; this is the backstop that keeps an
     * {@code Infinity} out of the result CSVs.
     */
    private static void requireFiniteLoadings(List<SsaBranchOverLimitInfo> entries) {
        for (SsaBranchOverLimitInfo entry : entries) {
            if (entry != null && !Double.isFinite(entry.getLoadingPercent())) {
                throw new IllegalStateException("branch " + entry.getOverLimitBranchId()
                        + " has no usable rating: its loading could not be computed");
            }
        }
    }

    /**
     * Write the optimizer's per-generator result back onto the network: each reported generator moves
     * to {@code genP + adjP}, in pu on the network's MVA base, with its reactive part unchanged.
     * Absolute values (not deltas) keep the step idempotent and immune to a model whose schedule
     * already carries a previous adjustment.
     * <p>
     * A reported generator that is not in the network is a real inconsistency (the model changed
     * under the run), so it is named instead of being skipped silently.
     */
    private static Map<AclfGen, Complex> applyAdjustments(AclfNetwork net,
            Map<String, GenAdjustResult> adjustments) {
        Map<AclfGen, Complex> previous = new LinkedHashMap<>();
        if (adjustments.isEmpty()) {
            return previous;
        }
        Map<String, AclfGen> byName = new LinkedHashMap<>();
        net.createAclfGenUIDLookupTable(true).values().forEach(gen -> {
            String key = gen.getName() != null ? gen.getName() : gen.getId();
            if (key != null) {
                byName.putIfAbsent(key, gen);
            }
        });
        double baseMva = net.getBaseMva();
        List<String> missing = new ArrayList<>();
        Map<AclfGen, GenAdjustResult> targets = new LinkedHashMap<>();
        for (Map.Entry<String, GenAdjustResult> entry : adjustments.entrySet()) {
            GenAdjustResult result = entry.getValue();
            if (result == null) {
                continue;
            }
            if (Math.abs(result.adjP()) <= 1e-9) {
                continue;
            }
            AclfGen gen = byName.get(entry.getKey());
            if (gen == null) {
                missing.add(entry.getKey());
                continue;
            }
            targets.put(gen, result);
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException(missing.size() + " adjusted generator(s) are not in the network: "
                    + String.join(", ", missing.subList(0, Math.min(5, missing.size()))));
        }
        for (Map.Entry<AclfGen, GenAdjustResult> entry : targets.entrySet()) {
            AclfGen gen = entry.getKey();
            GenAdjustResult result = entry.getValue();
            Complex scheduled = gen.getGen();
            previous.put(gen, scheduled);
            double q = scheduled == null ? 0.0 : scheduled.getImaginary();
            gen.setGen(new Complex((result.genP() + result.adjP()) / baseMva, q));
        }
        return previous;
    }

    /** Undo {@link #applyAdjustments} when the caller wanted the model left untouched. */
    private static void restoreAdjustments(Map<AclfGen, Complex> previous) {
        previous.forEach(AclfGen::setGen);
    }

    /** One row per generator the optimizer reported on, largest adjustment first. */
    private static DataFrame genFrame(Map<String, GenAdjustResult> adjustments) {
        List<Object[]> rows = new ArrayList<>();
        adjustments.entrySet().stream()
                .sorted((a, b) -> Double.compare(adjustmentMagnitude(b.getValue()),
                        adjustmentMagnitude(a.getValue())))
                .forEach(entry -> {
                    GenAdjustResult result = entry.getValue();
                    if (result == null) {
                        return;
                    }
                    rows.add(new Object[] {entry.getKey(), result.genP(), result.adjP(),
                            result.genLimit() == null ? null : result.genLimit().getMax(),
                            result.genLimit() == null ? null : result.genLimit().getMin()});
                });
        return DataFrame.byArrayRow(GEN_COLUMNS).ofIterable(rows);
    }

    private static double adjustmentMagnitude(GenAdjustResult result) {
        return result == null ? 0.0 : Math.abs(result.adjP());
    }

    /**
     * One row per scanned entry: the pre-opt loading and the post-opt loading of the same entry.
     *
     * <p>Every mode writes this one file (0.9.4), so the row has to say which family it belongs to:
     * an entry with no outage is the basecase loading, one that names an outage is an N-1 pair. The
     * {@code loadingType} column spells that out ("Basecase" / "N-1") instead of leaving the reader
     * to infer it from an empty cell (0.9.10).</p>
     */
    private static DataFrame branchFrame(List<SsaBranchOverLimitInfo> before,
            Map<String, SsaBranchOverLimitInfo> after, boolean caN1) {
        List<Object[]> rows = new ArrayList<>();
        for (SsaBranchOverLimitInfo entry : before) {
            SsaBranchOverLimitInfo post = after.get(entryKey(entry));
            String outageBranchId = caN1 ? entry.getOutageBranchId() : null;
            boolean basecase = outageBranchId == null || outageBranchId.isBlank();
            rows.add(new Object[] {entry.getOverLimitBranchId(), outageBranchId,
                    basecase ? LOADING_TYPE_BASECASE : LOADING_TYPE_N1,
                    entry.getLimitMW(), entry.getBaseFlowMW(), entry.getLoadingPercent(),
                    post == null ? null : post.getShftedFlowMW(),
                    post == null ? null : post.getLoadingPercent()});
        }
        return DataFrame.byArrayRow(BRANCH_COLUMNS).ofIterable(rows);
    }

    /** The gen CSV header, in this order (the columns the docs and the card name). */
    private static final String[] GEN_COLUMNS =
            {"genName", "genP", "adjP", "limitMax", "limitMin"};

    /** The branch-loading CSV header, in this order ({@code loadingType} directly after the outage). */
    private static final String[] BRANCH_COLUMNS =
            {"branchId", "outageBranchId", "loadingType", "limitMW", "baseFlowMW",
                "loadingBeforePct", "shiftedFlowMWAfter", "loadingAfterPct"};

    /** The two values the {@code loadingType} column carries. */
    private static final String LOADING_TYPE_BASECASE = "Basecase";
    private static final String LOADING_TYPE_N1 = "N-1";

    /** The resolved contingency input, the inferred/requested mode, and the run config. */
    public record ValidatedOptAdjInputs(Path contPath, String optAdjType, OptAdjRunConfig config) {
    }

    /** What the run did, printed by the CLI and mirrored into the bridge's JSON reply. */
    public record OptAdjSummary(String optAdjType, double scanThreshold, double optAdjThreshold,
            int contingencies, int scanned, int overLimitBefore, int overLimitAfter,
            int controlGens, int gensAdjusted, int gensWithoutPLimit, String genCsv, String branchCsv,
            String configJson) {

        @Override
        public String toString() {
            return "OptAdjSummary:\n"
                    + "Type=" + optAdjType + "\n"
                    + "Scan Threshold=" + scanThreshold + "\n"
                    + "OptAdj Threshold=" + optAdjThreshold + "\n"
                    + "Contingencies=" + contingencies + "\n"
                    + "Scanned Branches=" + scanned + "\n"
                    + "Over Limit Before=" + overLimitBefore + "\n"
                    + "Over Limit After=" + overLimitAfter + "\n"
                    + "Control Generators=" + controlGens + "\n"
                    + "Generators Adjusted=" + gensAdjusted + "\n"
                    + "Gen Adjustments=" + genCsv + "\n"
                    + "Branch Loadings=" + branchCsv + "\n"
                    + "Run Config=" + configJson;
        }
    }
}
