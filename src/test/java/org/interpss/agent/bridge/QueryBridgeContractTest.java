package org.interpss.agent.bridge;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;

import org.interpss.agent.query.QueryContract;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

class QueryBridgeContractTest {

    @TempDir
    Path tempDir;

    @Test
    void queryToolsReturnExplicitErrorCodes() throws Exception {
        IpssAgentBridge bridge = new IpssAgentBridge();

        JsonObject noCase = JsonParser.parseString(
                bridge.getNetworkEntity("ieee", "", "Bus", "Bus1")).getAsJsonObject();
        assertThat(noCase.get("ok").getAsBoolean()).isFalse();
        assertThat(noCase.get("errorCode").getAsString()).isEqualTo(QueryContract.NO_CASE);
        assertThat(noCase.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);

        String casePath = AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString();
        JsonObject loaded = JsonParser.parseString(bridge.loadCase("ieee", casePath)).getAsJsonObject();
        assertThat(loaded.get("ok").getAsBoolean()).isTrue();

        JsonObject unknown = JsonParser.parseString(
                bridge.getNetworkEntity("ieee", casePath, "Bus", "Bus999")).getAsJsonObject();
        assertThat(unknown.get("ok").getAsBoolean()).isFalse();
        assertThat(unknown.get("errorCode").getAsString()).isEqualTo(QueryContract.UNKNOWN_ID);

        JsonObject untyped = JsonParser.parseString(
                bridge.getNetworkEntity("ieee", casePath, "", "Bus1")).getAsJsonObject();
        assertThat(untyped.get("errorCode").getAsString()).isEqualTo(QueryContract.INVALID_ARGUMENT);

        JsonObject missing = JsonParser.parseString(
                bridge.getContingencyContext("ieee", casePath,
                        casePath + "-missing-results", "ieee14", "", "", 100.0)).getAsJsonObject();
        assertThat(missing.get("ok").getAsBoolean()).isFalse();
        assertThat(missing.get("errorCode").getAsString()).isEqualTo(QueryContract.MISSING_RESULTS);

        JsonObject entity = JsonParser.parseString(
                bridge.getNetworkEntity("ieee", casePath, "Bus", "Bus1")).getAsJsonObject();
        assertThat(entity.get("ok").getAsBoolean()).isTrue();
        assertThat(entity.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);
        assertThat(entity.get("vocabularyVersion").getAsInt()).isEqualTo(QueryContract.VOCABULARY_VERSION);
        assertThat(entity.get("storedId").getAsBoolean()).isTrue();

        JsonObject ids = JsonParser.parseString(
                bridge.getNetworkEntityIds("ieee", casePath, "Bus", "Bus1", 10)).getAsJsonObject();
        assertThat(ids.get("ok").getAsBoolean()).isTrue();
        assertThat(ids.get("type").getAsString()).isEqualTo("Bus");
        assertThat(ids.get("source").getAsString()).isEqualTo("live-network");
        assertThat(ids.getAsJsonArray("items").toString()).contains("\"id\":\"Bus1\"");

        JsonObject neighborhood = JsonParser.parseString(
                bridge.getNeighborhood("ieee", casePath, "Bus", "Bus1", 1, "")).getAsJsonObject();
        assertThat(neighborhood.get("ok").getAsBoolean()).isTrue();
        assertThat(neighborhood.get("type").getAsString()).isEqualTo("Bus");
        JsonObject untypedNeighborhood = JsonParser.parseString(
                bridge.getNeighborhood("ieee", casePath, "", "Bus1", 1, "")).getAsJsonObject();
        assertThat(untypedNeighborhood.get("errorCode").getAsString()).isEqualTo(QueryContract.INVALID_ARGUMENT);

        String root = AgentTestSupport.projectRootPath("").toString();
        String results = casePath + "-missing-results";
        JsonObject study = JsonParser.parseString(
                bridge.getStudyContext("ieee", casePath, root, results, "ieee14", "")).getAsJsonObject();
        assertThat(study.get("ok").getAsBoolean()).isTrue();
        assertThat(study.get("workingCopyExists").getAsBoolean()).isFalse();
        JsonObject aclf = JsonParser.parseString(
                bridge.getAclfContext("ieee", casePath, root, "Bus1")).getAsJsonObject();
        assertThat(aclf.get("ok").getAsBoolean()).isTrue();
        JsonObject optadj = JsonParser.parseString(
                bridge.getOptAdjResult("ieee", casePath, results, "ieee14", "")).getAsJsonObject();
        assertThat(optadj.get("errorCode").getAsString()).isEqualTo(QueryContract.MISSING_RESULTS);
        JsonObject band = JsonParser.parseString(bridge.getSensitivityWithBand(
                "ieee", casePath, "QVOLTAGE", "Bus14", "Bus14", "", 0.9, 0.91)).getAsJsonObject();
        assertThat(band.get("errorCode").getAsString()).isEqualTo(QueryContract.NOT_SOLVED);

        JsonObject cgsf = JsonParser.parseString(bridge.getCgsfSensitivity(
                "ieee", casePath, "Bus3", "Bus2->Bus3(1)", "", "Bus2->Bus4(1)")).getAsJsonObject();
        assertThat(cgsf.get("ok").getAsBoolean()).isTrue();
        assertThat(cgsf.get("type").getAsString()).isEqualTo("CGSF");
        assertThat(cgsf.get("outageBranchId").getAsString()).isEqualTo("Bus2->Bus4(1)");

        Files.writeString(tempDir.resolve("ieee14_DF_contingency.csv"),
                "BranchID,OutageBranchId,PostFlowMW,LineRatingMW,LoadingPercent\n"
                        + "Bus2->Bus3(1),Bus2->Bus4(1),100,90,111\n");
        JsonObject highCgsf = JsonParser.parseString(bridge.getContingencyContextWithCgsf(
                "ieee", casePath, tempDir.toString(), "ieee14", "", "", 100.0, 0.1)).getAsJsonObject();
        assertThat(highCgsf.get("ok").getAsBoolean()).isTrue();
        assertThat(highCgsf.get("cgsfThreshold").getAsDouble()).isEqualTo(0.1);
        assertThat(highCgsf.getAsJsonArray("rows").get(0).getAsJsonObject()
                .getAsJsonObject("highCgsfGenerators").get("count").getAsInt()).isPositive();

        JsonObject redispatch = JsonParser.parseString(bridge.getRedispatchContext(
                "ieee", casePath, tempDir.toString(), "ieee14", "", "", 100.0, 0.1)).getAsJsonObject();
        assertThat(redispatch.get("ok").getAsBoolean()).isTrue();
        assertThat(redispatch.get("cgsfThreshold").getAsDouble()).isEqualTo(0.1);
        assertThat(redispatch.getAsJsonArray("rows").get(0).getAsJsonObject()
                .getAsJsonObject("highCgsfGenerators").getAsJsonArray("rows").get(0).getAsJsonObject()
                .has("swing")).isTrue();

        bridge.copyCase();
        JsonObject copied = JsonParser.parseString(
                bridge.getStudyContext("ieee", casePath, root, results, "ieee14", "")).getAsJsonObject();
        assertThat(copied.get("workingCopyExists").getAsBoolean()).isTrue();
        assertThat(copied.get("net").getAsString()).isEqualTo("copy");
    }

