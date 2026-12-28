package org.interpss.agent.query;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.commons.math3.complex.Complex;
import org.interpss.agent.report.ContingencyRunSummary;
import org.interpss.numeric.datatype.LimitType;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfBus;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfLoad;
import com.interpss.core.aclf.AclfNetwork;
import com.interpss.core.aclf.BaseAclfNetwork;
import com.interpss.core.net.Branch;
import com.interpss.core.net.Substation;
import com.interpss.core.net.nb.NBNode;
import com.interpss.core.net.nb.NBSwitch;

/**
 * Read-only lookups against a live {@link AclfNetwork}. InterPSS IDs are the
 * object IDs. Branch lookups accept either endpoint order and return the
 * canonical directional ID.
 */
public final class NetworkQuery {

    public static final int MAX_HOPS = 2;
    /** Live-network types accepted by {@link #entity}, in the order the untyped lookup tries them. */
    static final List<String> ENTITY_TYPES = List.of(
            "StudyCase", "Bus", "Branch", "Substation", "Generator", "Load", "NBNode", "NBSwitch");
    private static final Pattern BRANCH_ID =
            Pattern.compile("^(.+)->(.+)\\((.+)\\)$");

    private NetworkQuery() {
    }

    public static JsonObject entity(AclfNetwork net, QueryContext ctx, String entityType, String rawId) {
        Resolved resolved = resolveTyped(net, ctx, entityType, rawId);
        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("type", resolved.type);
        out.addProperty("id", resolved.canonicalId);
        out.addProperty("requestedId", rawId);
        boolean storedId = storedId(net, ctx, rawId, resolved);
        out.addProperty("storedId", storedId);
        if (!resolved.canonicalId.equals(rawId)) {
            out.addProperty("resolvedFrom", rawId);
        }
        if (!storedId && "Branch".equals(resolved.type)) {
            out.addProperty("storedIdNote",
                    "requested ID is not a stored branch ID; canonical ID is " + resolved.canonicalId);
        }
        out.add("fields", resolved.fields);
        out.addProperty("source", "live-network");
        return out;
    }

    public static JsonObject neighborhood(AclfNetwork net, QueryContext ctx, String rawId,
            int hops, String outageBranchId) {
        if (hops < 0 || hops > MAX_HOPS) {
            throw QueryException.invalid("hops must be between 0 and " + MAX_HOPS);
        }
        Resolved seed = resolve(net, ctx, rawId);
        String outageId = null;
        if (outageBranchId != null && !outageBranchId.isBlank()) {
            Resolved outage = resolve(net, ctx, outageBranchId);
            if (!"Branch".equals(outage.type)) {
                throw QueryException.invalid("outageBranchId must be a branch: " + outageBranchId);
            }
            outageId = outage.canonicalId;
        }
        Map<String, Integer> busHops = walk(net, seedBusIds(net, seed), hops, outageId);
        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("id", seed.canonicalId);
        out.addProperty("requestedId", rawId);
        out.addProperty("type", seed.type);
        out.addProperty("hops", hops);
        if (outageId != null) {
            out.addProperty("outageBranchId", outageId);
        }
        out.add("buses", busArray(net, busHops));
        out.add("branches", branchArray(net, busHops, hops, outageId, seed));
        out.add("generators", generatorArray(net, busHops));
        out.add("loads", loadArray(net, busHops));
        out.addProperty("source", "live-network");
        return out;
    }

