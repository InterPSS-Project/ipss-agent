package org.interpss.agent.query;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.interpss.numeric.datatype.LimitType;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.interpss.algo.parallel.BranchCAResultRec;
import com.interpss.common.exp.InterpssException;
import com.interpss.core.DclfAlgoObjectFactory;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfBus;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfLoad;
import com.interpss.core.aclf.AclfNetwork;
import com.interpss.core.aclf.BaseAclfBus;
import com.interpss.core.algo.dclf.ContingencyAnalysisAlgorithm;
import com.interpss.core.algo.dclf.DclfMethod;
import com.interpss.core.algo.dclf.SenAnalysisAlgorithm;
import com.interpss.core.algo.dclf.SenAnalysisType;
import com.interpss.core.algo.dclf.adapter.DclfAlgoBranch;
import com.interpss.core.algo.dclf.solver.DclfSensitivityAnalyzer;
import com.interpss.core.algo.dclf.solver.DclfSensitivityAnalyzer.EndpointSensitivityPanel;
import com.interpss.core.contingency.ContingencyBranchOutageType;
import com.interpss.core.net.Substation;
import com.interpss.core.net.nb.NBEquipConnection;
import com.interpss.core.net.nb.NBNode;
import com.interpss.core.net.nb.NBSwitch;

/**
 * Phase 2 read-only study queries: voltage bands, DC/B″ sensitivities,
 * redispatch context, and node-breaker substations. Instances stay in InterPSS.
 */
public final class StudyQuery {

    public static final double NERC_P0_VMIN = 0.95;
    public static final double NERC_P0_VMAX = 1.05;
    public static final double NERC_P1_VMIN = 0.90;
    public static final double NERC_P1_VMAX = 1.05;
    /** Default absolute CGSF a generator must exceed to be listed. */
    public static final double DEFAULT_CGSF_THRESHOLD = 0.05;

    private StudyQuery() {
    }

    public static JsonObject voltageContext(AclfNetwork net, NetworkQuery.QueryContext ctx,
            String busId, String band, Double vMinPu, Double vMaxPu) {
        requireSolved(net);
        Band resolved = resolveBand(band, vMinPu, vMaxPu);
        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("band", resolved.name);
        out.addProperty("voltageUnit", "pu");
        out.addProperty("solved", true);
        out.addProperty("source", "live-network");
        if (busId != null && !busId.isBlank()) {
            AclfBus bus = requireBus(net, busId);
            out.add("bus", busVoltage(bus, resolved));
            return out;
        }
        JsonArray outside = new JsonArray();
        for (AclfBus bus : net.getBusList()) {
            if (!bus.isActive()) {
                continue;
            }
            JsonObject row = busVoltage(bus, resolved);
            if (!row.get("insideBand").getAsBoolean()) {
                outside.add(row);
            }
        }
        int outsideCount = outside.size();
        boolean truncated = outsideCount > QueryContract.MAX_OUTSIDE_BUSES;
        JsonArray returned = outside;
        if (truncated) {
            returned = new JsonArray();
            for (int i = 0; i < QueryContract.MAX_OUTSIDE_BUSES; i++) {
                returned.add(outside.get(i));
            }
        }
        out.add("busesOutsideBand", returned);
        out.addProperty("outsideCount", outsideCount);
        out.addProperty("truncated", truncated);
        return out;
    }

    public static JsonObject sensitivity(AclfNetwork net, NetworkQuery.QueryContext ctx,
            String type, String injectId, String monitorId, String withdrawId) {
        return sensitivity(net, ctx, type, injectId, monitorId, withdrawId, null, null);
    }

    /**
     * As above. A target band on {@code QVOLTAGE} adds a first-cut load-Q sizing
     * estimate toward the band midpoint.
     */
    public static JsonObject sensitivity(AclfNetwork net, NetworkQuery.QueryContext ctx,
            String type, String injectId, String monitorId, String withdrawId,
            Double targetMinPu, Double targetMaxPu) {
        return sensitivity(net, ctx, type, injectId, monitorId, withdrawId, targetMinPu, targetMaxPu, null);
    }

