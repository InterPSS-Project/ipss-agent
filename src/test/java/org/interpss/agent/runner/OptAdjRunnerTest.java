package org.interpss.agent.runner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVRecord;
import org.interpss.agent.input.NetworkLoader;
import org.interpss.agent.runner.config.OptAdjRunConfig;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.support.AgentTestSupport;
import org.interpss.agent.util.ProjectPaths;
import org.interpss.numeric.datatype.LimitType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfNetwork;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

/**
 * The OptAdj runner on the IEEE 39 fixture of {@code docs/gen_opt_adjustment.md}. The fixture's
 * ratings and generator P limits are applied here (the doc's {@code IEEE39_Sample_Data} does the
 * same in Java), because a case that carries neither is refused rather than silently adjusted.
 */
class OptAdjRunnerTest {

    @TempDir
    Path tempDir;

    private ProjectPaths paths;
    private Path caseFilePath;
    private Path resultsDir;
    private String stem;

    @BeforeEach
    void setUp() throws Exception {
        paths = AgentTestSupport.createProjectLayout(tempDir);
        AgentTestSupport.setupIeee39Case(paths);
        caseFilePath = paths.resolveWspace(AgentTestSupport.IEEE39_INPUT);
        resultsDir = paths.resultsDir(AgentTestSupport.IEEE39_INPUT);
        stem = ProjectPaths.outputStem(AgentTestSupport.IEEE39_INPUT);
    }