    @Test
    void optAdjResultPrefersTheCopyTablePairWhenPresent() throws Exception {
        IpssAgentBridge bridge = new IpssAgentBridge();
        String casePath = AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString();
        bridge.loadCase("ieee", casePath);
        Path results = tempDir.resolve("result");
        Files.createDirectories(results.resolve("copied"));
        String genHeader = "genName,genP,adjP,limitMax,limitMin\n";
        String branchHeader = "branchId,outageBranchId,loadingType,limitMW,baseFlowMW,loadingBeforePct,"
                + "shiftedFlowMWAfter,loadingAfterPct\n";
        Files.writeString(results.resolve("ieee14_DF_optadj_gen.csv"),
                genHeader + "Bus2-G1,40.0,1.0,100.0,0.0\n");
        Files.writeString(results.resolve("ieee14_DF_optadj_branch.csv"),
                branchHeader + "Bus1->Bus2(1),,Basecase,100,110,110,0,100\n");

        JsonObject base = JsonParser.parseString(
                bridge.getOptAdjResult("ieee", casePath, results.toString(), "ieee14", "")).getAsJsonObject();
        assertThat(base.get("ok").getAsBoolean()).as(base.toString()).isTrue();
        assertThat(base.get("resultDir").getAsString()).isEqualTo(results.toString());
        assertThat(base.get("stem").getAsString()).isEqualTo("ieee14");

        Files.writeString(results.resolve("copied/ieee14_copy_DF_optadj_gen.csv"),
                genHeader + "Bus2-G1,40.0,5.0,100.0,0.0\n");
        Files.writeString(results.resolve("copied/ieee14_copy_DF_optadj_branch.csv"),
                branchHeader + "Bus1->Bus2(1),,Basecase,100,110,110,0,100\n");

        JsonObject copy = JsonParser.parseString(
                bridge.getOptAdjResult("ieee", casePath, results.toString(), "ieee14", "")).getAsJsonObject();
        assertThat(copy.get("ok").getAsBoolean()).as(copy.toString()).isTrue();
        assertThat(copy.get("resultDir").getAsString()).isEqualTo(results.resolve("copied").toString());
        assertThat(copy.get("stem").getAsString()).isEqualTo("ieee14_copy");
        assertThat(copy.getAsJsonObject("generators").getAsJsonArray("rows").get(0).getAsJsonObject()
                .get("adjPMw").getAsDouble()).isEqualTo(5.0);
    }
}