    public static JsonObject contingencyContext(AclfNetwork net, QueryContext ctx, Path resultsDir,
            String stem, String monitoredBranchId, String outageBranchId, double minLoadingPct)
            throws IOException {
        if (resultsDir == null || stem == null || stem.isBlank()) {
            throw QueryException.invalid("contingency result directory and stem are required");
        }
        Path csv = resultsDir.resolve(stem + "_DF_contingency.csv");
        if (!Files.isRegularFile(csv)) {
            throw QueryException.missingResults(csv.getFileName().toString());
        }
        String monitored = blankToNull(monitoredBranchId);
        String outage = blankToNull(outageBranchId);
        if (monitored != null) {
            monitored = canonicalBranchId(net, monitored);
        }
        if (outage != null) {
            outage = canonicalBranchId(net, outage);
        }

        List<CsvRow> rows = readContingencyCsv(csv);
        ContingencyRunSummary.Lookup lookup = ContingencyRunSummary.read(resultsDir, stem, rows.size());
        String storedFingerprint = ContingencyRunSummary.readFingerprint(resultsDir, stem);
        String liveFingerprint = NetworkFingerprint.of(net);
        boolean stale = storedFingerprint == null || !storedFingerprint.equals(liveFingerprint);
        String staleReason = storedFingerprint == null
                ? "contingency sidecar has no network fingerprint"
                : (stale ? "live network fingerprint does not match the contingency sidecar" : null);

        String ratingProvider = ContingencyRunSummary.readRatingProvider(resultsDir, stem);
        if (ratingProvider == null) {
            ratingProvider = "unknown";
        }

        JsonArray matches = new JsonArray();
        for (int i = 0; i < rows.size(); i++) {
            CsvRow row = rows.get(i);
            if (row.loadingPct < minLoadingPct) {
                continue;
            }
            if (monitored != null && !monitored.equals(row.branchId)) {
                continue;
            }
            if (outage != null && !outage.equals(row.outageBranchId)) {
                continue;
            }
            JsonObject item = new JsonObject();
            item.addProperty("monitoredBranchId", row.branchId);
            item.addProperty("outageBranchId", row.outageBranchId);
            item.addProperty("postFlowMw", row.postFlowMw);
            item.addProperty("postFlowUnit", "MW");
            item.addProperty("ratingMw", row.ratingMw);
            item.addProperty("ratingUnit", "MVA");
            item.addProperty("loadingPct", row.loadingPct);
            item.addProperty("ratingProvider", ratingProvider);
            item.addProperty("analysis", "DCLF");
            item.addProperty("overloaded", row.loadingPct >= 100.0);
            item.addProperty("nearLimit", row.loadingPct >= minLoadingPct && row.loadingPct < 100.0);
            item.addProperty("sourceFile", csv.getFileName().toString());
            item.addProperty("sourceKey", row.outageBranchId + " / " + row.branchId);

            JsonObject nearby = neighborhood(net, ctx, row.branchId, MAX_HOPS, row.outageBranchId);
            item.add("nearbyGenerators", nearby.getAsJsonArray("generators"));
            matches.add(item);
        }

        JsonObject out = base(ctx);
        out.addProperty("ok", true);
        out.addProperty("minLoadingPct", minLoadingPct);
        out.addProperty("ratingProvider", ratingProvider);
        out.addProperty("analysis", "DCLF");
        out.addProperty("resultDir", resultsDir.toString());
        out.addProperty("stem", stem);
        out.addProperty("sourceFile", csv.getFileName().toString());
        out.addProperty("mayBeStale", stale);
        if (staleReason != null) {
            out.addProperty("staleReason", staleReason);
        }
        if (lookup.warning() != null) {
            out.addProperty("summaryWarning", lookup.warning());
        }
        ContingencyRunSummary summary = lookup.summary();
        out.addProperty("runSummaryAvailable", summary != null);
        if (summary != null) {
            out.addProperty("scanThresholdPct", summary.thresholdPct());
            out.addProperty("contingencies", summary.contingencies());
            out.addProperty("monitoredBranches", summary.monitoredBranches());
            out.addProperty("resultRows", summary.resultRows());
        }
        int matchCount = matches.size();
        boolean truncated = matchCount > QueryContract.MAX_ROWS;
        JsonArray returned = matches;
        if (truncated) {
            returned = new JsonArray();
            for (int i = 0; i < QueryContract.MAX_ROWS; i++) {
                returned.add(matches.get(i));
            }
        }
        out.add("rows", returned);
        out.addProperty("matchCount", matchCount);
        out.addProperty("rowCount", returned.size());
        out.addProperty("truncated", truncated);
        return out;
    }

    public static String canonicalBranchId(AclfNetwork net, String rawId) {
        AclfBranch branch = findBranch(net, rawId);
        if (branch == null) {
            throw QueryException.unknownId(rawId);
        }
        return branch.getId();
    }

    static JsonObject base(QueryContext ctx) {
        JsonObject out = new JsonObject();
        out.addProperty("case", ctx.casePath());
        out.addProperty("net", ctx.onCopy() ? "copy" : "base");
        out.addProperty("onCopy", ctx.onCopy());
        return QueryContract.stamp(out);
    }