    /** The LP dereferences every control gen's P limit: a null one must be refused, not NPE. */
    @Test
    void runOnNet_rejectsAGeneratorWithoutAPGenLimit() throws Exception {
        AclfNetwork net = load();
        applyRatings(net);

        assertThatThrownBy(() -> OptAdjRunner.runOnNet(net, resultsDir, stem, null,
                OptAdjRunConfig.GEN_ADJ_BASE_CASE, basecase()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("have no P gen limit");
    }

    /** The scan divides by rating MVA 1, so an unrated case would read as infinite loading. */
    @Test
    void runOnNet_rejectsACaseWithoutBranchRatings() throws Exception {
        AclfNetwork net = load();
        applyGenLimits(net);

        assertThatThrownBy(() -> OptAdjRunner.runOnNet(net, resultsDir, stem, null,
                OptAdjRunConfig.GEN_ADJ_BASE_CASE, basecase()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("no rating MVA 1");
    }

    /**
     * 0.9.11: a monitored-branch file narrows the run to the branches it lists — both what the LP
     * constrains and what the branch CSV reports.
     */
    @Test
    void runOnNet_monitoredBranchFileNarrowsTheScannedSet() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);
        Path monitor = tempDir.resolve("monitored.json");
        // The reader dereferences from_bus / to_bus / circuit / base_kv, so every row carries them.
        Files.writeString(monitor, "{\"monitored_branches\":["
                + "{\"from_bus\":\"Bus6\",\"to_bus\":\"Bus5\",\"circuit\":\"1\","
                + "\"from_bus_area\":\"1\",\"to_bus_area\":\"1\",\"base_kv\":230.0,"
                + "\"pre_contingency_flow_mw\":0.0},"
                + "{\"from_bus\":\"Bus22\",\"to_bus\":\"Bus21\",\"circuit\":\"1\","
                + "\"from_bus_area\":\"1\",\"to_bus_area\":\"1\",\"base_kv\":230.0,"
                + "\"pre_contingency_flow_mw\":0.0}"
                + "]}");

        OptAdjRunner.OptAdjSummary all = OptAdjRunner.runOnNet(net, tempDir.resolve("all"), stem, null,
                OptAdjRunConfig.GEN_ADJ_BASE_CASE, basecase());
        OptAdjRunner.OptAdjSummary narrowed = OptAdjRunner.runOnNet(net, tempDir.resolve("narrowed"), stem,
                null, monitor, OptAdjRunConfig.GEN_ADJ_BASE_CASE, monitored());

        assertThat(narrowed.scanned()).isPositive().isLessThan(all.scanned());
        String csv = Files.readString(tempDir.resolve("narrowed").resolve(narrowed.branchCsv()));
        for (String line : csv.split("\\R")) {
            if (line.isBlank() || line.startsWith("branchId")) {
                continue;
            }
            assertThat(line).containsAnyOf("Bus6->Bus5(1)", "Bus22->Bus21(1)");
        }
    }

    private static OptAdjRunConfig monitored() {
        return OptAdjRunConfig.fromJson(
                "{\"scanLoadingThreshold\":50,\"optAdjLoadingThreshold\":100,"
                        + "\"monitorMode\":\"custom\",\"monitoredBranchFile\":\"monitored.json\"}", "test");
    }

    @Test
    void runOnNet_basecaseRedispatchesAndWritesBothCsvs() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);

        OptAdjRunner.OptAdjSummary summary =
                OptAdjRunner.runOnNet(net, resultsDir, stem, null,
                        OptAdjRunConfig.GEN_ADJ_BASE_CASE, basecase());

        assertThat(summary.optAdjType()).isEqualTo(OptAdjRunConfig.GEN_ADJ_BASE_CASE);
        assertThat(summary.scanThreshold()).isEqualTo(50.0);
        assertThat(summary.optAdjThreshold()).isEqualTo(100.0);
        assertThat(summary.contingencies()).isZero();
        assertThat(summary.scanned()).isPositive();
        assertThat(summary.overLimitBefore()).isPositive();
        assertThat(summary.gensAdjusted()).isPositive();
        // The redispatch may not clear every overload (gen limits), but it must not make it worse.
        assertThat(summary.overLimitAfter()).isLessThanOrEqualTo(summary.overLimitBefore());
        assertThat(summary.controlGens()).isPositive();
        assertThat(summary.gensWithoutPLimit()).isZero();

        Path genCsv = resultsDir.resolve(summary.genCsv());
        Path branchCsv = resultsDir.resolve(summary.branchCsv());
        // The basecase mode keeps the un-suffixed pair.
        assertThat(summary.genCsv()).isEqualTo(stem + "_DF_optadj_gen.csv");
        assertThat(summary.branchCsv()).isEqualTo(stem + "_DF_optadj_branch.csv");
        assertThat(genCsv).exists().content().isNotEmpty();
        assertThat(branchCsv).exists().content().isNotEmpty();
        String genHeader = Files.readString(genCsv).lines().findFirst().orElse("");
        String branchHeader = Files.readString(branchCsv).lines().findFirst().orElse("");
        assertThat(genHeader).contains("genName").contains("genP").contains("adjP")
                .contains("limitMax").contains("limitMin");
        // 0.9.10: the file names the family per row, right after the outage it belongs to.
        assertThat(branchHeader).isEqualTo(
                "branchId,outageBranchId,loadingType,limitMW,baseFlowMW,loadingBeforePct,"
                        + "shiftedFlowMWAfter,loadingAfterPct");
        assertThat(Files.readString(branchCsv)).contains("Basecase");

        Path configJson = resultsDir.resolve(summary.configJson());
        assertThat(summary.configJson()).isEqualTo(stem + "_optadj.json");
        assertThat(configJson).exists().content().isNotEmpty();
        JsonObject runConfig = JsonParser.parseString(Files.readString(configJson)).getAsJsonObject();
        assertThat(runConfig.get("schemaVersion").getAsInt()).isEqualTo(1);
        assertThat(runConfig.get("optAdjType").getAsString())
                .isEqualTo(OptAdjRunConfig.GEN_ADJ_BASE_CASE);
        assertThat(runConfig.get("scanLoadingThreshold").getAsDouble()).isEqualTo(50.0);
        assertThat(runConfig.get("optAdjLoadingThreshold").getAsDouble()).isEqualTo(100.0);
        assertThat(runConfig.get("contingencyMode").getAsString()).isEqualTo("all");
        assertThat(runConfig.get("monitorMode").getAsString()).isEqualTo("all");
        assertThat(runConfig.get("sparseSenMatrix").getAsBoolean()).isTrue();
        assertThat(runConfig.get("threads").getAsInt()).isZero();

        System.out.println(summary);
    }

