package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.input.PsseFileAdapter;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.runner.ContingencyRunner;
import org.interpss.agent.runner.GvyScriptRunner;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.interpss.core.DclfAlgoObjectFactory;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfNetwork;
import com.interpss.core.algo.dclf.ContingencyAnalysisAlgorithm;
import com.interpss.core.algo.dclf.DclfMethod;

class StudyQueryTest {

    @TempDir
    Path tempDir;

    @Test
    void lowVoltageFixtureFlagsBus14AndReportsDvdq() throws Exception {
        JsonObject expected = readJson("cases/ieee14_lowvolt/expected_answers.json");
        AclfNetwork net = loadLowVolt();
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext("ieee14_lowvolt", false);

        JsonObject listed = StudyQuery.voltageContext(net, ctx, null, "nerc_p0", null, null);
        Set<String> outside = new HashSet<>();
        JsonArray rows = listed.getAsJsonArray("busesOutsideBand");
        for (int i = 0; i < rows.size(); i++) {
            outside.add(rows.get(i).getAsJsonObject().get("id").getAsString());
        }
        assertThat(outside).contains("Bus1", "Bus14");

        JsonObject bus14 = StudyQuery.voltageContext(net, ctx, "Bus14", "case", null, null)
                .getAsJsonObject("bus");
        assertThat(bus14.get("voltageMagPu").getAsDouble())
                .isCloseTo(expected.getAsJsonObject("bus14").get("voltageMagPu").getAsDouble(), within(1e-5));
        assertThat(bus14.get("insideBand").getAsBoolean()).isFalse();
        assertThat(bus14.get("belowMin").getAsBoolean()).isTrue();
        assertThat(bus14.get("vMinPu").getAsDouble()).isEqualTo(0.95);
        assertThat(bus14.get("voltageUnit").getAsString()).isEqualTo("pu");

        JsonObject sen = StudyQuery.sensitivity(net, ctx, "QVOLTAGE", "Bus14", "Bus14", null);
        assertThat(sen.get("value").getAsDouble())
                .isCloseTo(expected.getAsJsonObject("bus14").get("dvdq").getAsDouble(), within(1e-5));
        assertThat(sen.get("unit").getAsString()).isEqualTo("pu/pu");
        assertThat(sen.get("analysis").getAsString()).isEqualTo("Bprime");
    }

    @Test
    void voltageQueryRequiresASolvedNetwork() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee14_lowvolt/ieee14.ieee");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);
        assertThatThrownBy(() -> StudyQuery.voltageContext(net, ctx, "Bus14", "nerc_p0", null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not converged");
    }

    @Test
    void ieee39RedispatchContextListsHighCgsfGeneratorsWithHeadroom() throws Exception {
        JsonObject expected = readJson("cases/ieee39/expected_phase2_answers.json")
                .getAsJsonObject("redispatchExample");
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee39/ieee39.ieee");
        Path script = AgentTestSupport.copyResourceToTemp("cases/ieee39/scripts/ieee39_limit_setup.gvy");
        Path aclfConfig = AgentTestSupport.copyResourceToTemp("cases/ieee39/config/aclf_run.json");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        GvyScriptRunner.runOnNet(net, script);
        Path resultsDir = tempDir.resolve("ieee39-result");
        Files.createDirectories(resultsDir);
        AclfRunner.runOnNet(net, aclfConfig.toString(), resultsDir, "ieee39");
        CaRunConfig config = CaRunConfig.fromJson(
                Files.readString(AgentTestSupport.resourcePath("cases/ieee39/config/ca_run.json")),
                "IEEE 39 fixture");
        ContingencyRunner.runOnNet(net, resultsDir, "ieee39", null, null, config);
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);

        JsonObject sen = StudyQuery.sensitivity(net, ctx, "PTDF", "Bus39-G1", "Bus8->Bus5(1)", null);
        assertThat(sen.get("value").getAsDouble()).isCloseTo(expected.get("bus39Ptdf").getAsDouble(), within(1e-5));
        assertThat(sen.get("analysis").getAsString()).isEqualTo("DCLF");

        JsonObject context = StudyQuery.redispatchContext(net, ctx, resultsDir, "ieee39",
                expected.get("monitoredBranchId").getAsString(),
                expected.get("outageBranchId").getAsString(),
                100.0, StudyQuery.DEFAULT_CGSF_THRESHOLD);
        assertThat(context.get("rowCount").getAsInt()).isEqualTo(1);
        assertThat(context.get("sensitivity").getAsString()).isEqualTo("CGSF");
        assertThat(context.get("cgsfThreshold").getAsDouble()).isEqualTo(0.05);
        JsonObject row = context.getAsJsonArray("rows").get(0).getAsJsonObject();
        assertThat(row.has("nearbyGenerators")).isFalse();
        JsonObject bus39 = null;
        JsonArray high = row.getAsJsonObject("highCgsfGenerators").getAsJsonArray("rows");
        for (int i = 0; i < high.size(); i++) {
            JsonObject gen = high.get(i).getAsJsonObject();
            assertThat(Math.abs(gen.get("cgsf").getAsDouble())).isGreaterThan(0.05);
            assertThat(gen.has("downHeadroomPu")).isTrue();
            if ("Bus39-G1".equals(gen.get("id").getAsString())) {
                bus39 = gen;
            }
        }
        assertThat(bus39).isNotNull();
        assertThat(bus39.get("swing").getAsBoolean()).isFalse();
        assertThat(bus39.has("ptdf")).isFalse();
        assertThat(bus39.get("cgsf").getAsDouble()).isCloseTo(StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39",
                expected.get("monitoredBranchId").getAsString(), null, null, null,
                expected.get("outageBranchId").getAsString()).get("value").getAsDouble(), within(1e-9));
        assertThat(bus39.get("pMaxPu").getAsDouble()).isEqualTo(expected.get("bus39PmaxPu").getAsDouble());
        assertThat(bus39.get("upHeadroomPu").getAsDouble()).isCloseTo(0.0, within(1e-3));
        assertThat(context.get("mayBeStale").getAsBoolean()).isFalse();

