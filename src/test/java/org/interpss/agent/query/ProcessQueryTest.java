package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import org.apache.commons.math3.complex.Complex;
import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.query.NetworkQuery.QueryContext;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.runner.ContingencyRunner;
import org.interpss.agent.runner.GvyScriptRunner;
import org.interpss.agent.runner.OptAdjRunner;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.runner.config.OptAdjRunConfig;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.interpss.core.aclf.AclfBus;
import com.interpss.core.aclf.AclfNetwork;

class ProcessQueryTest {

    private static final Path ROOT = AgentTestSupport.projectRootPath("");
    private static final QueryContext CTX = new QueryContext("case", false);

    @TempDir
    Path tempDir;

    @Test
    void ieee14StudyContextListsSettingsOutputsAndReadiness() throws Exception {
        Path caseDir = tempDir.resolve("case");
        Files.createDirectories(caseDir.resolve("config"));
        Files.createDirectories(caseDir.resolve("diagram"));
        AgentTestSupport.copyResourceToPath(AgentTestSupport.IEEE14_ACLF_CONFIG, caseDir.resolve("config/aclf_run.json"));
        Files.writeString(caseDir.resolve("diagram/ieee14-oneline-generate.drawio"), "<mxfile/>");
        Path results = Files.createDirectories(caseDir.resolve("result"));
        AclfNetwork net = load(AgentTestSupport.IEEE14_CASE);
        AclfRunner.runOnNet(net, caseDir.resolve("config/aclf_run.json").toString(), results, "ieee14");
        Files.writeString(results.resolve("AC_Loadflow_Report.md"), "# report");

        JsonObject out = ProcessQuery.studyContext(net, net, CTX, ROOT, results, "ieee14", null);
        assertThat(out.get("vocabularyVersion").getAsInt()).isEqualTo(2);
        assertThat(out.get("solved").getAsBoolean()).isTrue();
        assertThat(out.get("workingCopyExists").getAsBoolean()).isFalse();
        JsonObject configs = out.getAsJsonObject("runConfigs");
        assertThat(configs.getAsJsonObject("aclf").get("source").getAsString()).isEqualTo("case");
        assertThat(configs.getAsJsonObject("ca").get("source").getAsString()).isEqualTo("default");
        assertThat(strings(out.getAsJsonArray("resultSets").get(0).getAsJsonObject().getAsJsonArray("files")))
                .contains("ieee14_DF_bus.csv", "ieee14_network_info.txt");
        assertThat(out.getAsJsonArray("reports").get(0).getAsJsonObject().get("reportType").getAsString())
                .isEqualTo("aclf");
        assertThat(out.getAsJsonArray("diagrams").get(0).getAsJsonObject().get("generated").getAsBoolean()).isTrue();
        JsonObject optadj = out.getAsJsonObject("readiness").getAsJsonObject("optadj");
        assertThat(optadj.get("ready").getAsBoolean()).isFalse();
        assertThat(optadj.get("branchesWithoutRating").getAsInt()).isPositive();
        assertThat(out.getAsJsonObject("readiness").getAsJsonObject("ca").get("ready").getAsBoolean()).isFalse();

        List<String> heavy = new ArrayList<>();
        for (JsonElement e : out.getAsJsonArray("criteria")) {
            JsonObject c = e.getAsJsonObject();
            if ("heavy_loading".equals(c.get("name").getAsString())) {
                heavy.add(c.get("process").getAsString() + "=" + c.get("value").getAsInt());
            }
        }
        assertThat(heavy).containsExactly("report=80", "diagram=90");

        JsonObject copy = ProcessQuery.studyContext(net, net, new QueryContext("case", true), ROOT, results,
                "ieee14", null);
        assertThat(copy.getAsJsonObject("workingCopy").get("stem").getAsString()).isEqualTo("ieee14_copy");
        assertThat(copy.getAsJsonArray("resultSets").size()).isEqualTo(2);
    }