    private static boolean storedId(AclfNetwork net, QueryContext ctx, String rawId, Resolved resolved) {
        if (rawId == null) {
            return false;
        }
        String id = rawId.trim();
        return switch (resolved.type) {
            case "StudyCase" -> isStudyCaseId(ctx.casePath(), id);
            case "Bus" -> net.getBus(id) != null;
            case "Branch" -> net.getBranch(id) != null;
            case "Substation" -> net.getSubstation(id) != null;
            case "Generator", "Load", "NBNode", "NBSwitch" -> id.equals(resolved.canonicalId)
                    || id.equals(resolved.fields.has("name") ? resolved.fields.get("name").getAsString() : "");
            default -> id.equals(resolved.canonicalId);
        };
    }

    private static Resolved resolveTyped(AclfNetwork net, QueryContext ctx, String entityType, String rawId) {
        if (entityType == null || entityType.isBlank()) {
            throw QueryException.invalid("entityType is required; use one of " + String.join(", ", ENTITY_TYPES));
        }
        String type = entityType.trim();
        if (!ENTITY_TYPES.contains(type)) {
            throw QueryException.invalid("unsupported entityType: " + entityType
                    + "; use one of " + String.join(", ", ENTITY_TYPES));
        }
        Resolved resolved = resolveAs(net, ctx, type, requireId(rawId));
        if (resolved == null) {
            throw new QueryException(QueryContract.UNKNOWN_ID, "unknown ID: " + rawId + " for " + type);
        }
        return resolved;
    }

    private static Resolved resolve(AclfNetwork net, QueryContext ctx, String rawId) {
        String id = requireId(rawId);
        for (String type : ENTITY_TYPES) {
            Resolved resolved = resolveAs(net, ctx, type, id);
            if (resolved != null) {
                return resolved;
            }
        }
        throw QueryException.unknownId(rawId);
    }

    private static String requireId(String rawId) {
        if (rawId == null || rawId.isBlank()) {
            throw QueryException.invalid("id is required");
        }
        return rawId.trim();
    }

    /** Looks up {@code id} among objects of one type only; null when that type has no match. */
    private static Resolved resolveAs(AclfNetwork net, QueryContext ctx, String type, String id) {
        switch (type) {
            case "StudyCase" -> {
                if (!isStudyCaseId(ctx.casePath(), id)) {
                    return null;
                }
                JsonObject fields = new JsonObject();
                fields.addProperty("path", ctx.casePath());
                fields.addProperty("onCopy", ctx.onCopy());
                fields.addProperty("solved", net.isLfConverged());
                fields.addProperty("activeBusCount", net.getNoActiveBus());
                fields.addProperty("activeBranchCount", net.getNoActiveBranch());
                return new Resolved("StudyCase", ctx.casePath(), fields);
            }
            case "Bus" -> {
                AclfBus bus = net.getBus(id);
                return bus == null ? null : new Resolved("Bus", bus.getId(), busFields(bus));
            }
            case "Branch" -> {
                AclfBranch branch = findBranch(net, id);
                return branch == null ? null : new Resolved("Branch", branch.getId(), branchFields(branch));
            }
            case "Substation" -> {
                Substation substation = findSubstation(net, id);
                return substation == null ? null
                        : new Resolved("Substation", substation.getId(), substationFields(substation));
            }
            case "Generator" -> {
                AclfGen gen = net.createAclfGenUIDLookupTable(false).get(id);
                if (gen == null) {
                    gen = findGenByName(net, id);
                }
                if (gen == null) {
                    return null;
                }
                String genId = gen.getName() != null && !gen.getName().isBlank() ? gen.getName() : gen.getId();
                return new Resolved("Generator", genId, genFields(gen, genId));
            }
            case "Load" -> {
                AclfLoad load = net.createAclfLoadUIDLookupTable(false).get(id);
                if (load == null) {
                    load = findLoadByName(net, id);
                }
                if (load == null) {
                    return null;
                }
                String loadId = load.getName() != null && !load.getName().isBlank() ? load.getName() : load.getId();
                return new Resolved("Load", loadId, loadFields(load, loadId));
            }
            case "NBNode" -> {
                NBNode node = findNode(net, id);
                return node == null ? null : new Resolved("NBNode", node.getId(), nodeFields(node));
            }
            case "NBSwitch" -> {
                NBSwitch sw = findSwitch(net, id);
                return sw == null ? null : new Resolved("NBSwitch", sw.getId(), switchFields(sw));
            }
            default -> throw QueryException.invalid("unsupported entityType: " + type);
        }
    }