    @Test
    void runOnNet_n1ScanScansTheN1OutageList() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);

        OptAdjRunner.OptAdjSummary summary = OptAdjRunner.runOnNet(net, resultsDir, stem, null,
                OptAdjRunConfig.GEN_ADJ_CA_N1, new OptAdjRunConfig(90.0, 100.0));

        assertThat(summary.optAdjType()).isEqualTo(OptAdjRunConfig.GEN_ADJ_CA_N1);
        assertThat(summary.scanThreshold()).isEqualTo(90.0);
        // Every branch not connected to the reference bus is an outage (the doc's 45).
        assertThat(summary.contingencies()).isEqualTo(45);
        assertThat(summary.scanned()).isPositive();
        assertThat(summary.overLimitAfter()).isLessThanOrEqualTo(summary.overLimitBefore());
        // One pair for every mode (0.9.4): the N-1 run writes the same names a basecase run would,
        // so the last run of a case wins rather than accumulating mode-infixed pairs.
        assertThat(summary.genCsv()).isEqualTo(stem + "_DF_optadj_gen.csv");
        assertThat(summary.branchCsv()).isEqualTo(stem + "_DF_optadj_branch.csv");
        assertThat(resultsDir.resolve(summary.branchCsv())).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve(summary.genCsv())).exists().content().isNotEmpty();

        System.out.println(summary);
    }

    /**
     * Regression: the post-opt re-check must describe the redispatched state. The pre-run
     * contingency algorithm keeps the old outage shift term, so re-scanning it after
     * {@code calculateDclf()} used to add only the base-flow change to the old post-contingency
     * flow (a 154 % "after" where the adjusted state is really ~101 %). The after-loading must
     * agree with a separate ContingencyRunner screen of the same adjusted network.
     */
    @Test
    void runOnNet_n1AfterLoadingMatchesAFreshContingencyScreen() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);

        OptAdjRunner.OptAdjSummary summary = OptAdjRunner.runOnNet(net, resultsDir, stem, null, null,
                OptAdjRunConfig.GEN_ADJ_CA_N1, new OptAdjRunConfig(90.0, 100.0), true);
        assertThat(summary.gensAdjusted()).isPositive();

        Path caDir = Files.createDirectories(tempDir.resolve("ca"));
        CaRunConfig caConfig = CaRunConfig.fromJson(
                "{\"overloadThreshold\":0.01,\"ratingProvider\":\"RATING_B\"}", "test");
        ContingencyRunner.runOnNet(net, caDir, "ca", null, null, caConfig);
        Map<String, Double> caLoading = readContingencyLoading(caDir.resolve("ca_DF_contingency.csv"));

        int compared = 0;
        double maxDelta = 0.0;
        String worst = "";
        for (Map<String, String> row : readCsv(resultsDir.resolve(summary.branchCsv()))) {
            String outage = row.get("outageBranchId");
            if (outage == null || outage.isBlank()) {
                continue;
            }
            String key = row.get("branchId") + "|" + outage;
            Double ca = caLoading.get(key);
            assertThat(ca).as("CA row for " + key).isNotNull();
            double delta = Math.abs(ca - Double.parseDouble(row.get("loadingAfterPct")));
            if (delta > maxDelta) {
                maxDelta = delta;
                worst = key;
            }
            compared++;
        }
        assertThat(compared).isPositive();
        assertThat(maxDelta).as("max after-loading difference, worst " + worst).isLessThan(0.05);
    }

    /** A run that does not apply its redispatch must leave the model's generator P untouched. */
    @Test
    void runOnNet_withoutApplyLeavesTheGeneratorScheduleUntouched() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);
        Map<String, Double> before = genP(net);

        OptAdjRunner.runOnNet(net, resultsDir, stem, null, null,
                OptAdjRunConfig.GEN_ADJ_CA_N1, new OptAdjRunConfig(90.0, 100.0), false);

        assertThat(genP(net)).isEqualTo(before);
    }

    @Test
    void runOnNet_rejectsAContingencyFileInBasecaseMode() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);

        assertThatThrownBy(() -> OptAdjRunner.runOnNet(net, resultsDir, stem,
                tempDir.resolve("contingencies.json"), OptAdjRunConfig.GEN_ADJ_BASE_CASE, basecase()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("has no contingencies");
    }

    /** Nothing above the scan threshold: no LP call, header-only CSVs, no failure. */
    @Test
    void runOnNet_anEmptyScanStillWritesBothCsvs() throws Exception {
        AclfNetwork net = load();
        applyFixture(net);

        OptAdjRunner.OptAdjSummary summary = OptAdjRunner.runOnNet(net, resultsDir, stem, null,
                OptAdjRunConfig.GEN_ADJ_BASE_CASE, new OptAdjRunConfig(250.0, 100.0));

        assertThat(summary.scanned()).isZero();
        assertThat(summary.overLimitBefore()).isZero();
        assertThat(summary.gensAdjusted()).isZero();
        assertThat(Files.readString(resultsDir.resolve(summary.branchCsv()))).contains("branchId");
        assertThat(Files.readString(resultsDir.resolve(summary.genCsv()))).contains("genName");
    }

    private OptAdjRunConfig basecase() {
        return new OptAdjRunConfig(50.0, 100.0);
    }

    private AclfNetwork load() throws Exception {
        return NetworkLoader.loadNetwork("ieee", caseFilePath.toString());
    }

    /** Header-keyed CSV rows; the two result files carry no quoted commas in this fixture. */
    private static java.util.List<Map<String, String>> readCsv(Path path) throws Exception {
        java.util.List<Map<String, String>> out = new java.util.ArrayList<>();
        try (Reader reader = Files.newBufferedReader(path);
                CSVParser parser = CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build()
                        .parse(reader)) {
            for (CSVRecord record : parser) {
                Map<String, String> row = new LinkedHashMap<>();
                for (String header : parser.getHeaderNames()) {
                    row.put(header, record.get(header));
                }
                out.add(row);
            }
        }
        return out;
    }

    private static Map<String, Double> readContingencyLoading(Path path) throws Exception {
        Map<String, Double> out = new LinkedHashMap<>();
        for (Map<String, String> row : readCsv(path)) {
            out.put(row.get("BranchID") + "|" + row.get("OutageBranchId"),
                    Double.parseDouble(row.get("LoadingPercent")));
        }
        return out;
    }

    private static Map<String, Double> genP(AclfNetwork net) {
        Map<String, Double> out = new LinkedHashMap<>();
        net.createAclfGenUIDLookupTable(true).values()
                .forEach(gen -> out.put(gen.getName(), gen.getGen().getReal()));
        return out;
    }

    /** The doc's fixture: gen P limits plus the branch ratings. */
    private static void applyFixture(AclfNetwork net) {
        applyGenLimits(net);
        applyRatings(net);
    }

    /** Mirrors {@code IEEE39_Sample_Data.createTestCaseNetwork}'s gen limits. */
    private static void applyGenLimits(AclfNetwork net) {
        net.getBusList().forEach(bus -> {
            if (bus.getGenP() == 0.0) {
                bus.getContributeGenList().clear();
            }
        });
        net.createAclfGenUIDLookupTable(true).values().forEach(gen -> {
            if ("Bus39-G1".equals(gen.getName())) {
                gen.setPGenLimit(new LimitType(10.0, 0.0));
            } else if ("Bus38-G1".equals(gen.getName())) {
                gen.setPGenLimit(new LimitType(8.3, 0.0));
            } else {
                gen.setPGenLimit(new LimitType(7.0, 0.0));
            }
        });
    }

    /** Mirrors {@code scripts/ieee39_limit_setup.gvy}: lines 600 MVA, transformers 800 MVA. */
    private static void applyRatings(AclfNetwork net) {
        net.getBranchList().forEach(branch -> {
            AclfBranch aclfBranch = (AclfBranch) branch;
            aclfBranch.setRatingMva1(aclfBranch.isLine() ? 600.0 : 800.0);
        });
    }
}