    @Test
    void ieee14EntityFieldsCarryTheExtendedVocabulary() throws Exception {
        AclfNetwork net = solvedIeee14();
        JsonObject bus = NetworkQuery.entity(net, CTX, "Bus", "Bus1").getAsJsonObject("fields");
        assertThat(bus.get("busType").getAsString()).isEqualTo("Swing");
        assertThat(bus.has("areaNum")).isTrue();
        assertThat(bus.has("zoneNum")).isTrue();
        JsonObject bus2 = NetworkQuery.entity(net, CTX, "Bus", "Bus2").getAsJsonObject("fields");
        assertThat(bus2.get("voltageAngDeg").getAsDouble()).isCloseTo(-4.98, within(0.1));

        String branchId = net.getBranchList().get(0).getId();
        net.getBranch(branchId).setRatingMva1(200.0);
        JsonObject branch = NetworkQuery.entity(net, CTX, "Branch", branchId).getAsJsonObject("fields");
        assertThat(branch.get("xPu").getAsDouble()).isPositive();
        assertThat(branch.get("pFromPu").getAsDouble()).isGreaterThan(1.0);
        assertThat(branch.get("loadingPct").getAsDouble()).isBetween(70.0, 90.0);

        JsonObject gen = NetworkQuery.entity(net, CTX, "Generator", "Bus2-G1").getAsJsonObject("fields");
        assertThat(gen.get("vSchedPu").getAsDouble()).isCloseTo(1.045, within(1e-6));
        assertThat(gen.get("qMaxPu").getAsDouble()).isCloseTo(0.5, within(1e-6));
        assertThat(gen.has("qGenPu")).isTrue();

        JsonObject load = NetworkQuery.entity(net, CTX, "Load", "Bus14-L1").getAsJsonObject("fields");
        assertThat(load.get("loadCode").getAsString()).isEqualToIgnoringCase("ConstP");
        assertThat(load.get("qServedPu").getAsDouble()).isCloseTo(load.get("qPu").getAsDouble(), within(1e-9));
    }

    @Test
    void ieee14AclfContextBalancesReactivePowerWithoutChangingTheNetwork() throws Exception {
        AclfNetwork net = solvedIeee14();
        String before = snapshot(net);
        JsonObject out = ProcessQuery.aclfContext(net, CTX, ROOT, "Bus14");
        assertThat(snapshot(net)).isEqualTo(before);

        assertThat(out.get("converged").getAsBoolean()).isTrue();
        assertThat(out.getAsJsonObject("mismatch").get("maxMismatchPu").getAsDouble()).isLessThan(1e-3);
        JsonObject balance = out.getAsJsonObject("reactiveBalance");
        assertThat(balance.get("qLoadMvar").getAsDouble()).isCloseTo(73.5, within(0.1));
        assertThat(balance.get("qGenMvar").getAsDouble()).isCloseTo(82.4, within(0.5));
        assertThat(balance.get("qBranchLossMvar").getAsDouble()).isCloseTo(30.1, within(0.5));
        assertThat(balance.get("qShuntMvar").getAsDouble()).isCloseTo(21.2, within(0.2));
        assertThat(balance.get("residualMvar").getAsDouble()).isCloseTo(0.0, within(0.1));
        assertThat(out.getAsJsonObject("angleSpread").get("spreadDeg").getAsDouble()).isCloseTo(16.0, within(0.3));
        assertThat(out.getAsJsonObject("loadsServedShort").get("count").getAsInt()).isZero();

        JsonArray feeders = out.getAsJsonObject("bus").getAsJsonArray("branches");
        assertThat(feeders.size()).isEqualTo(2);
        for (JsonElement e : feeders) {
            JsonObject row = e.getAsJsonObject();
            assertThat(row.get("approxDropPu").getAsDouble())
                    .isCloseTo(row.get("solvedDropPu").getAsDouble(), within(0.005));
        }
    }

    @Test
    void unsolvedAclfContextStillSerializes() throws Exception {
        AclfNetwork net = load(AgentTestSupport.IEEE14_CASE);
        JsonObject out = ProcessQuery.aclfContext(net, CTX, ROOT, null);
        assertThat(out.get("converged").getAsBoolean()).isFalse();
        assertThat(out.has("stateNote")).isTrue();
        assertThat(new Gson().toJson(out)).contains("reactiveBalance");
        assertThatThrownBy(() -> ProcessQuery.aclfContext(net, CTX, ROOT, "Bus99"))
                .extracting(e -> ((QueryException) e).code()).isEqualTo(QueryContract.UNKNOWN_ID);
    }