    private static boolean isStudyCaseId(String casePath, String id) {
        if (casePath == null) {
            return false;
        }
        if (id.equals(casePath) || "StudyCase".equals(id)) {
            return true;
        }
        Path path = Path.of(casePath);
        return id.equals(path.getFileName().toString());
    }

    private static AclfBranch findBranch(AclfNetwork net, String rawId) {
        AclfBranch exact = net.getBranch(rawId);
        if (exact != null) {
            return exact;
        }
        Matcher matcher = BRANCH_ID.matcher(rawId);
        if (!matcher.matches()) {
            return null;
        }
        return net.getBranch(matcher.group(2), matcher.group(1), matcher.group(3));
    }

    private static AclfGen findGenByName(AclfNetwork net, String id) {
        for (AclfGen gen : net.createAclfGenUIDLookupTable(false).values()) {
            if (id.equals(gen.getName()) || id.equals(gen.getId())) {
                return gen;
            }
        }
        return null;
    }

    private static AclfLoad findLoadByName(AclfNetwork net, String id) {
        for (AclfLoad load : net.createAclfLoadUIDLookupTable(false).values()) {
            if (id.equals(load.getName()) || id.equals(load.getId())) {
                return load;
            }
        }
        return null;
    }

    private static JsonObject busFields(AclfBus bus) {
        JsonObject fields = new JsonObject();
        fields.addProperty("number", bus.getNumber());
        fields.addProperty("name", bus.getName());
        fields.addProperty("nomVoltV", bus.getBaseVoltage());
        fields.addProperty("nomVoltUnit", "V");
        fields.addProperty("inService", bus.isActive());
        fields.addProperty("voltageMagPu", bus.getVoltageMag());
        fields.addProperty("voltageMagUnit", "pu");
        LimitType vLimit = bus.getVLimit();
        if (usableVoltageLimit(vLimit)) {
            fields.addProperty("vMinPu", vLimit.getMin());
            fields.addProperty("vMaxPu", vLimit.getMax());
            fields.addProperty("vLimitUnit", "pu");
        }
        if (bus.getSubstation() != null) {
            fields.addProperty("substationId", bus.getSubstation().getId());
        }
        if (bus.getArea() != null) {
            fields.addProperty("areaNum", bus.getArea().getNumber());
            fields.addProperty("areaName", bus.getArea().getName());
        }
        if (bus.getZone() != null) {
            fields.addProperty("zoneNum", bus.getZone().getNumber());
            fields.addProperty("zoneName", bus.getZone().getName());
        }
        fields.addProperty("busType", busType(bus));
        finite(fields, "voltageAngDeg", Math.toDegrees(bus.getVoltageAng()));
        return fields;
    }

    static String busType(AclfBus bus) {
        return bus.isSwing() ? "Swing" : (bus.isGenPV() ? "PV" : "PQ");
    }

    /** Gson refuses NaN and Infinity, which a diverged or unsolved network can hold. */
    static void finite(JsonObject out, String key, double value) {
        if (Double.isFinite(value)) {
            out.addProperty(key, value);
        }
    }

    static boolean usableVoltageLimit(LimitType limit) {
        return limit != null && limit.getMax() > limit.getMin() && limit.getMax() > 0.0;
    }

    private static JsonObject branchFields(AclfBranch branch) {
        JsonObject fields = new JsonObject();
        fields.addProperty("from", branch.getFromBusId());
        fields.addProperty("to", branch.getToBusId());
        fields.addProperty("circuit", branch.getCircuitNumber());
        fields.addProperty("inService", branch.isActive());
        fields.addProperty("isXfmr", branch.isXfr());
        fields.addProperty("rateAMva", branch.getRatingMvaA());
        fields.addProperty("rateBMva", branch.getRatingMvaB());
        fields.addProperty("ratingUnit", "MVA");
        Complex z = branch.getZ();
        if (z != null) {
            finite(fields, "rPu", z.getReal());
            finite(fields, "xPu", z.getImaginary());
        }
        if (branch.isActive() && branch.getNetwork() instanceof BaseAclfNetwork<?, ?> net && net.isLfConverged()) {
            Complex flow = branch.powerFrom2To();
            finite(fields, "pFromPu", flow.getReal());
            finite(fields, "qFromPu", flow.getImaginary());
            if (branch.getRatingMvaA() > 0.0) {
                finite(fields, "loadingPct", flow.abs() * net.getBaseMva() / branch.getRatingMvaA() * 100.0);
            }
        }
        return fields;
    }

