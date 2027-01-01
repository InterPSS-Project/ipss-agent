package org.interpss.agent.query;

import static org.interpss.agent.query.NetworkQuery.finite;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

import org.apache.commons.math3.complex.Complex;
import org.interpss.agent.query.NetworkQuery.QueryContext;
import org.interpss.agent.report.CsvDataLoader;
import org.interpss.agent.report.ReportConfig;
import org.interpss.agent.report.ReportType;
import org.interpss.agent.runner.OptAdjRunner;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.runner.config.OptAdjRunConfig;
import org.interpss.numeric.datatype.LimitType;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfBus;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfLoad;
import com.interpss.core.aclf.AclfNetwork;
import com.interpss.core.algo.AclfMethodType;
import com.interpss.core.algo.config.BusLowVoltAdjConfig;
import com.interpss.core.datatype.Mismatch;
import com.interpss.core.net.Branch;

/**
 * Read-only queries about the business processes around a case: study
 * readiness, AC load flow evidence, and OptAdj results.
 */
public final class ProcessQuery {

    static final double DISPATCH_TOLERANCE_MW = 0.05;
    private static final double LOAD_TOLERANCE_PU = 1e-6;
    private static final double ADJUSTED_MW = 1e-6;

    private ProcessQuery() {
    }

    /**
     * Active network, working copy, effective run settings, present outputs,
     * criteria, and readiness for CA and OptAdj. {@code runConfigs} carries the
     * settings the caller resolved; when null the config files are read here.
     */
    public static JsonObject studyContext(AclfNetwork net, AclfNetwork baseNet, QueryContext ctx,
            Path projectRoot, Path resultsDir, String stem, JsonObject runConfigs) throws IOException {
        requireResults(resultsDir, stem);
        Path caseDir = resultsDir.getParent();
        JsonObject configs = runConfigs != null ? runConfigs : readRunConfigs(projectRoot, caseDir);

        JsonObject out = NetworkQuery.base(ctx);
        out.addProperty("ok", true);
        out.addProperty("source", "live-network");
        out.addProperty("name", net.getName());
        out.addProperty("solved", net.isLfConverged());
        out.addProperty("activeBusCount", net.getNoActiveBus());
        out.addProperty("activeBranchCount", net.getNoActiveBranch());
        out.addProperty("baseMva", net.getBaseMva());
        out.addProperty("workingCopyExists", ctx.onCopy());
        Path copyDir = resultsDir.resolve("copied");
        String copyStem = stem + "_copy";
        if (ctx.onCopy()) {
            JsonObject copy = new JsonObject();
            copy.addProperty("name", net.getName());
            copy.addProperty("resultDir", copyDir.toString());
            copy.addProperty("stem", copyStem);
            copy.addProperty("solved", net.isLfConverged());
            out.add("workingCopy", copy);
            if (baseNet != null) {
                out.addProperty("baseSolved", baseNet.isLfConverged());
            }
        }
        out.add("runConfigs", configs);

        JsonArray resultSets = new JsonArray();
        resultSets.add(resultSet("base", resultsDir, stem));
        JsonObject copySet = resultSet("copy", copyDir, copyStem);
        if (ctx.onCopy() || copySet.getAsJsonArray("files").size() > 0) {
            resultSets.add(copySet);
        }
        out.add("resultSets", resultSets);
        out.add("reports", reports(resultsDir, copyDir));
        out.add("diagrams", diagrams(caseDir.resolve("diagram"), stem));

        JsonObject ca = settings(configs, "ca");
        JsonObject optadj = settings(configs, "optadj");
        String caRating = "RATING_A".equals(string(ca, "ratingProvider")) ? "RATING_A" : "RATING_B";
        JsonObject readiness = new JsonObject();
        readiness.add("ca", caReadiness(net, caRating, configError(configs, "ca")));
        readiness.add("optadj", optAdjReadiness(net, configError(configs, "optadj")));
        out.add("readiness", readiness);
        out.add("criteria", criteria(projectRoot, configs, ca, optadj));
        return out;
    }