    /**
     * As above. {@code CGSF} needs {@code outageBranchId} and returns the combined
     * generator shift factor of the monitored branch with that branch outaged.
     */
    public static JsonObject sensitivity(AclfNetwork net, NetworkQuery.QueryContext ctx,
            String type, String injectId, String monitorId, String withdrawId,
            Double targetMinPu, Double targetMaxPu, String outageBranchId) {
        if (type == null || type.isBlank()) {
            throw QueryException.invalid("type is required: QVOLTAGE, BRANCH_FLOW, or CGSF");
        }
        String kind = type.trim().toUpperCase(Locale.ROOT);
        boolean hasOutage = outageBranchId != null && !outageBranchId.isBlank();
        if ("CGSF".equals(kind) && !hasOutage) {
            throw QueryException.invalid("outageBranchId is required for CGSF");
        }
        if (hasOutage && !"CGSF".equals(kind)) {
            throw QueryException.invalid("outageBranchId applies only to CGSF");
        }
        boolean sized = targetMinPu != null || targetMaxPu != null;
        if (sized) {
            if (!"QVOLTAGE".equals(kind)) {
                throw QueryException.invalid("a target voltage band applies only to QVOLTAGE");
            }
            if (targetMinPu == null || targetMaxPu == null || !Double.isFinite(targetMinPu)
                    || !Double.isFinite(targetMaxPu) || !(targetMinPu > 0.0) || !(targetMaxPu > targetMinPu)) {
                throw QueryException.invalid("target band needs 0 < targetMinPu < targetMaxPu");
            }
        }
        String injectBusId = injectBusId(net, injectId);
        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("type", kind);
        out.addProperty("injectId", injectId);
        out.addProperty("injectBusId", injectBusId);
        out.addProperty("monitorId", monitorId);
        out.addProperty("source", "live-network");
        if ("CGSF".equals(kind)) {
            return cgsf(net, out, injectBusId, monitorId, withdrawId, outageBranchId);
        }
        SenAnalysisAlgorithm sen = DclfAlgoObjectFactory.createSenAnalysisAlgorithm(net);
        if ("QVOLTAGE".equals(kind)) {
            requireSolved(net);
            AclfBus monitor = requireBus(net, monitorId);
            double value = sen.calBusSensitivity(SenAnalysisType.QVOLTAGE, injectBusId, monitor.getId());
            out.addProperty("monitorBusId", monitor.getId());
            out.addProperty("value", value);
            out.addProperty("unit", "pu/pu");
            out.addProperty("analysis", "Bprime");
            out.addProperty("meaning", "dV/dQ at the monitor bus for Q injection at the inject bus, against the reference bus");
            if (sized) {
                out.add("loadQSizing", ProcessQuery.loadQSizing(net, injectId, net.getBus(injectBusId),
                        monitor, value, targetMinPu, targetMaxPu));
            }
            return out;
        }
        if ("BRANCH_FLOW".equals(kind)) {
            String branchId = NetworkQuery.canonicalBranchId(net, monitorId);
            AclfBranch branch = net.getBranch(branchId);
            if (!sen.calculateDclf()) {
                throw QueryException.notConverged("DC load flow did not converge for sensitivity");
            }
            double value;
            try {
                if (withdrawId != null && !withdrawId.isBlank()) {
                    String withdrawBusId = injectBusId(net, withdrawId);
                    value = sen.pTransferDistFactor(injectBusId, withdrawBusId, branch);
                    out.addProperty("withdrawId", withdrawId);
                    out.addProperty("withdrawBusId", withdrawBusId);
                } else {
                    value = sen.pTransferDistFactor(injectBusId, branch);
                }
            } catch (InterpssException e) {
                throw QueryException.invalid(e.getMessage() == null ? e.toString() : e.getMessage());
            }
            AclfBus injectBus = net.getBus(injectBusId);
            out.addProperty("monitorBranchId", branchId);
            out.addProperty("value", value);
            out.addProperty("unit", "pu/pu");
            out.addProperty("analysis", "DCLF");
            out.addProperty("swingInjection", injectBus != null && injectBus.isSwing());
            out.addProperty("meaning", "DC PTDF: change in monitored branch flow for a 1 pu P injection");
            return out;
        }
        throw QueryException.invalid("type must be QVOLTAGE, BRANCH_FLOW, or CGSF");
    }