    private static JsonObject genFields(AclfGen gen, String genId) {
        JsonObject fields = new JsonObject();
        fields.addProperty("id", genId);
        AclfBus bus = (AclfBus) gen.getParentBus();
        fields.addProperty("bus", bus.getId());
        fields.addProperty("inService", gen.isActive());
        LimitType limit = gen.getPGenLimit();
        if (limit != null) {
            fields.addProperty("pMinPu", limit.getMin());
            fields.addProperty("pMaxPu", limit.getMax());
            fields.addProperty("pLimitUnit", "pu");
        }
        fields.addProperty("pGenPu", gen.getGen().getReal());
        fields.addProperty("pGenUnit", "pu");
        finite(fields, "qGenPu", gen.getGen().getImaginary());
        LimitType qLimit = gen.getQGenLimit();
        if (qLimit != null) {
            finite(fields, "qMinPu", qLimit.getMin());
            finite(fields, "qMaxPu", qLimit.getMax());
        }
        finite(fields, "vSchedPu", gen.getDesiredVoltMag());
        return fields;
    }

    private static JsonObject loadFields(AclfLoad load, String loadId) {
        JsonObject fields = new JsonObject();
        fields.addProperty("id", loadId);
        AclfBus bus = (AclfBus) load.getParentBus();
        fields.addProperty("bus", bus.getId());
        fields.addProperty("inService", load.isActive());
        fields.addProperty("pPu", load.getLoadCP().getReal());
        fields.addProperty("qPu", load.getLoadCP().getImaginary());
        fields.addProperty("pqUnit", "pu");
        if (bus.getLoadCode() != null) {
            fields.addProperty("loadCode", bus.getLoadCode().toString());
        }
        if (load.isActive() && bus.isActive()) {
            Complex served = load.getLoad(bus.getVoltageMag());
            finite(fields, "pServedPu", served.getReal());
            finite(fields, "qServedPu", served.getImaginary());
        }
        return fields;
    }

    private static Set<String> seedBusIds(AclfNetwork net, Resolved seed) {
        Set<String> seeds = new HashSet<>();
        switch (seed.type) {
            case "Bus" -> seeds.add(seed.canonicalId);
            case "Branch" -> {
                AclfBranch branch = net.getBranch(seed.canonicalId);
                seeds.add(branch.getFromBusId());
                seeds.add(branch.getToBusId());
            }
            case "Generator" -> seeds.add(seed.fields.get("bus").getAsString());
            case "Load" -> seeds.add(seed.fields.get("bus").getAsString());
            case "Substation" -> {
                Substation substation = net.getSubstation(seed.canonicalId);
                if (substation != null) {
                    for (AclfBus bus : net.getBusList()) {
                        if (bus.getSubstation() != null && seed.canonicalId.equals(bus.getSubstation().getId())) {
                            seeds.add(bus.getId());
                        }
                    }
                }
            }
            case "NBNode" -> {
                if (seed.fields.has("bus")) {
                    seeds.add(seed.fields.get("bus").getAsString());
                }
            }
            default -> throw QueryException.invalid(
                    "neighborhood is defined for a bus, branch, generator, load, substation, or node");
        }
        return seeds;
    }

    private static Map<String, Integer> walk(AclfNetwork net, Set<String> seeds, int hops,
            String outageId) {
        Map<String, Integer> busHops = new LinkedHashMap<>();
        ArrayDeque<String> queue = new ArrayDeque<>();
        for (String seed : seeds) {
            busHops.put(seed, 0);
            queue.add(seed);
        }
        while (!queue.isEmpty()) {
            String busId = queue.removeFirst();
            int hop = busHops.get(busId);
            if (hop >= hops) {
                continue;
            }
            AclfBus bus = net.getBus(busId);
            if (bus == null) {
                continue;
            }
            for (Branch connected : bus.getBranchList()) {
                if (!(connected instanceof AclfBranch branch) || !branch.isActive()) {
                    continue;
                }
                if (outageId != null && outageId.equals(branch.getId())) {
                    continue;
                }
                String other = busId.equals(branch.getFromBusId())
                        ? branch.getToBusId()
                        : branch.getFromBusId();
                if (!busHops.containsKey(other)) {
                    busHops.put(other, hop + 1);
                    queue.add(other);
                }
            }
        }
        return busHops;
    }

