package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;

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
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.interpss.core.aclf.AclfNetwork;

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
    void ieee39RedispatchContextAddsPtdfAndHeadroom() throws Exception {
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

        JsonObject sen = StudyQuery.sensitivity(net, ctx, "BRANCH_FLOW", "Bus39-G1", "Bus8->Bus5(1)", null);
        assertThat(sen.get("value").getAsDouble()).isCloseTo(expected.get("bus39Ptdf").getAsDouble(), within(1e-5));
        assertThat(sen.get("analysis").getAsString()).isEqualTo("DCLF");

        JsonObject context = StudyQuery.redispatchContext(net, ctx, resultsDir, "ieee39",
                expected.get("monitoredBranchId").getAsString(),
                expected.get("outageBranchId").getAsString(),
                100.0);
        assertThat(context.get("rowCount").getAsInt()).isEqualTo(1);
        JsonObject row = context.getAsJsonArray("rows").get(0).getAsJsonObject();
        Set<String> gens = new HashSet<>();
        JsonObject bus39 = null;
        JsonObject bus31 = null;
        JsonArray nearby = row.getAsJsonArray("nearbyGenerators");
        for (int i = 0; i < nearby.size(); i++) {
            JsonObject gen = nearby.get(i).getAsJsonObject();
            gens.add(gen.get("id").getAsString());
            if ("Bus39-G1".equals(gen.get("id").getAsString())) {
                bus39 = gen;
            }
            if ("Bus31-G1".equals(gen.get("id").getAsString())) {
                bus31 = gen;
            }
        }
        assertThat(gens).contains("Bus31-G1", "Bus39-G1");
        assertThat(bus39).isNotNull();
        assertThat(bus39.get("ptdf").getAsDouble()).isCloseTo(expected.get("bus39Ptdf").getAsDouble(), within(1e-5));
        assertThat(bus39.get("pMaxPu").getAsDouble()).isEqualTo(expected.get("bus39PmaxPu").getAsDouble());
        assertThat(bus39.get("upHeadroomPu").getAsDouble()).isCloseTo(0.0, within(1e-3));
        assertThat(bus31.get("swing").getAsBoolean()).isTrue();
        assertThat(context.get("mayBeStale").getAsBoolean()).isFalse();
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