    private static JsonObject cgsf(AclfNetwork net, JsonObject out, String injectBusId, String monitorId,
            String withdrawId, String outageBranchId) {
        AclfBranch monitor = activeBranch(net, monitorId, "monitorId");
        AclfBranch outage = activeBranch(net, outageBranchId, "outageBranchId");
        if (monitor.getId().equals(outage.getId())) {
            throw QueryException.invalid("CGSF is undefined when the monitored branch is the outage branch: "
                    + monitor.getId());
        }
        AclfBus injectBus = activeBus(net, injectBusId, "injectId");
        AclfBus withdrawBus = withdrawId != null && !withdrawId.isBlank()
                ? activeBus(net, injectBusId(net, withdrawId), "withdrawId")
                : null;

        ContingencyAnalysisAlgorithm algo = DclfAlgoObjectFactory.createContingencyAnalysisAlgorithm(net);
        if (!algo.calculateDclf(DclfMethod.INC_LOSS)) {
            throw QueryException.notConverged("DC load flow did not converge for CGSF");
        }
        DclfAlgoBranch dclfOutage = algo.getDclfAlgoBranch(outage.getId());
        if (dclfOutage == null || algo.getDclfAlgoBranch(monitor.getId()) == null) {
            throw QueryException.invalid("CGSF branches are not part of the DC network: "
                    + monitor.getId() + ", " + outage.getId());
        }
        double value;
        double lodf;
        double gsfMonitor = algo.calGenShiftFactor(injectBusId, monitor);
        double gsfOutage = algo.calGenShiftFactor(injectBusId, outage);
        try {
            value = BranchCAResultRec.calCombinedShiftingFactor(injectBusId, algo, outage.getId(), monitor.getId());
            lodf = algo.lineOutageDFactor(
                    DclfAlgoObjectFactory.createCaOutageBranch(dclfOutage, ContingencyBranchOutageType.OPEN),
                    monitor);
            if (withdrawBus != null) {
                String withdrawBusId = withdrawBus.getId();
                value -= BranchCAResultRec.calCombinedShiftingFactor(withdrawBusId, algo, outage.getId(),
                        monitor.getId());
                gsfMonitor -= algo.calGenShiftFactor(withdrawBusId, monitor);
                gsfOutage -= algo.calGenShiftFactor(withdrawBusId, outage);
                out.addProperty("withdrawId", withdrawId);
                out.addProperty("withdrawBusId", withdrawBusId);
            }
        } catch (InterpssException e) {
            throw QueryException.invalid(e.getMessage() == null ? e.toString() : e.getMessage());
        }
        out.addProperty("monitorBranchId", monitor.getId());
        out.addProperty("outageBranchId", outage.getId());
        out.addProperty("value", value);
        out.addProperty("unit", "pu/pu");
        out.addProperty("analysis", "DCLF");
        out.addProperty("swingInjection", injectBus.isSwing());
        out.addProperty("gsfMonitor", gsfMonitor);
        out.addProperty("gsfOutage", gsfOutage);
        out.addProperty("lodf", lodf);
        out.addProperty("meaning", "DC CGSF: change in post-outage monitored branch flow for a 1 pu P injection");
        return out;
    }

    private static AclfBranch activeBranch(AclfNetwork net, String rawId, String name) {
        if (rawId == null || rawId.isBlank()) {
            throw QueryException.invalid(name + " is required");
        }
        AclfBranch branch = net.getBranch(NetworkQuery.canonicalBranchId(net, rawId.trim()));
        if (!branch.isActive()) {
            throw QueryException.invalid(name + " is out of service: " + branch.getId());
        }
        return branch;
    }

    private static AclfBus activeBus(AclfNetwork net, String busId, String name) {
        AclfBus bus = requireBus(net, busId);
        if (!bus.isActive()) {
            throw QueryException.invalid(name + " is on an out-of-service bus: " + bus.getId());
        }
        return bus;
    }