    private static JsonArray busArray(AclfNetwork net, Map<String, Integer> busHops) {
        JsonArray array = new JsonArray();
        for (Map.Entry<String, Integer> entry : busHops.entrySet()) {
            AclfBus bus = net.getBus(entry.getKey());
            JsonObject row = new JsonObject();
            row.addProperty("id", bus.getId());
            row.addProperty("hops", entry.getValue());
            row.addProperty("nomVoltV", bus.getBaseVoltage());
            array.add(row);
        }
        return array;
    }

    private static JsonArray branchArray(AclfNetwork net, Map<String, Integer> busHops, int hops,
            String outageId, Resolved seed) {
        JsonArray array = new JsonArray();
        for (AclfBranch branch : net.getBranchList()) {
            if (!branch.isActive()) {
                continue;
            }
            if (outageId != null && outageId.equals(branch.getId())) {
                continue;
            }
            Integer fromHop = busHops.get(branch.getFromBusId());
            Integer toHop = busHops.get(branch.getToBusId());
            if (fromHop == null || toHop == null) {
                continue;
            }
            int minHop = Math.min(fromHop, toHop);
            boolean seedBranch = "Branch".equals(seed.type) && seed.canonicalId.equals(branch.getId());
            if (hops == 0 && !seedBranch) {
                continue;
            }
            if (hops > 0 && minHop >= hops && !seedBranch) {
                continue;
            }
            JsonObject row = new JsonObject();
            row.addProperty("id", branch.getId());
            row.addProperty("from", branch.getFromBusId());
            row.addProperty("to", branch.getToBusId());
            row.addProperty("hops", minHop);
            row.addProperty("isXfmr", branch.isXfr());
            array.add(row);
        }
        return array;
    }

    private static JsonArray generatorArray(AclfNetwork net, Map<String, Integer> busHops) {
        JsonArray array = new JsonArray();
        for (Map.Entry<String, AclfGen> entry : net.createAclfGenUIDLookupTable(true).entrySet()) {
            AclfGen gen = entry.getValue();
            AclfBus bus = (AclfBus) gen.getParentBus();
            Integer hop = busHops.get(bus.getId());
            if (hop == null) {
                continue;
            }
            String genId = gen.getName() != null && !gen.getName().isBlank() ? gen.getName() : entry.getKey();
            JsonObject row = genFields(gen, genId);
            row.addProperty("hops", hop);
            array.add(row);
        }
        return array;
    }

    private static JsonArray loadArray(AclfNetwork net, Map<String, Integer> busHops) {
        JsonArray array = new JsonArray();
        for (Map.Entry<String, AclfLoad> entry : net.createAclfLoadUIDLookupTable(true).entrySet()) {
            AclfLoad load = entry.getValue();
            AclfBus bus = (AclfBus) load.getParentBus();
            Integer hop = busHops.get(bus.getId());
            if (hop == null) {
                continue;
            }
            String loadId = load.getName() != null && !load.getName().isBlank() ? load.getName() : entry.getKey();
            JsonObject row = loadFields(load, loadId);
            row.addProperty("hops", hop);
            array.add(row);
        }
        return array;
    }

    private static List<CsvRow> readContingencyCsv(Path csv) throws IOException {
        List<String> lines = Files.readAllLines(csv, StandardCharsets.UTF_8);
        List<CsvRow> rows = new ArrayList<>();
        if (lines.isEmpty()) {
            return rows;
        }
        Map<String, Integer> index = headerIndex(lines.get(0));
        for (int i = 1; i < lines.size(); i++) {
            String line = lines.get(i).trim();
            if (line.isEmpty()) {
                continue;
            }
            String[] cols = line.split(",", -1);
            rows.add(new CsvRow(
                    cols[index.get("BranchID")],
                    cols[index.get("OutageBranchId")],
                    Double.parseDouble(cols[index.get("PostFlowMW")]),
                    Double.parseDouble(cols[index.get("LineRatingMW")]),
                    Double.parseDouble(cols[index.get("LoadingPercent")])));
        }
        return rows;
    }