        JsonObject withCgsf = StudyQuery.contingencyContextWithCgsf(net, ctx, resultsDir, "ieee39",
                null, null, 100.0, StudyQuery.DEFAULT_CGSF_THRESHOLD);
        assertThat(withCgsf.get("cgsfThreshold").getAsDouble()).isEqualTo(0.05);
        JsonArray caRows = withCgsf.getAsJsonArray("rows");
        assertThat(caRows.size()).isPositive();
        boolean sawNegativeFlow = false;
        for (int i = 0; i < caRows.size(); i++) {
            JsonObject caRow = caRows.get(i).getAsJsonObject();
            assertThat(caRow.has("nearbyGenerators")).isFalse();
            String monitor = caRow.get("monitoredBranchId").getAsString();
            String outage = caRow.get("outageBranchId").getAsString();
            double postFlow = caRow.get("postFlowMw").getAsDouble();
            sawNegativeFlow |= postFlow < 0.0;
            Map<String, Double> qualifying = new HashMap<>();
            for (AclfGen gen : net.createAclfGenUIDLookupTable(true).values()) {
                double value = StudyQuery.sensitivity(net, ctx, "CGSF", gen.getParentBus().getId(), monitor,
                        null, null, null, outage).get("value").getAsDouble();
                if (Math.abs(value) > 0.05) {
                    qualifying.put(gen.getName(), value);
                }
            }
            JsonObject list = caRow.getAsJsonObject("highCgsfGenerators");
            JsonArray listed = list.getAsJsonArray("rows");
            assertThat(list.get("count").getAsInt()).isEqualTo(qualifying.size());
            assertThat(listed.size()).isEqualTo(qualifying.size()).isPositive();
            double previous = Double.POSITIVE_INFINITY;
            for (int g = 0; g < listed.size(); g++) {
                JsonObject gen = listed.get(g).getAsJsonObject();
                double value = gen.get("cgsf").getAsDouble();
                assertThat(Math.abs(value)).isGreaterThan(0.05).isLessThanOrEqualTo(previous);
                previous = Math.abs(value);
                assertThat(value).isCloseTo(qualifying.get(gen.get("id").getAsString()), within(1e-9));
                assertThat(gen.get("loadingFactor").getAsDouble())
                        .isCloseTo(Math.signum(postFlow) * value, within(1e-12));
            }
        }
        assertThat(sawNegativeFlow).isTrue();

        JsonObject stricter = StudyQuery.contingencyContextWithCgsf(net, ctx, resultsDir, "ieee39",
                null, null, 100.0, 0.2);
        assertThat(stricter.get("cgsfThreshold").getAsDouble()).isEqualTo(0.2);
        for (int i = 0; i < caRows.size(); i++) {
            int wanted = 0;
            for (JsonElement gen : caRows.get(i).getAsJsonObject().getAsJsonObject("highCgsfGenerators")
                    .getAsJsonArray("rows")) {
                if (Math.abs(gen.getAsJsonObject().get("cgsf").getAsDouble()) > 0.2) {
                    wanted++;
                }
            }
            assertThat(stricter.getAsJsonArray("rows").get(i).getAsJsonObject()
                    .getAsJsonObject("highCgsfGenerators").get("count").getAsInt()).isEqualTo(wanted);
        }
        assertInvalid(() -> StudyQuery.contingencyContextWithCgsf(net, ctx, resultsDir, "ieee39",
                null, null, 100.0, -0.1));

