package org.interpss.agent.bridge;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;

import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

class IpssAgentBridgeTest {

    @TempDir
    Path tempDir;

    private IpssAgentBridge bridge;
    private String casePath;
    private String configPath;
    private Path resultsDir;
    private String stem;

    @BeforeEach
    void setUp() throws Exception {
        bridge = new IpssAgentBridge();
        casePath = AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString();
        configPath = AgentTestSupport.resourcePath(AgentTestSupport.IEEE14_ACLF_CONFIG).toString();
        resultsDir = tempDir.resolve("results");
        stem = "ieee14";
    }

    @Test
    void loadCase_returnsSuccessJson() {
        String json = bridge.loadCase("ieee", casePath);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("format").getAsString()).isEqualTo("ieee");
        assertThat(o.get("busCount").getAsInt()).isEqualTo(14);
        assertThat(o.get("branchCount").getAsInt()).isPositive();
    }

    @Test
    void loadCase_returnsErrorForMissingFile() {
        String json = bridge.loadCase("ieee", tempDir.resolve("missing.ieee").toString());
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).isNotBlank();
    }

    @Test
    void runAclf_writesResultsAndReturnsConvergedStatus() throws Exception {
        String json = bridge.runAclf("ieee", casePath, configPath, resultsDir.toString(), stem);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("converged").getAsBoolean()).isTrue();
        assertThat(o.get("networkInfo").getAsString()).contains("Loadflow converged: true");
        assertThat(resultsDir.resolve(stem + "_DF_bus.csv")).exists();
    }

    @Test
    void runAclf_reusesCachedNetworkForSamePath() throws Exception {
        bridge.loadCase("ieee", casePath);

        String json = bridge.runAclf("ieee", casePath, configPath, resultsDir.toString(), stem);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("converged").getAsBoolean()).isTrue();
    }

    @Test
    void runAclfOnBase_solvesTheBaseAndKeepsTheWorkingCopy() {
        bridge.loadCase("ieee", casePath);
        bridge.copyCase();
        assertThat(bridge.hasWorkingCopy()).isTrue();

        JsonObject o = JsonParser.parseString(bridge.runAclfOnBase(
                "ieee", casePath, configPath, resultsDir.toString(), stem)).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("converged").getAsBoolean()).isTrue();
        assertThat(o.get("networkInfo").getAsString()).contains("Case name: IEEECDF Loadflow Case");
        assertThat(o.get("networkInfo").getAsString()).doesNotContain("_copy");
        assertThat(bridge.hasWorkingCopy()).isTrue();
        assertThat(resultsDir.resolve(stem + "_DF_bus.csv")).exists();
    }

    @Test
    void runAclfOnBase_failsWithoutALoadedBase() {
        JsonObject o = JsonParser.parseString(new IpssAgentBridge().runAclfOnBase(
                "ieee", casePath, configPath, resultsDir.toString(), stem)).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("no base case");
    }

    @Test
    void runAclfOnCopy_writesCopyResultsToTmpAndLeavesBaseResultsAlone() throws Exception {
        Path baseResults = tempDir.resolve("base-results");
        Path copyResults = tempDir.resolve("tmp");
        String copyStem = stem + "_copy";
        bridge.loadCase("ieee", casePath);
        assertThat(bridge.runAclf("ieee", casePath, configPath, baseResults.toString(), stem)).contains("\"ok\":true");
        byte[] baseBusBefore = Files.readAllBytes(baseResults.resolve(stem + "_DF_bus.csv"));
        bridge.copyCase();

        JsonObject o = JsonParser.parseString(
                bridge.runAclfOnCopy("ieee", casePath, configPath, copyResults.toString(), copyStem))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("converged").getAsBoolean()).isTrue();
        assertThat(o.get("networkInfo").getAsString()).contains("Case name:").contains("_copy");
        for (String suffix : new String[] {
                "_DF_bus.csv", "_DF_branch.csv", "_DF_gen.csv", "_DF_load.csv", "_network_info.txt" }) {
            assertThat(copyResults.resolve(copyStem + suffix)).exists();
        }
        assertThat(Files.readAllBytes(baseResults.resolve(stem + "_DF_bus.csv")))
                .isEqualTo(baseBusBefore);
        assertThat(baseResults.resolve(copyStem + "_DF_bus.csv")).doesNotExist();
    }

    @Test
    void runAclfOnCopy_failsWithoutACopyOrForAnotherCase() throws Exception {
        bridge.loadCase("ieee", casePath);

        JsonObject noCopy = JsonParser.parseString(bridge.runAclfOnCopy(
                "ieee", casePath, configPath, tempDir.resolve("tmp").toString(), stem + "_copy"))
                .getAsJsonObject();
        assertThat(noCopy.get("ok").getAsBoolean()).isFalse();
        assertThat(noCopy.get("error").getAsString()).contains("no working copy");

        bridge.copyCase();
        JsonObject otherCase = JsonParser.parseString(bridge.runAclfOnCopy(
                "ieee", tempDir.resolve("other.ieee").toString(), configPath,
                tempDir.resolve("tmp").toString(), stem + "_copy")).getAsJsonObject();
        assertThat(otherCase.get("ok").getAsBoolean()).isFalse();
        assertThat(otherCase.get("error").getAsString()).contains("belongs to");
    }

    @Test
    void runGvyOnCopy_requiresTheCopyAndRefusesReload() throws Exception {
        bridge.loadCase("ieee", casePath);

        JsonObject noCopy = JsonParser.parseString(bridge.runGvySourceOnCopy(
                "ieee", casePath, "return aclfnet.getNoActiveBus()\n", false)).getAsJsonObject();
        assertThat(noCopy.get("ok").getAsBoolean()).isFalse();
        assertThat(noCopy.get("error").getAsString()).contains("no working copy");

        bridge.copyCase();
        JsonObject ran = JsonParser.parseString(bridge.runGvySourceOnCopy(
                "ieee", casePath, "return aclfnet.getNoActiveBus()\n", false)).getAsJsonObject();
        assertThat(ran.get("ok").getAsBoolean()).isTrue();
        assertThat(ran.get("returnValue").getAsString()).isEqualTo("14");

        JsonObject reload = JsonParser.parseString(bridge.runGvySourceOnCopy(
                "ieee", casePath, "return 1\n", true)).getAsJsonObject();
        assertThat(reload.get("ok").getAsBoolean()).isFalse();
        assertThat(reload.get("error").getAsString()).contains("reload replaces the base");
    }

    /**
     * A case folder with a {@code scripts/} directory, as the Host resolves scripts —
     * the bridge refuses any script outside it.
     */
    private Path caseWithScripts(String scriptName, String code) throws Exception {
        Path caseDir = Files.createDirectories(tempDir.resolve("case-" + scriptName.replace('.', '_')));
        Path caseFile = caseDir.resolve("ieee14.ieee");
        Files.copy(AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE), caseFile);
        Path scripts = Files.createDirectories(caseDir.resolve("scripts"));
        Files.writeString(scripts.resolve(scriptName), code);
        return caseDir;
    }

    @Test
    void runGvy_appliesAScriptFromTheCaseScriptsDir() throws Exception {
        Path caseDir = caseWithScripts("adj.gvy", """
                bus = aclfnet.getBus('Bus14');
                load = bus.getContributeLoad('Bus14-L1');
                load.loadCP = new Complex(0.18, 0.07);
                """);
        String casePath = caseDir.resolve("ieee14.ieee").toString();
        String scriptPath = caseDir.resolve("scripts/adj.gvy").toString();

        String json = bridge.runGvy("ieee", casePath, scriptPath, false);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("script").getAsString()).endsWith("adj.gvy");
        assertThat(o.get("buses").getAsInt()).isEqualTo(14);
        assertThat(o.get("loadMw").getAsDouble() - o.get("loadMwBefore").getAsDouble()).isCloseTo(3.1,
                org.assertj.core.data.Offset.offset(0.05));

        // The edit is visible to the other tools on the same held model.
        JsonObject info = JsonParser.parseString(bridge.summarize("net", null, 1)).getAsJsonObject();
        assertThat(info.get("ok").getAsBoolean()).isTrue();
    }

    @Test
    void runGvySource_evaluatesInlineCodeWithoutAFile() throws Exception {
        Path caseDir = caseWithScripts("unused.gvy", "aclfnet.id = 'unused'\n");
        String casePath = caseDir.resolve("ieee14.ieee").toString();

        String json = bridge.runGvySource("ieee", casePath, """
                bus = aclfnet.getBus('Bus14');
                load = bus.getContributeLoad('Bus14-L1');
                load.loadCP = new Complex(0.50, 0.30);
                """, false);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("script").getAsString()).isEqualTo("inline Groovy (4 lines)");
        assertThat(o.get("buses").getAsInt()).isEqualTo(14);
        assertThat(o.get("loadMw").getAsDouble() - o.get("loadMwBefore").getAsDouble()).isCloseTo(35.1,
                org.assertj.core.data.Offset.offset(0.05));

        // The inline edit lands on the same held model the other tools read.
        JsonObject info = JsonParser.parseString(bridge.summarize("net", null, 1)).getAsJsonObject();
        assertThat(info.get("ok").getAsBoolean()).isTrue();
    }

    @Test
    void runGvySource_reportsAScriptFailureWithItsLineAndRejectsEmptySource() throws Exception {
        Path caseDir = caseWithScripts("unused.gvy", "aclfnet.id = 'unused'\n");
        String casePath = caseDir.resolve("ieee14.ieee").toString();

        JsonObject broken = JsonParser.parseString(
                bridge.runGvySource("ieee", casePath, "aclfnet.noSuchThing = 1\n", false)).getAsJsonObject();
        assertThat(broken.get("ok").getAsBoolean()).isFalse();
        assertThat(broken.get("error").getAsString()).contains("noSuchThing");
        assertThat(broken.get("line").getAsInt()).isEqualTo(1);

        JsonObject empty = JsonParser.parseString(bridge.runGvySource("ieee", casePath, "  \n", false)).getAsJsonObject();
        assertThat(empty.get("ok").getAsBoolean()).isFalse();
        assertThat(empty.get("error").getAsString()).contains("empty");
    }

    @Test
    void inlineLabel_countsTheScriptLines() {
        assertThat(IpssAgentBridge.inlineLabel("x = 1")).isEqualTo("inline Groovy (1 line)");
        assertThat(IpssAgentBridge.inlineLabel("a\nb\nc")).isEqualTo("inline Groovy (3 lines)");
        assertThat(IpssAgentBridge.inlineLabel("a\n")).isEqualTo("inline Groovy (2 lines)");
        assertThat(IpssAgentBridge.inlineLabel("   ")).isEqualTo("inline Groovy");
        assertThat(IpssAgentBridge.inlineLabel(null)).isEqualTo("inline Groovy");
    }

    @Test
    void runGvy_rejectsAScriptOutsideTheScriptsDir() throws Exception {
        Path caseDir = caseWithScripts("adj.gvy", "aclfnet.id = 'x'\n");
        Path stray = Files.writeString(tempDir.resolve("stray.gvy"), "aclfnet.id = 'y'\n");

        String json = bridge.runGvy("ieee", caseDir.resolve("ieee14.ieee").toString(), stray.toString(), false);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("must live in");
    }

    @Test
    void runGvy_rejectsANonGvyFile() throws Exception {
        Path caseDir = caseWithScripts("adj.gvy", "aclfnet.id = 'x'\n");
        Path plain = Files.writeString(caseDir.resolve("scripts/readme.txt"), "not a script");

        String json = bridge.runGvy("ieee", caseDir.resolve("ieee14.ieee").toString(), plain.toString(), false);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains(".gvy");
    }

    @Test
    void runGvy_reportsAScriptFailureWithItsLine() throws Exception {
        Path caseDir = caseWithScripts("broken.gvy", """
                bus = aclfnet.getBus('Bus14');
                bus.noSuchProperty = 1;
                """);

        String json = bridge.runGvy("ieee", caseDir.resolve("ieee14.ieee").toString(),
                caseDir.resolve("scripts/broken.gvy").toString(), false);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).as(json).contains("noSuchProperty");
        assertThat(o.get("line").getAsInt()).isGreaterThan(0);
    }

    @Test
    void runGvy_reusesTheHeldModelUnlessReloadIsRequested() throws Exception {
        Path caseDir = caseWithScripts("bump.gvy", """
                load = aclfnet.getBus('Bus14').getContributeLoad('Bus14-L1');
                cp = load.loadCP;
                load.loadCP = new Complex(cp.real + 0.1, cp.imaginary);
                """);
        String casePath = caseDir.resolve("ieee14.ieee").toString();
        String scriptPath = caseDir.resolve("scripts/bump.gvy").toString();

        // IEEE 14 totals 259 MW; Bus14 holds 14.9 MW, so +0.1 pu is +10 MW.
        JsonObject first = JsonParser.parseString(bridge.runGvy("ieee", casePath, scriptPath, false))
                .getAsJsonObject();
        assertThat(first.get("loadMwBefore").getAsDouble()).isCloseTo(259.0, org.assertj.core.data.Offset.offset(1.0));
        assertThat(first.get("loadMw").getAsDouble()).as(first.toString()).isCloseTo(269.0, org.assertj.core.data.Offset.offset(1.0));

        // Without reload the held model keeps the edit, so the bump compounds.
        JsonObject again = JsonParser.parseString(bridge.runGvy("ieee", casePath, scriptPath, false))
                .getAsJsonObject();
        assertThat(again.get("loadMwBefore").getAsDouble()).isCloseTo(269.0, org.assertj.core.data.Offset.offset(1.0));
        assertThat(again.get("loadMw").getAsDouble()).isCloseTo(279.0, org.assertj.core.data.Offset.offset(1.0));

        // reload re-parses the case, so the mutation starts from the file's own value.
        JsonObject fresh = JsonParser.parseString(bridge.runGvy("ieee", casePath, scriptPath, true))
                .getAsJsonObject();
        assertThat(fresh.get("loadMwBefore").getAsDouble()).isCloseTo(259.0, org.assertj.core.data.Offset.offset(1.0));
        assertThat(fresh.get("loadMw").getAsDouble()).isCloseTo(269.0, org.assertj.core.data.Offset.offset(1.0));
    }

    @Test
    void summarize_returnsErrorWhenNoNetworkLoaded() {
        String json = bridge.summarize("net", null, 5);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("no loaded network");
    }
    @Test
    void summarize_supportsAllScopes() throws Exception {
        bridge.loadCase("ieee", casePath);
        bridge.runAclf("ieee", casePath, configPath, resultsDir.toString(), stem);

        for (String scope : new String[] {"net", "bus", "branch", "gen", "load"}) {
            String json = bridge.summarize(scope, "Lowest Bus Voltage", 3);
            JsonObject o = JsonParser.parseString(json).getAsJsonObject();
            assertThat(o.get("ok").getAsBoolean()).isTrue();
            assertThat(o.get("scope").getAsString()).isEqualTo(scope);
            assertThat(o.get("text").getAsString()).isNotBlank();
        }
    }

    @Test
    void summarize_usesHighVoltageComparatorWhenRequested() throws Exception {
        bridge.runAclf("ieee", casePath, configPath, resultsDir.toString(), stem);

        String json = bridge.summarize("bus", "Highest Bus Voltage", 3);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("text").getAsString()).isNotBlank();
    }

    @Test
    void runContingency_withoutContAndMonitorFiles_writesCsv() throws Exception {
        bridge.loadCase("ieee", casePath);

        String json = bridge.runContingency(
                "ieee", casePath, null, null, resultsDir.toString(), stem);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("contingencyFile").getAsString()).isEqualTo(stem + "_DF_contingency.csv");
        assertThat(resultsDir.resolve(stem + "_DF_contingency.csv")).exists();
    }

    @Test
    void runContingency_blankContAndMonitorPaths_useDefaults() throws Exception {
        String json = bridge.runContingency(
                "ieee", casePath, "", "  ", resultsDir.toString(), stem);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(resultsDir.resolve(stem + "_DF_contingency.csv")).exists();
    }

    /** An unknown mode is named, and the case is never touched. */
    @Test
    void runOptAdjWithConfig_rejectsAnUnknownMode() {
        String json = bridge.runOptAdjWithConfig("ieee", casePath, null, resultsDir.toString(), stem,
                false, "genAdjN2", "{}");
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString())
                .contains("unsupported optAdjType 'genAdjN2'")
                .contains("genAdjBaseCase|genAdjCA_N-1");
    }

    /**
     * The precondition the runner refuses on: the LP needs a P gen limit per control gen and the
     * scan needs rating MVA 1 per branch, and the IEEE 14 fixture has neither.
     */
    @Test
    void runOptAdjWithConfig_refusesACaseWithoutLimitsOrRatings() {
        String json = bridge.runOptAdjWithConfig("ieee", casePath, null, resultsDir.toString(), stem,
                true, "genAdjBaseCase", "{}");
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString())
                .containsAnyOf("have no P gen limit", "no rating MVA 1");
    }

    /** The success path through the bridge, on the IEEE 39 fixture with its limits applied. */
    @Test
    void runOptAdjWithConfig_redispatchWritesBothCsvs() throws Exception {
        Path caseDir = Files.createDirectories(tempDir.resolve("ieee39"));
        Path ieee39 = caseDir.resolve("ieee39.ieee");
        Files.copy(Path.of(AgentTestSupport.IEEE39_CASE).toAbsolutePath(), ieee39);
        Path scripts = Files.createDirectories(caseDir.resolve("scripts"));
        Files.writeString(scripts.resolve("limits.gvy"), """
                import org.interpss.numeric.datatype.LimitType

                aclfnet.busList.each { bus ->
                    if (bus.genP == 0.0) { bus.contributeGenList.clear() }
                }
                aclfnet.createAclfGenUIDLookupTable(true).values().each { gen ->
                    if (gen.name == "Bus39-G1") { gen.pGenLimit = new LimitType(10.0, 0.0) }
                    else if (gen.name == "Bus38-G1") { gen.pGenLimit = new LimitType(8.3, 0.0) }
                    else { gen.pGenLimit = new LimitType(7.0, 0.0) }
                }
                aclfnet.branchList.each { b -> b.ratingMva1 = b.isLine() ? 600.0 : 800.0 }
                return 'ieee39 fixture applied'
                """);
        String absCase = ieee39.toString();
        JsonObject applied = JsonParser.parseString(
                bridge.runGvy("ieee", absCase, scripts.resolve("limits.gvy").toString(), true))
                .getAsJsonObject();
        assertThat(applied.get("ok").getAsBoolean()).as(applied.toString()).isTrue();

        JsonObject o = JsonParser.parseString(bridge.runOptAdjWithConfig("ieee", absCase, null,
                resultsDir.toString(), "ieee39", false, "genAdjBaseCase", "{}"))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("optAdjType").getAsString()).isEqualTo("genAdjBaseCase");
        assertThat(o.get("scanLoadingThreshold").getAsDouble()).isEqualTo(50.0);
        assertThat(o.get("optAdjLoadingThreshold").getAsDouble()).isEqualTo(100.0);
        assertThat(o.get("overLimitBefore").getAsInt()).isPositive();
        assertThat(o.get("genFile").getAsString()).isEqualTo("ieee39_DF_optadj_gen.csv");
        assertThat(o.get("branchFile").getAsString()).isEqualTo("ieee39_DF_optadj_branch.csv");
        assertThat(o.get("configFile").getAsString()).isEqualTo("ieee39_optadj.json");
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve("ieee39_DF_optadj_branch.csv")).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve("ieee39_optadj.json")).exists().content().isNotEmpty();
        assertThat(o.get("optAdjSummary").getAsString()).contains("OptAdjSummary:");
    }

    /**
     * The IEEE 39 fixture parsed fresh with the P-gen limits and branch ratings OptAdj needs, so a
     * test can load it, copy it, and redispatch either side.
     */
    private String loadedIeee39WithLimits(String dirName) throws Exception {
        Path caseDir = Files.createDirectories(tempDir.resolve(dirName));
        Path ieee39 = caseDir.resolve("ieee39.ieee");
        Files.copy(Path.of(AgentTestSupport.IEEE39_CASE).toAbsolutePath(), ieee39);
        Path scripts = Files.createDirectories(caseDir.resolve("scripts"));
        Files.writeString(scripts.resolve("limits.gvy"), """
                import org.interpss.numeric.datatype.LimitType

                aclfnet.busList.each { bus ->
                    if (bus.genP == 0.0) { bus.contributeGenList.clear() }
                }
                aclfnet.createAclfGenUIDLookupTable(true).values().each { gen ->
                    if (gen.name == "Bus39-G1") { gen.pGenLimit = new LimitType(10.0, 0.0) }
                    else if (gen.name == "Bus38-G1") { gen.pGenLimit = new LimitType(8.3, 0.0) }
                    else { gen.pGenLimit = new LimitType(7.0, 0.0) }
                }
                aclfnet.branchList.each { b -> b.ratingMva1 = b.isLine() ? 600.0 : 800.0 }
                return 'ieee39 fixture applied'
                """);
        String absCase = ieee39.toString();
        JsonObject applied = JsonParser.parseString(
                bridge.runGvy("ieee", absCase, scripts.resolve("limits.gvy").toString(), true))
                .getAsJsonObject();
        assertThat(applied.get("ok").getAsBoolean()).as(applied.toString()).isTrue();
        // The apply-and-solve half passes the case's own config/aclf_run.json, exactly as the Host's
        // resolveAclfConfigPath does; an empty object keeps the runner's defaults.
        Path cfgDir = Files.createDirectories(caseDir.resolve("config"));
        Files.writeString(cfgDir.resolve("aclf_run.json"), "{}");
        return absCase;
    }

    /** The {@code config/aclf_run.json} a solve-after-redispatch test passes to the bridge. */
    private String aclfConfigFor(String dirName) {
        return tempDir.resolve(dirName).resolve("config").resolve("aclf_run.json").toString();
    }

    /**
     * The copy variant: the redispatch runs on the working copy and takes the caller's stem, so
     * the pair lands beside the copy's ACLF tables under the {@code _copy_} names and the base
     * result directory keeps no OptAdj files at all.
     */
    @Test
    void runOptAdjOnCopy_redispatchesTheCopyAndWritesCopyNames() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39copy");
        assertThat(JsonParser.parseString(bridge.copyCase()).getAsJsonObject().get("ok").getAsBoolean())
                .isTrue();

        Path copyResults = tempDir.resolve("results").resolve("copied");
        JsonObject o = JsonParser.parseString(bridge.runOptAdjOnCopy("ieee", absCase, null,
                copyResults.toString(), "ieee39_copy", "genAdjBaseCase", "{}"))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("optAdjType").getAsString()).isEqualTo("genAdjBaseCase");
        assertThat(o.get("genFile").getAsString()).isEqualTo("ieee39_copy_DF_optadj_gen.csv");
        assertThat(o.get("branchFile").getAsString()).isEqualTo("ieee39_copy_DF_optadj_branch.csv");
        assertThat(copyResults.resolve("ieee39_copy_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        assertThat(copyResults.resolve("ieee39_copy_DF_optadj_branch.csv")).exists().content().isNotEmpty();
        // The base result directory is untouched by the copy run.
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).doesNotExist();
        assertThat(resultsDir.resolve("ieee39_DF_optadj_branch.csv")).doesNotExist();
    }

    /**
     * The default (base) run is explicit since the copy variant exists: with a working copy in the
     * repository it still redispatches the base and writes the base-stem pair, so the two result
     * sets cannot silently swap.
     */
    @Test
    void runOptAdjWithConfig_redispatchesTheBaseEvenWhenACopyExists() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39base");
        assertThat(JsonParser.parseString(bridge.copyCase()).getAsJsonObject().get("ok").getAsBoolean())
                .isTrue();

        JsonObject o = JsonParser.parseString(bridge.runOptAdjWithConfig("ieee", absCase, null,
                resultsDir.toString(), "ieee39", false, "genAdjBaseCase", "{}"))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("genFile").getAsString()).isEqualTo("ieee39_DF_optadj_gen.csv");
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        assertThat(tempDir.resolve("results").resolve("copied").resolve("ieee39_copy_DF_optadj_gen.csv"))
                .doesNotExist();
    }

    /**
     * The apply-and-solve option: the LP's adjP is written back onto the base case, so a following
     * AC load flow sees a different dispatch and the ACLF tables land in the same results folder.
     */
    @Test
    void runOptAdjAndSolve_appliesTheDispatchAndSolvesTheBase() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39solve");

        JsonObject o = JsonParser.parseString(bridge.runOptAdjAndSolve("ieee", absCase, null,
                resultsDir.toString(), "ieee39", false, "genAdjBaseCase", "{}",
                aclfConfigFor("ieee39solve")))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("aclfRan").getAsBoolean()).isTrue();
        assertThat(o.get("aclfConverged").getAsBoolean()).isTrue();
        assertThat(o.get("networkInfo").getAsString()).contains("Loadflow converged: true");
        assertThat(resultsDir.resolve("ieee39_DF_bus.csv")).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve("ieee39_DF_branch.csv")).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        // The adjusted generator moved off its schedule: the CSV's largest row is applied.
        String genCsv = Files.readString(resultsDir.resolve("ieee39_DF_optadj_gen.csv"));
        String[] lines = genCsv.split("\\R");
        assertThat(lines.length).isGreaterThan(1);
        String[] first = lines[1].split(",");
        String name = first[0];
        double adjP = Double.parseDouble(first[2]);
        assertThat(adjP).isNotZero();
        JsonObject probe = JsonParser.parseString(bridge.runGvySource("ieee", absCase,
                "def g = aclfnet.createAclfGenUIDLookupTable(true).values().find { it.name == '"
                        + name + "' }; return (g.getGen().getReal() * 100)", false))
                .getAsJsonObject();
        assertThat(probe.get("ok").getAsBoolean()).as(probe.toString()).isTrue();
        double appliedMw = Double.parseDouble(probe.get("returnValue").getAsString());
        double scheduledMw = Double.parseDouble(first[1]);
        assertThat(appliedMw).isCloseTo(scheduledMw + adjP, within(0.05));
    }

    /** Without the option the schedule is untouched, so the two contracts stay distinct. */
    @Test
    void runOptAdjWithConfig_leavesTheScheduleAloneWithoutApply() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39noapply");

        JsonObject o = JsonParser.parseString(bridge.runOptAdjWithConfig("ieee", absCase, null,
                resultsDir.toString(), "ieee39", false, "genAdjBaseCase", "{}"))
                .getAsJsonObject();
        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.has("aclfRan")).isFalse();

        String genCsv = Files.readString(resultsDir.resolve("ieee39_DF_optadj_gen.csv"));
        String[] first = genCsv.split("\\R")[1].split(",");
        JsonObject probe = JsonParser.parseString(bridge.runGvySource("ieee", absCase,
                "def g = aclfnet.createAclfGenUIDLookupTable(true).values().find { it.name == '"
                        + first[0] + "' }; return (g.getGen().getReal() * 100)", false))
                .getAsJsonObject();
        assertThat(probe.get("ok").getAsBoolean()).as(probe.toString()).isTrue();
        assertThat(Double.parseDouble(probe.get("returnValue").getAsString()))
                .isCloseTo(Double.parseDouble(first[1]), within(0.05));
    }

    /**
     * The combined mode (the IEEE39_OptBoth sample): one basecase scan plus one N-1 scan, optimized
     * together, written under the `_both` infix — and its branch table carries BOTH families, so
     * some rows name an outage and some do not.
     */
    @Test
    void runOptAdjWithConfig_bothScansWriteTheBothPair() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39both");

        JsonObject o = JsonParser.parseString(bridge.runOptAdjWithConfig("ieee", absCase, null,
                resultsDir.toString(), "ieee39", false, "genAdjBoth", "{}"))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("optAdjType").getAsString()).isEqualTo("genAdjBoth");
        assertThat(o.get("scanLoadingThreshold").getAsDouble()).isEqualTo(80.0);
        assertThat(o.get("contingencies").getAsInt()).isPositive();
        assertThat(o.get("genFile").getAsString()).isEqualTo("ieee39_DF_optadj_gen.csv");
        assertThat(o.get("branchFile").getAsString()).isEqualTo("ieee39_DF_optadj_branch.csv");
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        String branchCsv = Files.readString(resultsDir.resolve("ieee39_DF_optadj_branch.csv"));
        String[] lines = branchCsv.split("\\R");
        assertThat(lines.length).isGreaterThan(1);
        // Basecase rows have an empty outageBranchId; N-1 rows name one. The combined file must carry
        // both, otherwise the mode silently degenerated into one of the other two.
        String[] header = lines[0].split(",", -1);
        assertThat(header[1]).isEqualTo("outageBranchId");
        // 0.9.10: `loadingType` sits directly after the outage and spells the family out.
        assertThat(header[2]).isEqualTo("loadingType");
        int withOutage = 0;
        int withoutOutage = 0;
        for (int i = 1; i < lines.length; i++) {
            String[] cols = lines[i].split(",", -1);
            boolean empty = cols[1].isBlank();
            assertThat(cols[2]).isEqualTo(empty ? "Basecase" : "N-1");
            if (empty) {
                withoutOutage++;
            } else {
                withOutage++;
            }
        }
        assertThat(withoutOutage).isPositive();
        assertThat(withOutage).isPositive();
    }

    /** The copy variant applies to the copy and writes both pairs under the copy stem. */
    @Test
    void runOptAdjOnCopyAndSolve_appliesToTheCopyAndWritesCopyTables() throws Exception {
        String absCase = loadedIeee39WithLimits("ieee39copysolve");
        assertThat(JsonParser.parseString(bridge.copyCase()).getAsJsonObject().get("ok").getAsBoolean())
                .isTrue();

        Path copyResults = tempDir.resolve("results").resolve("copied");
        JsonObject o = JsonParser.parseString(bridge.runOptAdjOnCopyAndSolve("ieee", absCase, null,
                copyResults.toString(), "ieee39_copy", "genAdjBaseCase", "{}",
                aclfConfigFor("ieee39copysolve")))
                .getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).as(o.toString()).isTrue();
        assertThat(o.get("aclfRan").getAsBoolean()).isTrue();
        assertThat(o.get("aclfConverged").getAsBoolean()).isTrue();
        assertThat(copyResults.resolve("ieee39_copy_DF_bus.csv")).exists().content().isNotEmpty();
        assertThat(copyResults.resolve("ieee39_copy_DF_optadj_gen.csv")).exists().content().isNotEmpty();
        assertThat(resultsDir.resolve("ieee39_DF_bus.csv")).doesNotExist();
        assertThat(resultsDir.resolve("ieee39_DF_optadj_gen.csv")).doesNotExist();
    }

    /** Without a working copy the copy variant refuses and names the fix. */
    @Test
    void runOptAdjOnCopy_failsWithoutACopy() {
        bridge.loadCase("ieee", casePath);

        JsonObject o = JsonParser.parseString(bridge.runOptAdjOnCopy("ieee", casePath, null,
                resultsDir.toString(), "ieee14_copy", "genAdjBaseCase", "{}")).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("no working copy; run interpss_case_copy first");
    }

    /** The copy variant keeps the same mode validation as the base variant. */
    @Test
    void runOptAdjOnCopy_rejectsAnUnknownMode() {
        bridge.loadCase("ieee", casePath);
        bridge.copyCase();

        JsonObject o = JsonParser.parseString(bridge.runOptAdjOnCopy("ieee", casePath, null,
                resultsDir.toString(), "ieee14_copy", "genAdjN2", "{}")).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("unsupported optAdjType 'genAdjN2'");
    }

    @Test
    void getNetworkInfo_returnsEmptyBeforeLoad() {
        assertThat(bridge.getNetworkInfo()).isEmpty();
    }

    @Test
    void getNetworkInfo_returnsFormattedTextAfterLoad() {
        bridge.loadCase("ieee", casePath);

        assertThat(bridge.getNetworkInfo()).contains("Number of Active Buses:");
    }

    @Test
    void clear_resetsCachedNetwork() throws Exception {
        bridge.loadCase("ieee", casePath);
        assertThat(bridge.getNetworkInfo()).isNotEmpty();

        bridge.clear();

        assertThat(bridge.getNetworkInfo()).isEmpty();
        String json = bridge.summarize("net", null, 5);
        assertThat(JsonParser.parseString(json).getAsJsonObject().get("ok").getAsBoolean()).isFalse();
    }

    @Test
    void copyCase_failsWhenNothingIsLoaded() {
        JsonObject o = JsonParser.parseString(bridge.copyCase()).getAsJsonObject();

        assertThat(o.get("ok").getAsBoolean()).isFalse();
        assertThat(o.get("error").getAsString()).contains("no loaded network");
        assertThat(bridge.hasWorkingCopy()).isFalse();
    }

    @Test
    void copyCase_createsWorkingCopyAndMutationsLeaveBaseIntact() throws Exception {
        Path caseDir = caseWithScripts("unused.gvy", "aclfnet.id = 'unused'\n");
        String heldCase = caseDir.resolve("ieee14.ieee").toString();
        bridge.loadCase("ieee", heldCase);

        JsonObject copied = JsonParser.parseString(bridge.copyCase()).getAsJsonObject();
        assertThat(copied.get("ok").getAsBoolean()).isTrue();
        assertThat(copied.get("usingCopy").getAsBoolean()).isTrue();
        assertThat(copied.get("copyName").getAsString()).endsWith("_copy");
        assertThat(copied.get("busCount").getAsInt()).isEqualTo(14);
        assertThat(bridge.hasWorkingCopy()).isTrue();

        double loadBefore = JsonParser.parseString(
                bridge.runGvySource("ieee", heldCase, "return aclfnet.getBus('Bus14')"
                        + ".getContributeLoad('Bus14-L1').loadCP.real\n", false))
                .getAsJsonObject().get("returnValue").getAsDouble();

        JsonObject mutated = JsonParser.parseString(bridge.runGvySource("ieee", heldCase, """
                bus = aclfnet.getBus('Bus14');
                load = bus.getContributeLoad('Bus14-L1');
                load.loadCP = new Complex(0.50, 0.30);
                """, false)).getAsJsonObject();
        assertThat(mutated.get("ok").getAsBoolean()).isTrue();
        assertThat(mutated.get("loadMw").getAsDouble() - mutated.get("loadMwBefore").getAsDouble())
                .isCloseTo(35.1, org.assertj.core.data.Offset.offset(0.05));
        assertThat(bridge.hasWorkingCopy()).isTrue();

        // Refreshing the copy from the base restores the pre-mutation load.
        JsonObject refreshed = JsonParser.parseString(bridge.copyCase()).getAsJsonObject();
        assertThat(refreshed.get("ok").getAsBoolean()).isTrue();
        double loadAfterRefresh = JsonParser.parseString(
                bridge.runGvySource("ieee", heldCase, "return aclfnet.getBus('Bus14')"
                        + ".getContributeLoad('Bus14-L1').loadCP.real\n", false))
                .getAsJsonObject().get("returnValue").getAsDouble();
        assertThat(loadAfterRefresh).isCloseTo(loadBefore, org.assertj.core.data.Offset.offset(1e-9));
    }

    @Test
    void copyCase_clearedByReloadOrLoad() throws Exception {
        Path caseDir = caseWithScripts("bump.gvy", """
                load = aclfnet.getBus('Bus14').getContributeLoad('Bus14-L1');
                cp = load.loadCP;
                load.loadCP = new Complex(cp.real + 0.1, cp.imaginary);
                """);
        String heldCase = caseDir.resolve("ieee14.ieee").toString();
        String scriptPath = caseDir.resolve("scripts/bump.gvy").toString();

        bridge.loadCase("ieee", heldCase);
        assertThat(JsonParser.parseString(bridge.copyCase()).getAsJsonObject().get("ok").getAsBoolean()).isTrue();
        assertThat(bridge.hasWorkingCopy()).isTrue();

        JsonObject reloaded = JsonParser.parseString(
                bridge.runGvy("ieee", heldCase, scriptPath, true)).getAsJsonObject();
        assertThat(reloaded.get("ok").getAsBoolean()).isTrue();
        assertThat(bridge.hasWorkingCopy()).isFalse();

        assertThat(JsonParser.parseString(bridge.copyCase()).getAsJsonObject().get("ok").getAsBoolean()).isTrue();
        assertThat(bridge.hasWorkingCopy()).isTrue();

        bridge.loadCase("ieee", heldCase);
        assertThat(bridge.hasWorkingCopy()).isFalse();
    }

    @Test
    @org.junit.jupiter.api.condition.EnabledIf("org.interpss.agent.ReportCliTest#ieee14ResultExists")
    void runReport_returnsMarkdownForIeee14() throws Exception {
        org.interpss.agent.util.ProjectPaths paths = org.interpss.agent.util.ProjectPaths.discover();
        String json = bridge.runReport(
                "nerc", "IEEE 14-Bus System", paths.projectRoot().toString(), "data/ieee/Ieee14Bus/result", null);
        JsonObject o = JsonParser.parseString(json).getAsJsonObject();
        assertThat(o.get("ok").getAsBoolean()).isTrue();
        assertThat(o.get("markdown").getAsString())
                .contains("NERC TPL-001-5 Transmission System Planning Performance");
        assertThat(o.get("reportFile").getAsString()).isEqualTo("NERC_TPL_001_5_Report.md");
        assertThat(paths.resolveWspace("data/ieee/Ieee14Bus/result/NERC_TPL_001_5_Report.md")).exists();
    }
}