    @Test
    void lowVoltageFixtureReportsQLimitsShortLoadsAndSizing() throws Exception {
        AclfNetwork net = load("cases/ieee14_lowvolt/ieee14.ieee");
        String config = AgentTestSupport.copyResourceToTemp("cases/ieee14_lowvolt/config/aclf_run.json").toString();
        AclfRunner.runOnNet(net, config, Files.createDirectories(tempDir.resolve("low")), "ieee14");

        JsonObject out = ProcessQuery.aclfContext(net, CTX, ROOT, "Bus14");
        assertThat(out.getAsJsonObject("voltageRange").get("minBusId").getAsString()).isEqualTo("Bus14");
        assertThat(out.getAsJsonObject("generatorsAtQLimit").get("count").getAsInt()).isPositive();
        assertThat(out.getAsJsonObject("reactiveBalance").get("residualMvar").getAsDouble()).isCloseTo(0.0, within(0.1));

        JsonObject sizing = StudyQuery.sensitivity(net, CTX, "QVOLTAGE", "Bus14", "Bus14", null, 0.90, 0.91)
                .getAsJsonObject("loadQSizing");
        assertThat(sizing.get("method").getAsString()).isEqualTo("Bprime");
        assertThat(sizing.get("needsAcConfirmation").getAsBoolean()).isTrue();
        assertThat(sizing.get("loadId").getAsString()).isEqualTo("Bus14-L1");
        assertThat(sizing.get("loadQChangePu").getAsDouble()).isNegative();
        assertThat(sizing.get("estimatedLoadQMvar").getAsDouble()).isCloseTo(42.4, within(0.1));
        assertThat(StudyQuery.sensitivity(net, CTX, "QVOLTAGE", "Bus14", "Bus14", null).has("loadQSizing")).isFalse();
        assertThatThrownBy(() -> StudyQuery.sensitivity(net, CTX, "QVOLTAGE", "Bus14", "Bus14", null, 0.9, null))
                .isInstanceOf(QueryException.class);
        assertThatThrownBy(() -> StudyQuery.sensitivity(net, CTX, "PTDF", "Bus2", "Bus1->Bus2(1)", null, 0.9, 1.0))
                .isInstanceOf(QueryException.class);

        AclfBus bus14 = net.getBus("Bus14");
        net.getBusLoadLowVoltConfig().setApplyVoltAdjust(true);
        net.getBusLoadLowVoltConfig().setVConstPMin(0.95);
        JsonObject shortLoads = ProcessQuery.aclfContext(net, CTX, ROOT, null).getAsJsonObject("loadsServedShort");
        assertThat(bus14.getVoltageMag()).isLessThan(0.95);
        assertThat(shortLoads.get("count").getAsInt()).isPositive();
    }

