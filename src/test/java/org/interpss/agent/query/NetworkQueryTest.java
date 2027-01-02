package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;

import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.report.ContingencyRunSummary;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.runner.ContingencyRunner;
import org.interpss.agent.runner.GvyScriptRunner;
import org.interpss.agent.runner.config.CaRunConfig;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfLoad;
import com.interpss.core.aclf.AclfNetwork;

class NetworkQueryTest {

    @TempDir
    Path tempDir;

    private AclfNetwork net;
    private NetworkQuery.QueryContext ctx;
    private Path resultsDir;

    @BeforeEach
    void setUp() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee39/ieee39.ieee");
        Path script = AgentTestSupport.copyResourceToTemp("cases/ieee39/scripts/ieee39_limit_setup.gvy");
        Path aclfConfig = AgentTestSupport.copyResourceToTemp("cases/ieee39/config/aclf_run.json");
        net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        GvyScriptRunner.runOnNet(net, script);
        resultsDir = tempDir.resolve("result");
        Files.createDirectories(resultsDir);
        AclfRunner.runOnNet(net, aclfConfig.toString(), resultsDir, "ieee39");
        CaRunConfig config = CaRunConfig.fromJson(
                Files.readString(AgentTestSupport.resourcePath("cases/ieee39/config/ca_run.json")),
                "IEEE 39 fixture");
        ContingencyRunner.runOnNet(net, resultsDir, "ieee39", null, null, config);
        ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);
    }

    @Test
    void fixtureReproducesTheCommittedContingencyCounts() throws Exception {
        JsonObject expected = JsonParser.parseString(
                Files.readString(AgentTestSupport.resourcePath("cases/ieee39/expected_answers.json")))
                .getAsJsonObject();
        ContingencyRunSummary.Lookup lookup = ContingencyRunSummary.read(resultsDir, "ieee39",
                expected.getAsJsonObject("counts").get("resultRows").getAsInt());
        assertThat(lookup.warning()).isNull();
        assertThat(lookup.summary().contingencies())
                .isEqualTo(expected.getAsJsonObject("counts").get("contingencies").getAsInt());
        assertThat(lookup.summary().monitoredBranches())
                .isEqualTo(expected.getAsJsonObject("counts").get("monitoredBranches").getAsInt());
        assertThat(ContingencyRunSummary.readFingerprint(resultsDir, "ieee39")).isEqualTo(NetworkFingerprint.of(net));
        assertThat(ContingencyRunSummary.readRatingProvider(resultsDir, "ieee39")).isEqualTo("RATING_B");
    }

    @Test
    void reverseBranchIdResolvesToTheCanonicalDirectionalId() {
        JsonObject entity = NetworkQuery.entity(net, ctx, "Branch", "Bus15->Bus16(1)");
        assertThat(entity.get("ok").getAsBoolean()).isTrue();
        assertThat(entity.get("type").getAsString()).isEqualTo("Branch");
        assertThat(entity.get("id").getAsString()).isEqualTo("Bus16->Bus15(1)");
        assertThat(entity.get("storedId").getAsBoolean()).isFalse();
        assertThat(entity.get("storedIdNote").getAsString()).contains("not a stored branch ID");
        assertThat(entity.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);
        assertThat(entity.getAsJsonObject("fields").get("rateAMva").getAsDouble()).isEqualTo(600.0);
        assertThat(entity.getAsJsonObject("fields").get("rateBMva").getAsDouble()).isCloseTo(690.0, within(1e-6));

        JsonObject stored = NetworkQuery.entity(net, ctx, "Branch", "Bus16->Bus15(1)");
        assertThat(stored.get("storedId").getAsBoolean()).isTrue();
    }

    @Test
    void busVoltageIsReturnedInVolts() {
        JsonObject entity = NetworkQuery.entity(net, ctx, "Bus", "Bus16");
        assertThat(entity.getAsJsonObject("fields").get("nomVoltV").getAsDouble()).isEqualTo(100000.0);
        assertThat(entity.getAsJsonObject("fields").get("nomVoltUnit").getAsString()).isEqualTo("V");
    }

    @Test
    void generatorPmaxIsReturnedInPu() {
        JsonObject entity = NetworkQuery.entity(net, ctx, "Generator", "Bus31-G1");
        assertThat(entity.get("type").getAsString()).isEqualTo("Generator");
        assertThat(entity.getAsJsonObject("fields").get("pMaxPu").getAsDouble()).isEqualTo(7.0);
        assertThat(entity.getAsJsonObject("fields").get("pLimitUnit").getAsString()).isEqualTo("pu");
    }

    @Test
    void entityTypeSeparatesObjectsThatShareAnId() {
        AclfLoad load = net.createAclfLoadUIDLookupTable(false).values().stream()
                .filter(candidate -> "Bus3-L1".equals(candidate.getName()))
                .findFirst().orElseThrow();
        load.setName("Bus16");

        JsonObject bus = NetworkQuery.entity(net, ctx, "Bus", "Bus16");
        assertThat(bus.get("type").getAsString()).isEqualTo("Bus");
        assertThat(bus.getAsJsonObject("fields").has("nomVoltV")).isTrue();

        JsonObject shared = NetworkQuery.entity(net, ctx, "Load", "Bus16");
        assertThat(shared.get("type").getAsString()).isEqualTo("Load");
        assertThat(shared.get("id").getAsString()).isEqualTo("Bus16");
        assertThat(shared.getAsJsonObject("fields").get("bus").getAsString()).isEqualTo("Bus3");

        JsonObject study = NetworkQuery.entity(net, ctx, "StudyCase", "StudyCase");
        assertThat(study.get("type").getAsString()).isEqualTo("StudyCase");
    }

    @Test
    void entityLookupSearchesOnlyTheRequestedType() {
        assertThatThrownBy(() -> NetworkQuery.entity(net, ctx, "Generator", "Bus16"))
                .isInstanceOfSatisfying(QueryException.class,
                        e -> assertThat(e.code()).isEqualTo(QueryContract.UNKNOWN_ID));
        for (String type : new String[] {null, " ", "ContingencyResult"}) {
            assertThatThrownBy(() -> NetworkQuery.entity(net, ctx, type, "Bus16"))
                    .isInstanceOfSatisfying(QueryException.class,
                            e -> assertThat(e.code()).isEqualTo(QueryContract.INVALID_ARGUMENT));
        }
    }

    @Test
    void entityIdSearchFiltersByTypeAndKeepsTheFullMatchCount() {
        JsonObject buses = NetworkQuery.entityIds(net, ctx, "Bus", "16", 100);
        assertThat(buses.get("ok").getAsBoolean()).isTrue();
        assertThat(buses.get("type").getAsString()).isEqualTo("Bus");
        assertThat(buses.get("source").getAsString()).isEqualTo("live-network");
        assertThat(buses.getAsJsonArray("items").toString())
                .contains("\"id\":\"Bus16\"", "\"entityType\":\"Bus\"");
        assertThat(buses.get("matchCount").getAsInt()).isGreaterThanOrEqualTo(1);

        JsonObject branches = NetworkQuery.entityIds(net, ctx, "Branch", "Bus16->Bus15", 10);
        assertThat(branches.getAsJsonArray("items").toString()).contains("Bus16->Bus15(1)");
        JsonObject generators = NetworkQuery.entityIds(net, ctx, "Generator", "Bus31-G1", 10);
        assertThat(generators.getAsJsonArray("items").toString()).contains("Bus31-G1");

        JsonObject page = NetworkQuery.entityIds(net, ctx, "Bus", "", 5);
        assertThat(page.get("limit").getAsInt()).isEqualTo(5);
        assertThat(page.getAsJsonArray("items").size()).isEqualTo(5);
        assertThat(page.get("count").getAsInt()).isEqualTo(5);
        assertThat(page.get("matchCount").getAsInt()).isGreaterThan(5);
        assertThat(page.get("truncated").getAsBoolean()).isTrue();

        assertThatThrownBy(() -> NetworkQuery.entityIds(net, ctx, "Bus", "", 0))
                .isInstanceOfSatisfying(QueryException.class,
                        e -> assertThat(e.code()).isEqualTo(QueryContract.INVALID_ARGUMENT));
        assertThatThrownBy(() -> NetworkQuery.entityIds(net, ctx, "NotAType", "", 10))
                .isInstanceOfSatisfying(QueryException.class,
                        e -> assertThat(e.code()).isEqualTo(QueryContract.INVALID_ARGUMENT));
    }

    @Test
    void twoHopNeighborhoodAfterTheNamedOutageFindsTheExpectedGenerators() {
        JsonObject neighborhood = NetworkQuery.neighborhood(net, ctx, "Branch", "Bus8->Bus5(1)", 2,
                "Bus7->Bus6(1)");
        Set<String> gens = new HashSet<>();
        JsonArray generators = neighborhood.getAsJsonArray("generators");
        for (int i = 0; i < generators.size(); i++) {
            JsonObject gen = generators.get(i).getAsJsonObject();
            gens.add(gen.get("id").getAsString() + "@" + gen.get("hops").getAsInt());
        }
        assertThat(gens).contains("Bus31-G1@2", "Bus39-G1@2");
        assertThat(neighborhood.get("outageBranchId").getAsString()).isEqualTo("Bus7->Bus6(1)");
    }

    @Test
    void neighborhoodStartsFromTheRequestedEntityType() {
        AclfLoad load = net.createAclfLoadUIDLookupTable(false).values().stream()
                .filter(candidate -> "Bus3-L1".equals(candidate.getName()))
                .findFirst().orElseThrow();
        load.setName("Bus16");

        JsonObject fromBus = NetworkQuery.neighborhood(net, ctx, "Bus", "Bus16", 0, null);
        assertThat(fromBus.get("type").getAsString()).isEqualTo("Bus");
        assertThat(fromBus.getAsJsonArray("buses").get(0).getAsJsonObject().get("id").getAsString())
                .isEqualTo("Bus16");

        JsonObject fromLoad = NetworkQuery.neighborhood(net, ctx, "Load", "Bus16", 0, null);
        assertThat(fromLoad.get("type").getAsString()).isEqualTo("Load");
        assertThat(fromLoad.getAsJsonArray("buses").get(0).getAsJsonObject().get("id").getAsString())
                .isEqualTo("Bus3");

        assertThatThrownBy(() -> NetworkQuery.neighborhood(net, ctx, "Generator", "Bus16", 1, null))
                .isInstanceOfSatisfying(QueryException.class,
                        e -> assertThat(e.code()).isEqualTo(QueryContract.UNKNOWN_ID));
        for (String type : new String[] {null, " ", "StudyCase", "NBSwitch"}) {
            assertThatThrownBy(() -> NetworkQuery.neighborhood(net, ctx, type, "Bus16", 1, null))
                    .isInstanceOfSatisfying(QueryException.class,
                            e -> assertThat(e.code()).isEqualTo(QueryContract.INVALID_ARGUMENT));
        }
    }

    @Test
    void contingencyContextListsTheSevenOverloads() throws Exception {
        JsonObject expected = JsonParser.parseString(
                Files.readString(AgentTestSupport.resourcePath("cases/ieee39/expected_answers.json")))
                .getAsJsonObject();
        JsonObject context = NetworkQuery.contingencyContext(net, ctx, resultsDir, "ieee39",
                null, null, 100.0);
        assertThat(context.get("ok").getAsBoolean()).isTrue();
        assertThat(context.get("mayBeStale").getAsBoolean()).isFalse();
        assertThat(context.get("ratingProvider").getAsString()).isEqualTo("RATING_B");
        assertThat(context.get("rowCount").getAsInt()).isEqualTo(7);

        Set<String> actual = new HashSet<>();
        JsonArray rows = context.getAsJsonArray("rows");
        for (int i = 0; i < rows.size(); i++) {
            JsonObject row = rows.get(i).getAsJsonObject();
            actual.add(row.get("outageBranchId").getAsString() + " -> " + row.get("monitoredBranchId").getAsString());
            assertThat(row.get("postFlowUnit").getAsString()).isEqualTo("MW");
            assertThat(row.get("overloaded").getAsBoolean()).isTrue();
            assertThat(row.has("nearbyGenerators")).isFalse();
        }
        Set<String> wanted = new HashSet<>();
        JsonArray overloads = expected.getAsJsonArray("overloads");
        for (int i = 0; i < overloads.size(); i++) {
            JsonObject row = overloads.get(i).getAsJsonObject();
            wanted.add(row.get("outageBranchId").getAsString() + " -> " + row.get("monitoredBranchId").getAsString());
        }
        assertThat(actual).isEqualTo(wanted);
    }

    @Test
    void nearLimitRowIsNotReturnedAtTheOverloadThreshold() throws Exception {
        JsonObject context = NetworkQuery.contingencyContext(net, ctx, resultsDir, "ieee39",
                "Bus13->Bus10(1)", "Bus11->Bus10(1)", 100.0);
        assertThat(context.get("rowCount").getAsInt()).isZero();

        JsonObject near = NetworkQuery.contingencyContext(net, ctx, resultsDir, "ieee39",
                "Bus13->Bus10(1)", "Bus11->Bus10(1)", 90.0);
        assertThat(near.get("rowCount").getAsInt()).isEqualTo(1);
        JsonObject row = near.getAsJsonArray("rows").get(0).getAsJsonObject();
        assertThat(row.get("loadingPct").getAsDouble()).isCloseTo(94.1, within(0.05));
        assertThat(row.get("ratingMw").getAsDouble()).isEqualTo(690.0);
        assertThat(row.get("overloaded").getAsBoolean()).isFalse();
        assertThat(row.get("nearLimit").getAsBoolean()).isTrue();
    }

    @Test
    void unknownIdAndMissingResultsAreExplicitErrors() {
        assertThatThrownBy(() -> NetworkQuery.entity(net, ctx, "Bus", "Bus999"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("unknown ID");
        assertThatThrownBy(() -> NetworkQuery.contingencyContext(net, ctx, tempDir.resolve("missing"),
                "ieee39", null, null, 100.0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("missing contingency results");
    }

    @Test
    void ratingChangeMakesTheContingencyResultStale() throws Exception {
        AclfBranch branch = net.getBranch("Bus16->Bus15(1)");
        branch.setRatingMva1(branch.getRatingMva1() + 10.0);
        JsonObject context = NetworkQuery.contingencyContext(net, ctx, resultsDir, "ieee39",
                null, null, 100.0);
        assertThat(context.get("mayBeStale").getAsBoolean()).isTrue();
        assertThat(context.get("staleReason").getAsString()).contains("fingerprint");
    }
}