    /**
     * Contingency context whose rows also list every in-service generator with an
     * absolute CGSF above {@code cgsfThreshold} for that row's outage.
     */
    public static JsonObject contingencyContextWithCgsf(AclfNetwork net, NetworkQuery.QueryContext ctx,
            Path resultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct, double cgsfThreshold) throws IOException {
        if (!Double.isFinite(cgsfThreshold) || cgsfThreshold < 0.0) {
            throw QueryException.invalid("cgsfThreshold must be a finite number of at least 0");
        }
        JsonObject context = NetworkQuery.contingencyContext(net, ctx, resultsDir, stem,
                monitoredBranchId, outageBranchId, minLoadingPct);
        context.addProperty("cgsfThreshold", cgsfThreshold);
        JsonArray rows = context.getAsJsonArray("rows");
        if (rows.isEmpty()) {
            return context;
        }
        ContingencyAnalysisAlgorithm algo = DclfAlgoObjectFactory.createContingencyAnalysisAlgorithm(net);
        if (!algo.calculateDclf(DclfMethod.INC_LOSS)) {
            throw QueryException.notConverged("DC load flow did not converge for CGSF");
        }

        Map<String, AclfBranch> branches = new LinkedHashMap<>();
        List<JsonObject> evaluable = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            JsonObject row = rows.get(i).getAsJsonObject();
            try {
                AclfBranch monitor = cgsfBranch(net, algo, row.get("monitoredBranchId").getAsString(),
                        "monitoredBranchId");
                AclfBranch outage = cgsfBranch(net, algo, row.get("outageBranchId").getAsString(),
                        "outageBranchId");
                if (monitor.getId().equals(outage.getId())) {
                    throw QueryException.invalid("CGSF is undefined when the monitored branch is the outage branch: "
                            + monitor.getId());
                }
                branches.put(monitor.getId(), monitor);
                branches.put(outage.getId(), outage);
                evaluable.add(row);
            } catch (QueryException e) {
                row.addProperty("cgsfError", e.getMessage());
            }
        }
        if (evaluable.isEmpty()) {
            return context;
        }

        EndpointSensitivityPanel panel = new DclfSensitivityAnalyzer().solveEndpointSensitivityPanel(algo,
                new ArrayList<>(branches.values()), DclfSensitivityAnalyzer.DEFAULT_ENDPOINT_RHS_BATCH_SIZE);
        Map<String, List<Map.Entry<String, AclfGen>>> gensByBus = new LinkedHashMap<>();
        for (Map.Entry<String, AclfGen> entry : net.createAclfGenUIDLookupTable(true).entrySet()) {
            AclfBus bus = (AclfBus) entry.getValue().getParentBus();
            if (bus.isActive()) {
                gensByBus.computeIfAbsent(bus.getId(), id -> new ArrayList<>()).add(entry);
            }
        }