    /**
     * Evidence about the present AC state. An unconverged network is reported
     * too, because non-convergence diagnosis needs its mismatch and state.
     */
    public static JsonObject aclfContext(AclfNetwork net, QueryContext ctx, Path projectRoot, String busId) {
        AclfBus focus = busId == null || busId.isBlank() ? null : StudyQuery.requireBus(net, busId);
        ReportConfig report = reportConfig(projectRoot);
        double margin = report.dbl("generator", "q_at_limit_margin", 0.015);
        double fpTol = report.dbl("generator", "q_fp_tol", 0.001);
        double base = net.getBaseMva();

        JsonObject out = NetworkQuery.base(ctx);
        out.addProperty("ok", true);
        out.addProperty("source", "live-network");
        boolean converged = net.isLfConverged();
        out.addProperty("converged", converged);
        if (!converged) {
            out.addProperty("stateNote", "The network is not converged. These values describe the present "
                    + "unsolved or diverged state.");
        }
        out.add("mismatch", mismatch(net));

        double qGen = 0.0;
        double qLoad = 0.0;
        double pLoad = 0.0;
        double qShunt = 0.0;
        AclfBus minAng = null;
        AclfBus maxAng = null;
        AclfBus minV = null;
        AclfBus maxV = null;
        List<JsonObject> atLimit = new ArrayList<>();
        List<JsonObject> shortLoads = new ArrayList<>();
        int checkedGens = 0;
        for (AclfBus bus : net.getBusList()) {
            if (!bus.isActive()) {
                continue;
            }
            double v = bus.getVoltageMag();
            Complex load = busLoad(bus);
            pLoad += load.getReal();
            qLoad += load.getImaginary();
            qGen += busGenQ(bus, load.getImaginary());
            double b = bus.getShuntY() == null ? 0.0 : bus.getShuntY().getImaginary();
            if (bus.isCapacitor() && !bus.isConstZLoad()) {
                b += bus.toCapacitorBus().getB(false);
            }
            qShunt += b * v * v;

            if (Double.isFinite(v)) {
                if (minV == null || v < minV.getVoltageMag()) minV = bus;
                if (maxV == null || v > maxV.getVoltageMag()) maxV = bus;
            }
            double ang = bus.getVoltageAng();
            if (Double.isFinite(ang)) {
                if (minAng == null || ang < minAng.getVoltageAng()) minAng = bus;
                if (maxAng == null || ang > maxAng.getVoltageAng()) maxAng = bus;
            }
            for (AclfGen gen : bus.getContributeGenList()) {
                LimitType limit = gen.getQGenLimit();
                if (!gen.isActive() || limit == null || (limit.getMax() == 0.0 && limit.getMin() == 0.0)) {
                    continue;
                }
                checkedGens++;
                JsonObject row = qLimitRow(bus, gen, limit, margin, fpTol);
                if (row != null) {
                    atLimit.add(row);
                }
            }
            for (AclfLoad item : bus.getContributeLoadList()) {
                if (!item.isActive()) {
                    continue;
                }
                Complex specified = item.getLoad(1.0);
                Complex served = item.getLoad(v);
                double shortP = specified.getReal() - served.getReal();
                double shortQ = specified.getImaginary() - served.getImaginary();
                if (shortP > LOAD_TOLERANCE_PU || shortQ > LOAD_TOLERANCE_PU) {
                    JsonObject row = new JsonObject();
                    row.addProperty("id", loadId(item));
                    row.addProperty("bus", bus.getId());
                    row.addProperty("loadCode", String.valueOf(item.getCode()));
                    finite(row, "voltageMagPu", v);
                    finite(row, "pSpecifiedPu", specified.getReal());
                    finite(row, "qSpecifiedPu", specified.getImaginary());
                    finite(row, "pServedPu", served.getReal());
                    finite(row, "qServedPu", served.getImaginary());
                    shortLoads.add(row);
                }
            }
        }
        double pLoss = 0.0;
        double qLoss = 0.0;
        for (AclfBranch branch : net.getBranchList()) {
            if (branch.isActive()) {
                Complex loss = branch.loss();
                pLoss += loss.getReal();
                qLoss += loss.getImaginary();
            }
        }
        JsonObject balance = new JsonObject();
        finite(balance, "qGenMvar", qGen * base);
        finite(balance, "qLoadMvar", qLoad * base);
        finite(balance, "qBranchLossMvar", qLoss * base);
        finite(balance, "qShuntMvar", qShunt * base);
        finite(balance, "residualMvar", (qGen - (qLoad + qLoss - qShunt)) * base);
        finite(balance, "pLoadMw", pLoad * base);
        finite(balance, "pLossMw", pLoss * base);
        balance.addProperty("identity", "qGen = qLoad + qBranchLoss - qShunt");
        out.add("reactiveBalance", balance);

        JsonObject qLimits = capped(atLimit);
        qLimits.addProperty("checkedGenerators", checkedGens);
        qLimits.addProperty("marginPu", margin);
        qLimits.addProperty("marginSource", "config/gen_report.json generator.q_at_limit_margin");
        out.add("generatorsAtQLimit", qLimits);

        JsonObject loads = capped(shortLoads);
        loads.addProperty("specifiedBasis", "load at 1.0 pu voltage");
        BusLowVoltAdjConfig lowVolt = net.getBusLoadLowVoltConfig();
        if (lowVolt != null) {
            JsonObject model = new JsonObject();
            model.addProperty("busLoadLowVoltAdj", lowVolt.isApplyVoltAdjust());
            model.addProperty("vConstPMin", lowVolt.getVConstPMin());
            model.addProperty("vConstIMin", lowVolt.getVConstIMin());
            loads.add("loadModel", model);
        }
        out.add("loadsServedShort", loads);

        if (minAng != null) {
            JsonObject spread = new JsonObject();
            spread.addProperty("minBusId", minAng.getId());
            finite(spread, "minDeg", Math.toDegrees(minAng.getVoltageAng()));
            spread.addProperty("maxBusId", maxAng.getId());
            finite(spread, "maxDeg", Math.toDegrees(maxAng.getVoltageAng()));
            finite(spread, "spreadDeg", Math.toDegrees(maxAng.getVoltageAng() - minAng.getVoltageAng()));
            out.add("angleSpread", spread);
        }
        if (minV != null) {
            JsonObject range = new JsonObject();
            range.addProperty("minBusId", minV.getId());
            finite(range, "minPu", minV.getVoltageMag());
            range.addProperty("maxBusId", maxV.getId());
            finite(range, "maxPu", maxV.getVoltageMag());
            out.add("voltageRange", range);
        }
        if (focus != null) {
            out.add("bus", busEvidence(focus));
        }
        out.addProperty("note", "Evidence only. The diagnosis verdict is left to the caller.");
        return out;
    }