    private static Map<String, Integer> headerIndex(String header) {
        String[] cols = header.split(",", -1);
        Map<String, Integer> index = new HashMap<>();
        for (int i = 0; i < cols.length; i++) {
            index.put(cols[i].trim(), i);
        }
        for (String required : List.of("BranchID", "OutageBranchId", "PostFlowMW",
                "LineRatingMW", "LoadingPercent")) {
            if (!index.containsKey(required)) {
                throw QueryException.invalid("contingency CSV is missing column " + required);
            }
        }
        return index;
    }

    static Substation findSubstation(AclfNetwork net, String rawId) {
        if (rawId == null || rawId.isBlank() || net.getSubstationMap() == null) {
            return null;
        }
        Substation exact = net.getSubstation(rawId);
        if (exact != null) {
            return exact;
        }
        Substation named = null;
        for (Substation substation : net.getSubstationMap().values()) {
            if (rawId.equals(substation.getName())) {
                if (named != null) {
                    throw QueryException.ambiguousId(rawId);
                }
                named = substation;
            }
        }
        return named;
    }

    private static NBNode findNode(AclfNetwork net, String rawId) {
        NBNode named = null;
        if (net.getSubstationMap() == null) {
            return null;
        }
        for (Substation substation : net.getSubstationMap().values()) {
            for (NBNode node : substation.getNbNodeList()) {
                if (rawId.equals(node.getId())) {
                    return node;
                }
                if (rawId.equals(node.getName())) {
                    if (named != null) {
                        throw QueryException.ambiguousId(rawId);
                    }
                    named = node;
                }
            }
        }
        return named;
    }

    private static NBSwitch findSwitch(AclfNetwork net, String rawId) {
        NBSwitch named = null;
        if (net.getSubstationMap() == null) {
            return null;
        }
        for (Substation substation : net.getSubstationMap().values()) {
            for (NBSwitch sw : substation.getNbSwitchList()) {
                if (rawId.equals(sw.getId())) {
                    return sw;
                }
                if (rawId.equals(sw.getName())) {
                    if (named != null) {
                        throw QueryException.ambiguousId(rawId);
                    }
                    named = sw;
                }
            }
        }
        return named;
    }

    static JsonObject substationFields(Substation substation) {
        JsonObject fields = new JsonObject();
        fields.addProperty("name", substation.getName());
        fields.addProperty("nodeCount", substation.getNbNodeList().size());
        fields.addProperty("switchCount", substation.getNbSwitchList().size());
        fields.addProperty("equipCount", substation.getNbEquipConnectList().size());
        return fields;
    }

    static JsonObject nodeFields(NBNode node) {
        JsonObject fields = new JsonObject();
        fields.addProperty("name", node.getName());
        if (node.getSubstation() != null) {
            fields.addProperty("substationId", node.getSubstation().getId());
        }
        if (node.getBus() != null) {
            fields.addProperty("bus", node.getBus().getId());
        }
        fields.addProperty("voltageMagPu", node.getVoltageMag());
        fields.addProperty("voltageMagUnit", "pu");
        return fields;
    }

    static JsonObject switchFields(NBSwitch sw) {
        JsonObject fields = new JsonObject();
        fields.addProperty("name", sw.getName());
        if (sw.getSubstation() != null) {
            fields.addProperty("substationId", sw.getSubstation().getId());
        }
        fields.addProperty("switchType", sw.getSwitchType() == null ? "unknown" : sw.getSwitchType().getName());
        fields.addProperty("closed", sw.getCurrentStatus() == 1);
        fields.addProperty("normalClosed", sw.getNormalStatus() == 1);
        if (sw.getFromNBNode() != null) {
            fields.addProperty("fromNodeId", sw.getFromNBNode().getId());
        }
        if (sw.getToNBNode() != null) {
            fields.addProperty("toNodeId", sw.getToNBNode().getId());
        }
        return fields;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    public record QueryContext(String casePath, boolean onCopy) {
    }

    private record Resolved(String type, String canonicalId, JsonObject fields) {
    }

    private record CsvRow(String branchId, String outageBranchId, double postFlowMw,
            double ratingMw, double loadingPct) {
    }
}