    @Test
    void ieee39OptAdjReadinessAndResult() throws Exception {
        AclfNetwork net = load("cases/ieee39/ieee39.ieee");
        Path results = Files.createDirectories(tempDir.resolve("result"));
        JsonObject before = ProcessQuery.studyContext(net, net, CTX, ROOT, results, "ieee39", null)
                .getAsJsonObject("readiness").getAsJsonObject("optadj");
        assertThat(before.get("ready").getAsBoolean()).isFalse();
        assertThatThrownBy(() -> ProcessQuery.optAdjResult(net, CTX, results, "ieee39", null))
                .extracting(e -> ((QueryException) e).code()).isEqualTo(QueryContract.MISSING_RESULTS);

        GvyScriptRunner.runOnNet(net, AgentTestSupport.copyResourceToTemp("cases/ieee39/scripts/ieee39_limit_setup.gvy"));
        String aclf = AgentTestSupport.copyResourceToTemp("cases/ieee39/config/aclf_run.json").toString();
        AclfRunner.runOnNet(net, aclf, results, "ieee39");
        JsonObject readiness = ProcessQuery.studyContext(net, net, CTX, ROOT, results, "ieee39", null)
                .getAsJsonObject("readiness");
        assertThat(readiness.getAsJsonObject("optadj").get("ready").getAsBoolean()).isTrue();
        assertThat(readiness.getAsJsonObject("ca").get("ready").getAsBoolean()).isTrue();

        ContingencyRunner.runOnNet(net, results, "ieee39", null, null,
                CaRunConfig.load(AgentTestSupport.resourcePath("cases/ieee39/config/ca_run.json")));
        JsonObject ca = NetworkQuery.contingencyContext(net, CTX, results, "ieee39", null, null, 100.0);
        assertThat(ca.get("runSummaryAvailable").getAsBoolean()).isTrue();
        assertThat(ca.get("scanThresholdPct").getAsDouble()).isEqualTo(90.0);
        assertThat(ca.get("contingencies").getAsInt()).isPositive();
        assertThat(ca.get("monitoredBranches").getAsInt()).isEqualTo(net.getBranchList().size());

        OptAdjRunner.OptAdjSummary summary = OptAdjRunner.runOnNet(net, results, "ieee39", null,
                OptAdjRunConfig.GEN_ADJ_BOTH, OptAdjRunConfig.DEFAULT, true);
        AclfRunner.runOnNet(net, aclf, results, "ieee39");
        JsonObject out = ProcessQuery.optAdjResult(net, CTX, results, "ieee39", null);
        assertThat(out.get("ratingProvider").getAsString()).isEqualTo("RATING_A");
        assertThat(out.get("optAdjType").getAsString()).isEqualTo("genAdjBoth");
        assertThat(out.get("scanThresholdPct").getAsDouble()).isEqualTo(80.0);
        assertThat(out.get("enforceThresholdPct").getAsDouble()).isEqualTo(100.0);
        assertThat(out.getAsJsonObject("generators").get("adjustedCount").getAsInt()).isEqualTo(summary.gensAdjusted());
        JsonObject branches = out.getAsJsonObject("branches");
        assertThat(branches.getAsJsonObject("basecase").get("count").getAsInt()).isPositive();
        assertThat(branches.getAsJsonObject("n1").get("count").getAsInt()).isPositive();
        assertThat(out.getAsJsonObject("liveDispatch").get("matchesTarget").getAsBoolean()).isTrue();

        JsonObject onlyN1 = ProcessQuery.optAdjResult(net, CTX, results, "ieee39", "N-1").getAsJsonObject("branches");
        assertThat(onlyN1.has("basecase")).isFalse();
        assertThatThrownBy(() -> ProcessQuery.optAdjResult(net, CTX, results, "ieee39", "other"))
                .isInstanceOf(QueryException.class);

        for (JsonElement e : out.getAsJsonObject("generators").getAsJsonArray("rows")) {
            JsonObject row = e.getAsJsonObject();
            AclfBus bus = net.getBus(row.get("bus").getAsString());
            bus.getContributeGenList().forEach(g -> g.setGen(
                    new Complex(row.get("genPMw").getAsDouble() / net.getBaseMva(), g.getGen().getImaginary())));
        }
        assertThat(ProcessQuery.optAdjResult(net, CTX, results, "ieee39", null)
                .getAsJsonObject("liveDispatch").get("state").getAsString()).isEqualTo("not_applied");
    }

    @Test
    void optAdjResultReadsTheRunConfigSidecar() throws Exception {
        AclfNetwork net = load(AgentTestSupport.IEEE14_CASE);
        Files.writeString(tempDir.resolve("x_DF_optadj_gen.csv"),
                "genName,genP,adjP,limitMax,limitMin\nBus2-G1,40.0,5.0,100.0,0.0\n");
        Files.writeString(tempDir.resolve("x_DF_optadj_branch.csv"),
                "branchId,outageBranchId,loadingType,limitMW,baseFlowMW,loadingBeforePct,"
                        + "shiftedFlowMWAfter,loadingAfterPct\n"
                        + "Bus1->Bus2(1),,Basecase,100,110,110,-10,100\n");
        Files.writeString(tempDir.resolve("x_optadj.json"),
                "{\"schemaVersion\":1,\"optAdjType\":\"genAdjBoth\","
                        + "\"scanLoadingThreshold\":80,\"optAdjLoadingThreshold\":100}");

        JsonObject out = ProcessQuery.optAdjResult(net, CTX, tempDir, "x", null);

        assertThat(out.get("optAdjType").getAsString()).isEqualTo("genAdjBoth");
        assertThat(out.get("scanThresholdPct").getAsDouble()).isEqualTo(80.0);
        assertThat(out.get("enforceThresholdPct").getAsDouble()).isEqualTo(100.0);
        assertThat(out.get("runSettingsNote").getAsString()).contains("x_optadj.json");
    }