    /** OptAdj generator and branch tables in MW, compared with the live dispatch. */
    public static JsonObject optAdjResult(AclfNetwork net, QueryContext ctx, Path resultsDir, String stem,
            String loadingType) throws IOException {
        return optAdjResult(net, ctx, resultsDir, stem, loadingType, null);
    }

    /** As above, reading run settings from the case's {@code config/opt_adj_run.json} when supplied. */
    public static JsonObject optAdjResult(AclfNetwork net, QueryContext ctx, Path resultsDir, String stem,
            String loadingType, Path optAdjConfigFile) throws IOException {
        requireResults(resultsDir, stem);
        String filter = loadingFilter(loadingType);
        String genFile = stem + "_DF_optadj_gen.csv";
        String branchFile = stem + "_DF_optadj_branch.csv";
        for (String file : List.of(genFile, branchFile)) {
            if (!Files.isRegularFile(resultsDir.resolve(file))) {
                throw new QueryException(QueryContract.MISSING_RESULTS, "missing OptAdj results: " + file);
            }
        }
        List<Map<String, String>> genRows = CsvDataLoader.loadRequired(resultsDir, genFile);
        List<Map<String, String>> branchRows = CsvDataLoader.loadRequired(resultsDir, branchFile);
        requireColumns(genRows, genFile, "genName", "genP", "adjP");
        requireColumns(branchRows, branchFile, "branchId", "outageBranchId", "loadingBeforePct");

        Map<String, AclfGen> live = new LinkedHashMap<>();
        net.createAclfGenUIDLookupTable(true).values().forEach(gen -> {
            String key = gen.getName() != null ? gen.getName() : gen.getId();
            if (key != null) {
                live.putIfAbsent(key, gen);
            }
        });
        double base = net.getBaseMva();
        List<JsonObject> gens = new ArrayList<>();
        int adjusted = 0;
        int applied = 0;
        int original = 0;
        int missing = 0;
        double totalUp = 0.0;
        double totalDown = 0.0;
        for (Map<String, String> row : genRows) {
            String name = row.get("genName");
            double genP = number(row, "genP");
            double adjP = number(row, "adjP");
            JsonObject item = new JsonObject();
            item.addProperty("genName", name);
            finite(item, "genPMw", genP);
            finite(item, "adjPMw", adjP);
            finite(item, "targetPMw", genP + adjP);
            finite(item, "pMaxMw", number(row, "limitMax"));
            finite(item, "pMinMw", number(row, "limitMin"));
            AclfGen gen = live.get(name);
            double liveP = gen == null ? Double.NaN : gen.getGen().getReal() * base;
            if (gen != null) {
                item.addProperty("bus", gen.getParentBus().getId());
                finite(item, "livePMw", liveP);
                item.addProperty("liveMatchesTarget", Math.abs(liveP - (genP + adjP)) <= DISPATCH_TOLERANCE_MW);
            }
            if (Math.abs(adjP) > ADJUSTED_MW) {
                adjusted++;
                if (adjP > 0) totalUp += adjP; else totalDown += adjP;
                if (gen == null) {
                    missing++;
                } else if (Math.abs(liveP - (genP + adjP)) <= DISPATCH_TOLERANCE_MW) {
                    applied++;
                } else if (Math.abs(liveP - genP) <= DISPATCH_TOLERANCE_MW) {
                    original++;
                }
            }
            gens.add(item);
        }

        List<JsonObject> baseRows = new ArrayList<>();
        List<JsonObject> n1Rows = new ArrayList<>();
        boolean legacy = false;
        for (Map<String, String> row : branchRows) {
            String outage = row.get("outageBranchId");
            boolean hasOutage = outage != null && !outage.isBlank();
            String type = row.get("loadingType");
            if (type == null || type.isBlank()) {
                legacy = true;
                type = hasOutage ? "N-1" : "Basecase";
            }
            JsonObject item = new JsonObject();
            item.addProperty("branchId", row.get("branchId"));
            if (hasOutage) {
                item.addProperty("outageBranchId", outage);
            }
            item.addProperty("loadingType", type);
            finite(item, "limitMw", number(row, "limitMW"));
            finite(item, "baseFlowMw", number(row, "baseFlowMW"));
            finite(item, "loadingBeforePct", number(row, "loadingBeforePct"));
            finite(item, "shiftedFlowMwAfter", number(row, "shiftedFlowMWAfter"));
            finite(item, "loadingAfterPct", number(row, "loadingAfterPct"));
            ("N-1".equalsIgnoreCase(type) ? n1Rows : baseRows).add(item);
        }

        JsonObject out = NetworkQuery.base(ctx);
        out.addProperty("ok", true);
        out.addProperty("source", "result-files");
        out.addProperty("resultDir", resultsDir.toString());
        out.addProperty("stem", stem);
        out.addProperty("genFile", genFile);
        out.addProperty("branchFile", branchFile);
        out.addProperty("powerUnit", "MW");
        out.addProperty("ratingProvider", "RATING_A");
        out.addProperty("analysis", "DCLF");
        JsonObject runConfig = readOptAdjRunConfig(optAdjConfigFile);
        if (runConfig == null) {
            out.addProperty("optAdjType", "unknown");
            out.addProperty("scanThresholdPct", "unknown");
            out.addProperty("enforceThresholdPct", "unknown");
            out.addProperty("runSettingsNote",
                    "The OptAdj CSVs do not record the mode or thresholds of the run.");
        } else {
            out.addProperty("optAdjType", runConfigString(runConfig, "optAdjType"));
            addRunConfigNumber(out, "scanThresholdPct", runConfig, "scanLoadingThreshold");
            addRunConfigNumber(out, "enforceThresholdPct", runConfig, "optAdjLoadingThreshold");
            out.addProperty("runSettingsNote", "Read from config/opt_adj_run.json.");
        }
        if (legacy) {
            out.addProperty("loadingTypeNote", "loadingType was inferred from outageBranchId for rows without it.");
        }

        JsonObject generators = capped(gens);
        generators.addProperty("adjustedCount", adjusted);
        finite(generators, "totalUpMw", totalUp);
        finite(generators, "totalDownMw", totalDown);
        out.add("generators", generators);

        JsonObject dispatch = new JsonObject();
        String state;
        if (adjusted == 0) {
            state = "no_adjustment";
        } else if (applied == adjusted) {
            state = "applied";
        } else if (original == adjusted) {
            state = "not_applied";
        } else {
            state = "differs";
        }
        dispatch.addProperty("state", state);
        dispatch.addProperty("matchesTarget", adjusted > 0 && applied == adjusted);
        dispatch.addProperty("adjustedCount", adjusted);
        dispatch.addProperty("atTargetCount", applied);
        dispatch.addProperty("atOriginalCount", original);
        dispatch.addProperty("missingCount", missing);
        dispatch.addProperty("toleranceMw", DISPATCH_TOLERANCE_MW);
        dispatch.addProperty("rule", "live generator P compared with genP + adjP");
        out.add("liveDispatch", dispatch);

        JsonObject branches = new JsonObject();
        if (filter == null || "Basecase".equals(filter)) {
            branches.add("basecase", branchFamily(baseRows));
        }
        if (filter == null || "N-1".equals(filter)) {
            branches.add("n1", branchFamily(n1Rows));
        }
        out.add("branches", branches);
        return out;
    }