        String staleOutage = expected.get("outageBranchId").getAsString();
        net.getBranch(staleOutage).setStatus(false);
        JsonObject stale = StudyQuery.contingencyContextWithCgsf(net, ctx, resultsDir, "ieee39",
                null, staleOutage, 100.0, StudyQuery.DEFAULT_CGSF_THRESHOLD).getAsJsonArray("rows").get(0).getAsJsonObject();
        assertThat(stale.get("cgsfError").getAsString()).contains("out of service");
    }

    @Test
    void cgsfMatchesTheShiftFactorAfterTheOutageIsApplied() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee39/ieee39.ieee");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);
        String monitor = "Bus8->Bus5(1)";
        String outage = "Bus7->Bus6(1)";
        String before = NetworkFingerprint.of(net);
        double voltageBefore = net.getBus("Bus39").getVoltageMag();

        JsonObject cgsf = StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, null, null, null, outage);
        double value = cgsf.get("value").getAsDouble();
        assertThat(cgsf.get("type").getAsString()).isEqualTo("CGSF");
        assertThat(cgsf.get("analysis").getAsString()).isEqualTo("DCLF");
        assertThat(cgsf.get("outageBranchId").getAsString()).isEqualTo(outage);
        assertThat(value).isCloseTo(combined(cgsf), within(1e-9));
        assertThat(NetworkFingerprint.of(net)).isEqualTo(before);
        assertThat(net.getBranch(outage).isActive()).isTrue();
        assertThat(net.getBus("Bus39").getVoltageMag()).isEqualTo(voltageBefore);

        AclfNetwork opened = IeeeFileAdapter.createAclfNet(caseFile.toString());
        opened.getBranch(outage).setStatus(false);
        ContingencyAnalysisAlgorithm algo = DclfAlgoObjectFactory.createContingencyAnalysisAlgorithm(opened);
        assertThat(algo.calculateDclf(DclfMethod.INC_LOSS)).isTrue();
        assertThat(value).isCloseTo(algo.calGenShiftFactor("Bus39", opened.getBranch(monitor)), within(1e-6));

        JsonObject reversed = StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", "Bus5->Bus8(1)", null,
                null, null, "Bus6->Bus7(1)");
        assertThat(reversed.get("monitorBranchId").getAsString()).isEqualTo(monitor);
        assertThat(reversed.get("outageBranchId").getAsString()).isEqualTo(outage);
        assertThat(reversed.get("value").getAsDouble()).isCloseTo(value, within(1e-9));

        double withdrawn = StudyQuery.sensitivity(net, ctx, "CGSF", "Bus30", monitor, null, null, null, outage)
                .get("value").getAsDouble();
        JsonObject transfer = StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, "Bus30",
                null, null, outage);
        assertThat(transfer.get("withdrawBusId").getAsString()).isEqualTo("Bus30");
        assertThat(transfer.get("value").getAsDouble()).isCloseTo(value - withdrawn, within(1e-9));
        assertThat(transfer.get("value").getAsDouble()).isCloseTo(combined(transfer), within(1e-9));
    }

    @Test
    void cgsfRejectsInvalidArguments() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee39/ieee39.ieee");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);
        String monitor = "Bus8->Bus5(1)";
        String outage = "Bus7->Bus6(1)";

        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, null));
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "PTDF", "Bus39", monitor, null,
                null, null, outage));
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, null,
                null, null, "Bus5->Bus8(1)"));
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, null,
                0.95, 1.05, outage));

        net.getBranch(outage).setStatus(false);
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, null,
                null, null, outage));
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", outage, null,
                null, null, monitor));
        net.getBranch(outage).setStatus(true);

        net.getBus("Bus30").setStatus(false);
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus30", monitor, null,
                null, null, outage));
        assertInvalid(() -> StudyQuery.sensitivity(net, ctx, "CGSF", "Bus39", monitor, "Bus30",
                null, null, outage));
    }

    private static double combined(JsonObject cgsf) {
        return cgsf.get("gsfMonitor").getAsDouble()
                + cgsf.get("gsfOutage").getAsDouble() * cgsf.get("lodf").getAsDouble();
    }

    private static void assertInvalid(ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(QueryException.class,
                e -> assertThat(e.code()).isEqualTo(QueryContract.INVALID_ARGUMENT));
    }

    @Test
    void nodeBreakerFixtureReturnsStationConnectivity() throws Exception {
        JsonObject expected = readJson("cases/psse/nbreaker/expected_answers.json");
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/psse/nbreaker/ieee14_nodebreaker.raw");
        AclfNetwork net = PsseFileAdapter.createAclfNet(caseFile.toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);

        JsonObject listed = StudyQuery.substation(net, ctx, null);
        assertThat(listed.get("substationCount").getAsInt())
                .isEqualTo(expected.get("substationCount").getAsInt());

        JsonObject station = StudyQuery.substation(net, ctx, "STATION 1");
        JsonObject want = expected.getAsJsonObject("station1");
        assertThat(station.get("id").getAsString()).isEqualTo(want.get("id").getAsString());
        assertThat(station.getAsJsonObject("fields").get("name").getAsString()).isEqualTo(want.get("name").getAsString());
        assertThat(station.getAsJsonArray("nodes").size()).isEqualTo(want.get("nodeCount").getAsInt());
        assertThat(station.getAsJsonArray("switches").size()).isEqualTo(want.get("switchCount").getAsInt());
        assertThat(station.getAsJsonArray("equipment").size()).isEqualTo(want.get("equipCount").getAsInt());
        assertThat(station.getAsJsonArray("buses").toString()).contains(want.get("bus").getAsString());

        boolean sawBusBar = false;
        JsonArray switches = station.getAsJsonArray("switches");
        for (int i = 0; i < switches.size(); i++) {
            JsonObject sw = switches.get(i).getAsJsonObject();
            if (want.get("busBarSwitch").getAsString().equals(sw.get("name").getAsString())) {
                sawBusBar = true;
                assertThat(sw.get("closed").getAsBoolean()).isEqualTo(want.get("busBarClosed").getAsBoolean());
            }
        }
        assertThat(sawBusBar).isTrue();

        JsonObject entity = NetworkQuery.entity(net, ctx, "Substation", "1");
        assertThat(entity.get("type").getAsString()).isEqualTo("Substation");
        assertThat(entity.get("id").getAsString()).isEqualTo("1");

        String nodeId = station.getAsJsonArray("nodes").get(0).getAsJsonObject().get("id").getAsString();
        assertThat(NetworkQuery.entity(net, ctx, "NBNode", nodeId).get("type").getAsString()).isEqualTo("NBNode");
        String switchId = switches.get(0).getAsJsonObject().get("id").getAsString();
        assertThat(NetworkQuery.entity(net, ctx, "NBSwitch", switchId).get("type").getAsString()).isEqualTo("NBSwitch");
        assertThat(NetworkQuery.entityIds(net, ctx, "Substation", "STATION 1", 10).toString())
                .contains("\"id\":\"1\"");
        assertThat(NetworkQuery.entityIds(net, ctx, "NBNode", nodeId, 10).toString()).contains(nodeId);
        assertThat(NetworkQuery.entityIds(net, ctx, "NBSwitch", switchId, 10).toString()).contains(switchId);
    }

    @Test
    void busBranchNetworkHasNoSubstationQuery() throws Exception {
        AclfNetwork net = IeeeFileAdapter.createAclfNet(
                AgentTestSupport.copyResourceToTemp("cases/ieee14/ieee14.ieee").toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext("ieee14", false);
        assertThatThrownBy(() -> StudyQuery.substation(net, ctx, "1"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("node-breaker");
    }

    private AclfNetwork loadLowVolt() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee14_lowvolt/ieee14.ieee");
        Path script = AgentTestSupport.copyResourceToTemp("cases/ieee14_lowvolt/scripts/ieee14_vlimit_setup.gvy");
        Path aclfConfig = AgentTestSupport.copyResourceToTemp("cases/ieee14_lowvolt/config/aclf_run.json");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        GvyScriptRunner.runOnNet(net, script);
        Path resultsDir = tempDir.resolve("lowvolt-result");
        Files.createDirectories(resultsDir);
        AclfRunner.runOnNet(net, aclfConfig.toString(), resultsDir, "ieee14");
        return net;
    }

    private static JsonObject readJson(String resource) throws Exception {
        return JsonParser.parseString(Files.readString(AgentTestSupport.resourcePath(resource))).getAsJsonObject();
    }
}