        for (JsonObject row : evaluable) {
            AclfBranch monitor = net.getBranch(row.get("monitoredBranchId").getAsString());
            AclfBranch outage = net.getBranch(row.get("outageBranchId").getAsString());
            double lodf;
            try {
                lodf = algo.lineOutageDFactor(DclfAlgoObjectFactory.createCaOutageBranch(
                        algo.getDclfAlgoBranch(outage.getId()), ContingencyBranchOutageType.OPEN), monitor);
            } catch (InterpssException e) {
                row.addProperty("cgsfError", e.getMessage() == null ? e.toString() : e.getMessage());
                continue;
            }
            double flowSign = Math.signum(row.get("postFlowMw").getAsDouble());
            List<JsonObject> high = new ArrayList<>();
            for (Map.Entry<String, List<Map.Entry<String, AclfGen>>> onBus : gensByBus.entrySet()) {
                AclfBus bus = net.getBus(onBus.getKey());
                double cgsf = panelGsf(panel, bus, monitor) + panelGsf(panel, bus, outage) * lodf;
                if (!(Math.abs(cgsf) > cgsfThreshold) || !Double.isFinite(cgsf)) {
                    continue;
                }
                for (Map.Entry<String, AclfGen> entry : onBus.getValue()) {
                    AclfGen gen = entry.getValue();
                    String genId = gen.getName() != null && !gen.getName().isBlank() ? gen.getName() : entry.getKey();
                    JsonObject item = NetworkQuery.genFields(gen, genId);
                    item.addProperty("cgsf", cgsf);
                    item.addProperty("cgsfUnit", "pu/pu");
                    item.addProperty("loadingFactor", flowSign * cgsf);
                    high.add(item);
                }
            }
            high.sort(Comparator.comparingDouble((JsonObject g) -> -Math.abs(g.get("cgsf").getAsDouble()))
                    .thenComparing(g -> g.get("id").getAsString()));
            JsonArray returned = new JsonArray();
            high.stream().limit(QueryContract.MAX_ROWS).forEach(returned::add);
            JsonObject list = new JsonObject();
            list.add("rows", returned);
            list.addProperty("count", high.size());
            list.addProperty("truncated", high.size() > QueryContract.MAX_ROWS);
            row.add("highCgsfGenerators", list);
        }
        return context;
    }

    private static AclfBranch cgsfBranch(AclfNetwork net, ContingencyAnalysisAlgorithm algo, String id,
            String name) {
        AclfBranch branch = activeBranch(net, id, name);
        if (branch.isGroundBranch() || algo.getDclfAlgoBranch(branch.getId()) == null) {
            throw QueryException.invalid(name + " is not part of the DC network: " + branch.getId());
        }
        return branch;
    }

    /** Generator shift factor read from endpoint solves; equals {@code calGenShiftFactor}. */
    private static double panelGsf(EndpointSensitivityPanel panel, AclfBus bus, AclfBranch branch) {
        if (bus.isRefBus()) {
            return 0.0;
        }
        int source = bus.getSortNumber();
        return -branch.b1ft() * (panelValue(panel, branch.getFromAclfBus(), source)
                - panelValue(panel, branch.getToAclfBus(), source));
    }

    private static double panelValue(EndpointSensitivityPanel panel, BaseAclfBus<?, ?> endpoint, int source) {
        return endpoint.isRefBus() ? 0.0 : panel.value(endpoint.getSortNumber(), source);
    }

    public static JsonObject redispatchContext(AclfNetwork net, NetworkQuery.QueryContext ctx,
            Path resultsDir, String stem, String monitoredBranchId, String outageBranchId,
            double minLoadingPct) throws IOException {
        JsonObject context = NetworkQuery.contingencyContext(net, ctx, resultsDir, stem,
                monitoredBranchId, outageBranchId, minLoadingPct);
        JsonArray rows = context.getAsJsonArray("rows");
        for (int i = 0; i < rows.size(); i++) {
            JsonObject row = rows.get(i).getAsJsonObject();
            JsonObject nearby = NetworkQuery.neighborhood(net, ctx, "Branch",
                    row.get("monitoredBranchId").getAsString(), NetworkQuery.MAX_HOPS,
                    row.get("outageBranchId").getAsString());
            row.add("nearbyGenerators", nearby.getAsJsonArray("generators"));
        }
        SenAnalysisAlgorithm sen = DclfAlgoObjectFactory.createSenAnalysisAlgorithm(net);
        if (!sen.calculateDclf()) {
            throw QueryException.notConverged("DC load flow did not converge for redispatch context");
        }
        for (int i = 0; i < rows.size(); i++) {
            JsonObject row = rows.get(i).getAsJsonObject();
            String branchId = row.get("monitoredBranchId").getAsString();
            AclfBranch branch = net.getBranch(branchId);
            JsonArray generators = row.getAsJsonArray("nearbyGenerators");
            JsonArray enriched = new JsonArray();
            for (int g = 0; g < generators.size(); g++) {
                JsonObject gen = generators.get(g).getAsJsonObject();
                String genId = gen.get("id").getAsString();
                AclfGen live = findGen(net, genId);
                if (live != null) {
                    AclfBus bus = (AclfBus) live.getParentBus();
                    gen.addProperty("swing", bus.isSwing());
                    double p = live.getGen().getReal();
                    gen.addProperty("pGenPu", p);
                    LimitType limit = live.getPGenLimit();
                    if (limit != null) {
                        gen.addProperty("upHeadroomPu", Math.max(0.0, limit.getMax() - p));
                        gen.addProperty("downHeadroomPu", Math.max(0.0, p - limit.getMin()));
                    }
                    try {
                        gen.addProperty("ptdf", sen.pTransferDistFactor(bus.getId(), branch));
                        gen.addProperty("ptdfUnit", "pu/pu");
                    } catch (InterpssException e) {
                        gen.addProperty("ptdfError", e.getMessage() == null ? e.toString() : e.getMessage());
                    }
                }
                enriched.add(gen);
            }
            row.add("nearbyGenerators", enriched);
            row.addProperty("redispatchNote",
                    "Hop count is topology only. PTDF is the DC flow sensitivity. Headroom is remaining P margin.");
        }
        context.addProperty("analysis", "DCLF");
        context.addProperty("sensitivity", "PTDF");
        return context;
    }

    public static JsonObject substation(AclfNetwork net, NetworkQuery.QueryContext ctx, String rawId) {
        if (!net.isNodeBreakerModel() || net.getSubstationMap() == null || net.getSubstationMap().isEmpty()) {
            throw QueryException.notNodeBreaker();
        }
        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("nodeBreakerModel", true);
        out.addProperty("source", "live-network");
        if (rawId == null || rawId.isBlank()) {
            JsonArray list = new JsonArray();
            for (Substation substation : net.getSubstationMap().values()) {
                JsonObject row = new JsonObject();
                row.addProperty("id", substation.getId());
                row.addProperty("name", substation.getName());
                row.addProperty("nodeCount", substation.getNbNodeList().size());
                row.addProperty("switchCount", substation.getNbSwitchList().size());
                list.add(row);
            }
            int substationCount = list.size();
            boolean truncated = substationCount > QueryContract.MAX_SUBSTATIONS;
            JsonArray returned = list;
            if (truncated) {
                returned = new JsonArray();
                for (int i = 0; i < QueryContract.MAX_SUBSTATIONS; i++) {
                    returned.add(list.get(i));
                }
            }
            out.add("substations", returned);
            out.addProperty("substationCount", substationCount);
            out.addProperty("truncated", truncated);
            return out;
        }
        Substation substation = NetworkQuery.findSubstation(net, rawId.trim());
        if (substation == null) {
            throw QueryException.unknownId(rawId);
        }
        out.addProperty("type", "Substation");
        out.addProperty("id", substation.getId());
        out.addProperty("requestedId", rawId);
        out.add("fields", NetworkQuery.substationFields(substation));
        JsonArray buses = new JsonArray();
        for (AclfBus bus : net.getBusList()) {
            if (bus.getSubstation() != null && substation.getId().equals(bus.getSubstation().getId())) {
                buses.add(bus.getId());
            }
        }
        out.add("buses", buses);
        JsonArray nodes = new JsonArray();
        for (NBNode node : substation.getNbNodeList()) {
            JsonObject row = NetworkQuery.nodeFields(node);
            row.addProperty("id", node.getId());
            nodes.add(row);
        }
        out.add("nodes", nodes);
        JsonArray switches = new JsonArray();
        for (NBSwitch sw : substation.getNbSwitchList()) {
            JsonObject row = NetworkQuery.switchFields(sw);
            row.addProperty("id", sw.getId());
            switches.add(row);
        }
        out.add("switches", switches);
        JsonArray equips = new JsonArray();
        for (NBEquipConnection eq : substation.getNbEquipConnectList()) {
            JsonObject row = new JsonObject();
            row.addProperty("id", eq.getId());
            row.addProperty("equipType", eq.getEquipType() == null ? "unknown" : eq.getEquipType().getName());
            if (eq.getEquip() != null) {
                row.addProperty("equipId", eq.getEquip().getId());
            }
            if (eq.getFromBus() != null) {
                row.addProperty("fromBus", eq.getFromBus().getId());
            }
            if (eq.getToBus() != null) {
                row.addProperty("toBus", eq.getToBus().getId());
            }
            equips.add(row);
        }
        out.add("equipment", equips);
        return out;
    }

    private static JsonObject busVoltage(AclfBus bus, Band band) {
        double vm = bus.getVoltageMag();
        Band applied = band;
        boolean caseLimit = false;
        if ("case".equals(band.name)) {
            LimitType limit = bus.getVLimit();
            if (!NetworkQuery.usableVoltageLimit(limit)) {
                throw QueryException.noCaseVlimit(bus.getId());
            }
            applied = new Band("case", limit.getMin(), limit.getMax());
            caseLimit = true;
        }
        JsonObject row = new JsonObject();
        row.addProperty("id", bus.getId());
        row.addProperty("voltageMagPu", vm);
        row.addProperty("voltageUnit", "pu");
        row.addProperty("vMinPu", applied.min);
        row.addProperty("vMaxPu", applied.max);
        row.addProperty("insideBand", vm + 1e-9 >= applied.min && vm - 1e-9 <= applied.max);
        row.addProperty("belowMin", vm < applied.min);
        row.addProperty("aboveMax", vm > applied.max);
        row.addProperty("caseLimit", caseLimit);
        LimitType stored = bus.getVLimit();
        row.addProperty("caseLimitPresent", NetworkQuery.usableVoltageLimit(stored));
        if (NetworkQuery.usableVoltageLimit(stored)) {
            row.addProperty("caseVMinPu", stored.getMin());
            row.addProperty("caseVMaxPu", stored.getMax());
        }
        return row;
    }

    private static Band resolveBand(String band, Double vMinPu, Double vMaxPu) {
        if (vMinPu != null || vMaxPu != null) {
            if (vMinPu == null || vMaxPu == null || !(vMaxPu > vMinPu)) {
                throw QueryException.invalid("custom band needs vMinPu < vMaxPu");
            }
            return new Band("custom", vMinPu, vMaxPu);
        }
        String name = band == null || band.isBlank() ? "nerc_p0" : band.trim().toLowerCase(Locale.ROOT);
        return switch (name) {
            case "nerc_p0", "p0" -> new Band("nerc_p0", NERC_P0_VMIN, NERC_P0_VMAX);
            case "nerc_p1", "p1", "nerc_p1_p7" -> new Band("nerc_p1", NERC_P1_VMIN, NERC_P1_VMAX);
            case "case" -> new Band("case", Double.NaN, Double.NaN);
            default -> throw QueryException.invalid("unknown voltage band: " + band);
        };
    }

    private static void requireSolved(AclfNetwork net) {
        if (!net.isLfConverged()) {
            throw QueryException.notSolved();
        }
    }

    static AclfBus requireBus(AclfNetwork net, String rawId) {
        if (rawId == null || rawId.isBlank()) {
            throw QueryException.invalid("bus id is required");
        }
        AclfBus bus = net.getBus(rawId.trim());
        if (bus == null) {
            throw QueryException.unknownId(rawId);
        }
        return bus;
    }

    static String injectBusId(AclfNetwork net, String rawId) {
        if (rawId == null || rawId.isBlank()) {
            throw QueryException.invalid("inject id is required");
        }
        String id = rawId.trim();
        AclfBus bus = net.getBus(id);
        if (bus != null) {
            return bus.getId();
        }
        AclfGen gen = net.createAclfGenUIDLookupTable(false).get(id);
        if (gen == null) {
            for (AclfGen candidate : net.createAclfGenUIDLookupTable(false).values()) {
                if (id.equals(candidate.getName()) || id.equals(candidate.getId())) {
                    gen = candidate;
                    break;
                }
            }
        }
        if (gen != null) {
            return gen.getParentBus().getId();
        }
        AclfLoad load = net.createAclfLoadUIDLookupTable(false).get(id);
        if (load == null) {
            for (AclfLoad candidate : net.createAclfLoadUIDLookupTable(false).values()) {
                if (id.equals(candidate.getName()) || id.equals(candidate.getId())) {
                    load = candidate;
                    break;
                }
            }
        }
        if (load != null) {
            return load.getParentBus().getId();
        }
        throw QueryException.unknownId(rawId);
    }

    private static AclfGen findGen(AclfNetwork net, String genId) {
        Map<String, AclfGen> gens = net.createAclfGenUIDLookupTable(true);
        if (gens.containsKey(genId)) {
            return gens.get(genId);
        }
        for (AclfGen gen : gens.values()) {
            if (genId.equals(gen.getName()) || genId.equals(gen.getId())) {
                return gen;
            }
        }
        return null;
    }

    private static JsonObject base(NetworkQuery.QueryContext ctx) {
        JsonObject out = new JsonObject();
        out.addProperty("case", ctx.casePath());
        out.addProperty("net", ctx.onCopy() ? "copy" : "base");
        out.addProperty("onCopy", ctx.onCopy());
        return QueryContract.stamp(out);
    }

    private record Band(String name, double min, double max) {
    }
}