    /** The case's {@code opt_adj_run.json}, or null when absent/unusable. */
    private static JsonObject readOptAdjRunConfig(Path file) {
        if (file == null || !Files.isRegularFile(file)) {
            return null;
        }
        try {
            JsonElement parsed = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            return parsed != null && parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        } catch (RuntimeException | IOException e) {
            return null;
        }
    }

    private static String runConfigString(JsonObject config, String key) {
        JsonElement value = config.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            return "unknown";
        }
        String text = value.getAsString();
        return text == null || text.isBlank() ? "unknown" : text;
    }

    private static void addRunConfigNumber(JsonObject out, String outKey, JsonObject config, String key) {
        JsonElement value = config.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            out.addProperty(outKey, "unknown");
            return;
        }
        double number = value.getAsDouble();
        if (!Double.isFinite(number)) {
            out.addProperty(outKey, "unknown");
            return;
        }
        out.addProperty(outKey, number);
    }

    static JsonObject loadQSizing(AclfNetwork net, String injectId, AclfBus inject, AclfBus monitor,
            double dvdq, double min, double max) {
        JsonObject out = new JsonObject();
        double v0 = monitor.getVoltageMag();
        double target = (min + max) / 2.0;
        out.addProperty("busId", monitor.getId());
        out.addProperty("adjustBusId", inject.getId());
        finite(out, "voltageMagPu", v0);
        out.addProperty("targetMinPu", min);
        out.addProperty("targetMaxPu", max);
        out.addProperty("targetPu", target);
        out.addProperty("insideBand", v0 >= min && v0 <= max);
        out.addProperty("method", "Bprime");
        out.addProperty("needsAcConfirmation", true);
        out.addProperty("note", "B″ first cut toward the band midpoint. Confirm with an AC load flow.");
        if (!Double.isFinite(dvdq) || Math.abs(dvdq) < 1e-9) {
            out.addProperty("available", false);
            out.addProperty("reason", "dV/dQ is too small to size a load-Q change");
            return out;
        }
        double change = -(target - v0) / dvdq;
        out.addProperty("available", true);
        finite(out, "dvdq", dvdq);
        finite(out, "loadQChangePu", change);
        finite(out, "loadQChangeMvar", change * net.getBaseMva());
        out.addProperty("signConvention", "Negative loadQChangePu reduces load Q.");

        List<AclfLoad> loads = inject.getContributeLoadList().stream().filter(AclfLoad::isActive).toList();
        String wanted = injectId.trim();
        AclfLoad load = loads.stream()
                .filter(l -> wanted.equals(l.getName()) || wanted.equals(l.getId()))
                .findFirst().orElse(loads.size() == 1 ? loads.get(0) : null);
        if (load != null) {
            double q0 = load.getLoadCP().getImaginary();
            out.addProperty("loadId", loadId(load));
            finite(out, "loadQPu", q0);
            finite(out, "estimatedLoadQPu", q0 + change);
            finite(out, "estimatedLoadQMvar", (q0 + change) * net.getBaseMva());
            finite(out, "loadQAtTargetMinPu", q0 - (min - v0) / dvdq);
            finite(out, "loadQAtTargetMaxPu", q0 - (max - v0) / dvdq);
        } else {
            out.addProperty("loadNote", loads.isEmpty()
                    ? "The inject bus has no active contribute load."
                    : "The inject bus has several loads. Pass a load ID as injectId to size one.");
        }
        return out;
    }

    private static JsonObject mismatch(AclfNetwork net) {
        JsonObject out = new JsonObject();
        try {
            Mismatch mis = net.maxMismatch(AclfMethodType.NR);
            if (mis == null || mis.maxMis == null) {
                out.addProperty("available", false);
                return out;
            }
            out.addProperty("available", true);
            finite(out, "maxMismatchPu", mis.maxAbs());
            finite(out, "pPu", mis.maxMis.getReal());
            finite(out, "qPu", mis.maxMis.getImaginary());
            if (mis.maxPBus != null) out.addProperty("maxPBusId", mis.maxPBus.getId());
            if (mis.maxQBus != null) out.addProperty("maxQBusId", mis.maxQBus.getId());
        } catch (RuntimeException e) {
            out.addProperty("available", false);
        }
        return out;
    }

    /** Sums contribute loads directly, because calNetLoadResults rewrites the bus load fields. */
    private static Complex busLoad(AclfBus bus) {
        if (bus.getContributeLoadList().isEmpty()) {
            return new Complex(bus.getLoadP(), bus.getLoadQ());
        }
        double p = 0.0;
        double q = 0.0;
        for (AclfLoad load : bus.getContributeLoadList()) {
            if (load.isActive()) {
                Complex served = load.getLoad(bus.getVoltageMag());
                p += served.getReal();
                q += served.getImaginary();
            }
        }
        return new Complex(p, q);
    }

    private static double busGenQ(AclfBus bus, double loadQ) {
        if (bus.isSwing()) {
            return bus.powerIntoNet().getImaginary() + loadQ;
        }
        if (bus.isGenPV()) {
            double q = bus.powerIntoNet().getImaginary();
            return bus.isLoad() && !bus.isConstZLoad() ? q + loadQ : q;
        }
        return bus.isGenPQ() ? bus.getGenQ() : 0.0;
    }

    private static JsonObject qLimitRow(AclfBus bus, AclfGen gen, LimitType limit, double margin, double fpTol) {
        double q = gen.getGen().getImaginary();
        double upper = limit.getMax() - q;
        double lower = q - limit.getMin();
        boolean violation = -upper >= fpTol || -lower >= fpTol;
        if (!violation && Math.abs(upper) >= margin && Math.abs(lower) >= margin) {
            return null;
        }
        JsonObject row = new JsonObject();
        row.addProperty("id", gen.getName() != null && !gen.getName().isBlank() ? gen.getName() : gen.getId());
        row.addProperty("bus", bus.getId());
        row.addProperty("busType", NetworkQuery.busType(bus));
        row.addProperty("side", Math.abs(upper) <= Math.abs(lower) ? "max" : "min");
        row.addProperty("violation", violation);
        finite(row, "qGenPu", q);
        finite(row, "qMinPu", limit.getMin());
        finite(row, "qMaxPu", limit.getMax());
        finite(row, "vSchedPu", gen.getDesiredVoltMag());
        finite(row, "voltageMagPu", bus.getVoltageMag());
        return row;
    }

    private static JsonObject busEvidence(AclfBus bus) {
        JsonObject out = new JsonObject();
        Complex load = busLoad(bus);
        out.addProperty("id", bus.getId());
        out.addProperty("busType", NetworkQuery.busType(bus));
        finite(out, "voltageMagPu", bus.getVoltageMag());
        finite(out, "voltageAngDeg", Math.toDegrees(bus.getVoltageAng()));
        finite(out, "pLoadPu", load.getReal());
        finite(out, "qLoadPu", load.getImaginary());
        if (bus.isGen()) {
            finite(out, "qGenPu", busGenQ(bus, load.getImaginary()));
            finite(out, "vSchedPu", bus.getDesiredVoltMag());
        }
        JsonArray feeders = new JsonArray();
        for (Branch connected : bus.getBranchList()) {
            if (!(connected instanceof AclfBranch branch) || !branch.isActive() || branch.isGroundBranch()) {
                continue;
            }
            boolean atFrom = bus.getId().equals(branch.getFromBusId());
            AclfBus other = (AclfBus) (atFrom ? branch.getToAclfBus() : branch.getFromAclfBus());
            Complex sent = atFrom ? branch.powerTo2From() : branch.powerFrom2To();
            Complex leaving = atFrom ? branch.powerFrom2To() : branch.powerTo2From();
            Complex z = branch.getZ();
            double vOther = other.getVoltageMag();
            JsonObject row = new JsonObject();
            row.addProperty("branchId", branch.getId());
            row.addProperty("otherBusId", other.getId());
            row.addProperty("isXfmr", branch.isXfr());
            finite(row, "otherVoltageMagPu", vOther);
            finite(row, "rPu", z.getReal());
            finite(row, "xPu", z.getImaginary());
            finite(row, "pInPu", -leaving.getReal());
            finite(row, "qInPu", -leaving.getImaginary());
            row.addProperty("feeds", leaving.getReal() < 0.0 || leaving.getImaginary() < 0.0);
            finite(row, "solvedDropPu", vOther - bus.getVoltageMag());
            if (vOther > 0.0) {
                finite(row, "approxDropPu",
                        (sent.getReal() * z.getReal() + sent.getImaginary() * z.getImaginary()) / vOther);
            }
            if (branch.isXfr()) {
                finite(row, "fromTurnRatio", branch.getFromTurnRatio());
                finite(row, "toTurnRatio", branch.getToTurnRatio());
            }
            feeders.add(row);
        }
        out.add("branches", feeders);
        out.addProperty("branchConvention", "pInPu and qInPu are positive into this bus. Drops are the other "
                + "bus minus this bus. approxDropPu is (P·R + Q·X)/V from the sending end and ignores taps.");
        return out;
    }

    private static JsonObject caReadiness(AclfNetwork net, String rating, String configError) {
        int rated = 0;
        int unrated = 0;
        int outages = 0;
        for (AclfBranch branch : net.getBranchList()) {
            if (!branch.isConnect2RefBus()) {
                outages++;
            }
            if (!branch.isActive()) {
                continue;
            }
            double value = "RATING_A".equals(rating) ? branch.getRatingMvaA() : branch.getRatingMvaB();
            if (value > 0.0) rated++; else unrated++;
        }
        JsonArray blockers = new JsonArray();
        if (configError != null) blockers.add(configError);
        if (rated == 0) blockers.add("No active branch has a rating, so CA cannot flag any row.");
        JsonObject out = new JsonObject();
        out.addProperty("ready", blockers.size() == 0);
        out.add("blockers", blockers);
        out.addProperty("ratingProvider", rating);
        out.addProperty("ratedBranches", rated);
        out.addProperty("unratedBranches", unrated);
        out.addProperty("defaultN1Outages", outages);
        return out;
    }

    private static JsonObject optAdjReadiness(AclfNetwork net, String configError) {
        List<String> gens = OptAdjRunner.gensWithoutPLimit(net);
        List<String> branches = OptAdjRunner.branchesWithoutRatingMva1(net);
        JsonArray blockers = new JsonArray();
        if (configError != null) blockers.add(configError);
        if (!gens.isEmpty()) blockers.add(gens.size() + " generator(s) have no P gen limit");
        if (!branches.isEmpty()) blockers.add(branches.size() + " branch(es) have no rating MVA 1 (LimMvaA)");
        JsonObject out = new JsonObject();
        out.addProperty("ready", blockers.size() == 0);
        out.add("blockers", blockers);
        out.addProperty("ratingProvider", "RATING_A");
        out.addProperty("generatorsWithoutPLimit", gens.size());
        out.add("generatorSamples", sample(gens));
        out.addProperty("branchesWithoutRating", branches.size());
        out.add("branchSamples", sample(branches));
        return out;
    }

    private static JsonArray sample(List<String> ids) {
        JsonArray out = new JsonArray();
        ids.stream().limit(5).forEach(out::add);
        return out;
    }

    private static JsonObject readRunConfigs(Path projectRoot, Path caseDir) {
        JsonObject out = new JsonObject();
        Path caseAclf = caseDir.resolve("config/aclf_run.json");
        Path projectAclf = projectRoot.resolve("config/aclf_run.json");
        out.add("aclf", Files.isRegularFile(caseAclf) ? fileConfig("aclf", "case", caseAclf)
                : Files.isRegularFile(projectAclf) ? fileConfig("aclf", "project", projectAclf)
                : defaultConfig("aclf", new JsonObject()));

        Path caFile = caseDir.resolve("config/ca_run.json");
        JsonObject caDefaults = new JsonObject();
        caDefaults.addProperty("overloadThreshold", CaRunConfig.DEFAULT_OVERLOAD_THRESHOLD);
        caDefaults.addProperty("ratingProvider", CaRunConfig.DEFAULT_RATING_PROVIDER);
        out.add("ca", Files.isRegularFile(caFile) ? fileConfig("ca", "case", caFile) : defaultConfig("ca", caDefaults));

        Path optFile = caseDir.resolve("config/opt_adj_run.json");
        JsonObject optDefaults = new JsonObject();
        optDefaults.addProperty("optAdjLoadingThreshold", OptAdjRunConfig.DEFAULT_OPT_ADJ_THRESHOLD);
        out.add("optadj", Files.isRegularFile(optFile) ? fileConfig("optadj", "case", optFile)
                : defaultConfig("optadj", optDefaults));
        return out;
    }

    private static JsonObject fileConfig(String kind, String source, Path file) {
        JsonObject out = defaultConfig(kind, new JsonObject());
        out.addProperty("source", source);
        out.addProperty("path", file.toString());
        JsonObject parsed = readJson(file);
        if (parsed == null) {
            out.addProperty("error", file.getFileName() + " is not a valid JSON object");
        } else {
            out.add("settings", parsed);
        }
        return out;
    }

    private static JsonObject defaultConfig(String kind, JsonObject settings) {
        JsonObject out = new JsonObject();
        out.addProperty("kind", kind);
        out.addProperty("source", "default");
        out.add("settings", settings);
        return out;
    }

    private static JsonObject settings(JsonObject configs, String kind) {
        JsonElement entry = configs.get(kind);
        if (entry != null && entry.isJsonObject()) {
            JsonElement settings = entry.getAsJsonObject().get("settings");
            if (settings != null && settings.isJsonObject()) {
                return settings.getAsJsonObject();
            }
        }
        return new JsonObject();
    }

    private static String configError(JsonObject configs, String kind) {
        JsonElement entry = configs.get(kind);
        return entry != null && entry.isJsonObject() ? string(entry.getAsJsonObject(), "error") : null;
    }

    private static JsonArray criteria(Path projectRoot, JsonObject configs, JsonObject ca, JsonObject optadj) {
        JsonArray out = new JsonArray();
        ReportConfig report = reportConfig(projectRoot);
        String reportFile = Files.isRegularFile(projectRoot.resolve("config/gen_report.json"))
                ? "config/gen_report.json" : "default gen_report";
        Map<String, Object> voltage = report.section("voltage");
        criterion(out, "voltage_min", nested(voltage, "p0", "v_min", 0.95), "pu", reportFile + " voltage.p0.v_min", "report");
        criterion(out, "voltage_max", nested(voltage, "p0", "v_max", 1.05), "pu", reportFile + " voltage.p0.v_max", "report");
        criterion(out, "heavy_loading", report.dbl("thermal", "heavy_pct", 80), "%", reportFile + " thermal.heavy_pct", "report");
        criterion(out, "overload", report.dbl("thermal", "overload_pct", 100), "%", reportFile + " thermal.overload_pct", "report");

        JsonObject diagram = readJson(projectRoot.resolve("config/net_diagram.json"));
        String diagramFile = diagram == null ? "default net_diagram" : "config/net_diagram.json";
        JsonObject d = diagram == null ? new JsonObject() : diagram;
        criterion(out, "voltage_min", dbl(d, "Bus_flag_lower_limit", 0.9), "pu", diagramFile + " Bus_flag_lower_limit", "diagram");
        criterion(out, "voltage_max", dbl(d, "Bus_flag_upper_limit", 1.1), "pu", diagramFile + " Bus_flag_upper_limit", "diagram");
        criterion(out, "heavy_loading", dbl(d, "Branch_flow_heavy_flag_percent", 90), "%",
                diagramFile + " Branch_flow_heavy_flag_percent", "diagram");
        criterion(out, "overload", dbl(d, "Branch_flow_overlimit_flag_percent", 100), "%",
                diagramFile + " Branch_flow_overlimit_flag_percent", "diagram");

        criterion(out, "scan_threshold", dbl(ca, "overloadThreshold", CaRunConfig.DEFAULT_OVERLOAD_THRESHOLD), "%",
                configSource(configs, "ca") + " overloadThreshold", "ca");
        criterion(out, "enforce_threshold", dbl(optadj, "optAdjLoadingThreshold", OptAdjRunConfig.DEFAULT_OPT_ADJ_THRESHOLD),
                "%", configSource(configs, "optadj") + " optAdjLoadingThreshold", "optadj");
        criterion(out, "overload", 100, "%", "vocabulary ContingencyResult.overloaded", "query");
        return out;
    }

    private static String configSource(JsonObject configs, String kind) {
        JsonElement entry = configs.get(kind);
        String path = entry != null && entry.isJsonObject() ? string(entry.getAsJsonObject(), "path") : null;
        return path != null ? path : "default " + kind;
    }

    private static void criterion(JsonArray out, String name, double value, String unit, String source,
            String process) {
        JsonObject row = new JsonObject();
        row.addProperty("name", name);
        row.addProperty("value", value);
        row.addProperty("unit", unit);
        row.addProperty("source", source);
        row.addProperty("process", process);
        out.add(row);
    }

    private static double nested(Map<String, Object> section, String group, String key, double fallback) {
        if (section.get(group) instanceof Map<?, ?> map && map.get(key) instanceof Number n) {
            return n.doubleValue();
        }
        return fallback;
    }

    private static ReportConfig reportConfig(Path projectRoot) {
        try {
            return ReportConfig.load(projectRoot);
        } catch (IOException | RuntimeException e) {
            try {
                return ReportConfig.load(projectRoot.resolve(".missing-report-config"));
            } catch (IOException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }

    private static JsonObject resultSet(String net, Path dir, String stem) throws IOException {
        JsonObject out = new JsonObject();
        out.addProperty("net", net);
        out.addProperty("dir", dir.toString());
        out.addProperty("stem", stem);
        JsonArray files = new JsonArray();
        for (String name : listFiles(dir)) {
            if (name.startsWith(stem + "_")) {
                files.add(name);
            }
        }
        out.add("files", files);
        return out;
    }

    private static JsonArray reports(Path... dirs) {
        JsonArray out = new JsonArray();
        for (Path dir : dirs) {
            for (ReportType type : ReportType.values()) {
                Path file = dir.resolve(type.outputFileName());
                if (Files.isRegularFile(file)) {
                    JsonObject row = new JsonObject();
                    row.addProperty("reportType", type.name().toLowerCase(Locale.ROOT));
                    row.addProperty("path", file.toString());
                    row.addProperty("resultDir", dir.toString());
                    out.add(row);
                }
            }
        }
        return out;
    }

    private static JsonArray diagrams(Path dir, String stem) throws IOException {
        JsonArray out = new JsonArray();
        for (String name : listFiles(dir)) {
            if (name.toLowerCase(Locale.ROOT).endsWith(".drawio")) {
                JsonObject row = new JsonObject();
                row.addProperty("path", dir.resolve(name).toString());
                row.addProperty("generated", name.equals(stem + "-oneline-generate.drawio"));
                out.add(row);
            }
        }
        return out;
    }

    private static List<String> listFiles(Path dir) throws IOException {
        if (!Files.isDirectory(dir)) {
            return List.of();
        }
        try (Stream<Path> files = Files.list(dir)) {
            return files.filter(Files::isRegularFile).map(p -> p.getFileName().toString()).sorted().toList();
        }
    }

    private static JsonObject branchFamily(List<JsonObject> rows) {
        rows.sort(Comparator.comparingDouble((JsonObject r) -> -dbl(r, "loadingBeforePct", 0.0)));
        JsonObject out = capped(rows);
        out.addProperty("atOrAbove100Before", rows.stream().filter(r -> dbl(r, "loadingBeforePct", 0) >= 100).count());
        out.addProperty("atOrAbove100After", rows.stream().filter(r -> dbl(r, "loadingAfterPct", 0) >= 100).count());
        return out;
    }

    private static JsonObject capped(List<JsonObject> rows) {
        JsonArray array = new JsonArray();
        rows.stream().limit(QueryContract.MAX_ROWS).forEach(array::add);
        JsonObject out = new JsonObject();
        out.add("rows", array);
        out.addProperty("count", rows.size());
        out.addProperty("truncated", rows.size() > QueryContract.MAX_ROWS);
        return out;
    }

    private static String loadingFilter(String loadingType) {
        if (loadingType == null || loadingType.isBlank()) {
            return null;
        }
        return switch (loadingType.trim().toLowerCase(Locale.ROOT)) {
            case "basecase" -> "Basecase";
            case "n-1", "n1" -> "N-1";
            default -> throw QueryException.invalid("loadingType must be Basecase or N-1");
        };
    }

    private static void requireResults(Path resultsDir, String stem) {
        if (resultsDir == null || stem == null || stem.isBlank()) {
            throw QueryException.invalid("result directory and stem are required");
        }
    }

    private static void requireColumns(List<Map<String, String>> rows, String file, String... columns) {
        if (rows.isEmpty()) {
            return;
        }
        for (String column : columns) {
            if (!rows.get(0).containsKey(column)) {
                throw QueryException.invalid(file + " is missing column " + column);
            }
        }
    }

    private static double number(Map<String, String> row, String column) {
        String value = row.get(column);
        if (value == null || value.isBlank()) {
            return Double.NaN;
        }
        try {
            return Double.parseDouble(value.trim());
        } catch (NumberFormatException e) {
            return Double.NaN;
        }
    }

    private static String loadId(AclfLoad load) {
        return load.getName() != null && !load.getName().isBlank() ? load.getName() : load.getId();
    }

    private static JsonObject readJson(Path file) {
        if (!Files.isRegularFile(file)) {
            return null;
        }
        try {
            JsonElement parsed = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            return parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    private static String string(JsonObject o, String key) {
        JsonElement e = o.get(key);
        return e != null && e.isJsonPrimitive() ? e.getAsString() : null;
    }

    private static double dbl(JsonObject o, String key, double fallback) {
        JsonElement e = o.get(key);
        if (e == null || !e.isJsonPrimitive()) {
            return fallback;
        }
        try {
            double value = e.getAsDouble();
            return Double.isFinite(value) ? value : fallback;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