    @Test
    void legacyOptAdjRowsInferLoadingType() throws Exception {
        AclfNetwork net = load(AgentTestSupport.IEEE14_CASE);
        Files.writeString(tempDir.resolve("x_DF_optadj_gen.csv"), "genName,genP,adjP,limitMax,limitMin\nBus2-G1,40.0,5.0,100.0,0.0\n");
        Files.writeString(tempDir.resolve("x_DF_optadj_branch.csv"),
                "branchId,outageBranchId,limitMW,baseFlowMW,loadingBeforePct,shiftedFlowMWAfter,loadingAfterPct\n"
                        + "Bus1->Bus2(1),,100,110,110,-10,100\nBus1->Bus5(1),Bus1->Bus2(1),100,90,90,,\n");
        JsonObject out = ProcessQuery.optAdjResult(net, CTX, tempDir, "x", null);
        assertThat(out.has("loadingTypeNote")).isTrue();
        assertThat(out.getAsJsonObject("branches").getAsJsonObject("n1").get("count").getAsInt()).isEqualTo(1);
        assertThat(out.getAsJsonObject("liveDispatch").get("state").getAsString()).isEqualTo("not_applied");
    }

    @Test
    void vocabularyAndCatalogMatchTheContract() throws Exception {
        JsonObject vocab = JsonParser.parseString(Files.readString(ROOT.resolve("docs/ontology/interpss-vocabulary.schema.json")))
                .getAsJsonObject();
        JsonObject catalog = JsonParser.parseString(Files.readString(ROOT.resolve("docs/ontology/interpss-processes.json")))
                .getAsJsonObject();
        assertThat(vocab.get("vocabularyVersion").getAsInt()).isEqualTo(QueryContract.VOCABULARY_VERSION);
        assertThat(vocab.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);
        assertThat(catalog.get("vocabularyVersion").getAsInt()).isEqualTo(QueryContract.VOCABULARY_VERSION);
        JsonObject defs = vocab.getAsJsonObject("$defs");
        assertThat(catalog.getAsJsonArray("processes").size()).isEqualTo(11);
        for (JsonElement e : catalog.getAsJsonArray("processes")) {
            for (String concept : strings(e.getAsJsonObject().getAsJsonArray("concepts"))) {
                assertThat(defs.has(concept)).as(concept).isTrue();
            }
        }
    }

    private AclfNetwork solvedIeee14() throws Exception {
        AclfNetwork net = load(AgentTestSupport.IEEE14_CASE);
        AclfRunner.runOnNet(net, AgentTestSupport.copyResourceToTemp(AgentTestSupport.IEEE14_ACLF_CONFIG).toString(),
                Files.createDirectories(tempDir.resolve("ieee14")), "ieee14");
        return net;
    }

    private static AclfNetwork load(String resource) throws Exception {
        return IeeeFileAdapter.createAclfNet(AgentTestSupport.copyResourceToTemp(resource).toString());
    }

    private static String snapshot(AclfNetwork net) {
        StringBuilder sb = new StringBuilder(NetworkFingerprint.of(net));
        for (AclfBus bus : net.getBusList()) {
            sb.append(bus.getVoltageMag()).append(',').append(bus.getGenP()).append(',').append(bus.getGenQ())
                    .append(',').append(bus.getLoadP()).append(',').append(bus.getLoadQ()).append(';');
        }
        return sb.toString();
    }

    private static List<String> strings(JsonArray array) {
        List<String> out = new ArrayList<>();
        array.forEach(e -> out.add(e.getAsString()));
        return out;
    }
}
