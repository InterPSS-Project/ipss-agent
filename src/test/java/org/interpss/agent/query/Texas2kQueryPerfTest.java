package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import org.interpss.agent.input.PsseFileAdapter;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfBus;
import com.interpss.core.aclf.AclfNetwork;

class Texas2kQueryPerfTest {

    @TempDir
    Path tempDir;

    @Test
    void texas2kReadOnlyQueriesStayBounded() throws Exception {
        String casePath = AgentTestSupport.projectRootPath(AgentTestSupport.TEXAS2K_CASE).toString();
        String configPath = AgentTestSupport.projectRootPath(AgentTestSupport.DEFAULT_ACLF_CONFIG).toString();
        AclfNetwork net = PsseFileAdapter.createAclfNet(casePath);
        Path resultsDir = tempDir.resolve("result");
        Files.createDirectories(resultsDir);

        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(casePath, false);
        assertThat(net.getNoActiveBus()).isEqualTo(2000);

        String busId = firstActiveBusId(net);
        long entityStart = System.nanoTime();
        JsonObject entity = NetworkQuery.entity(net, ctx, "Bus", busId);
        long entityMs = (System.nanoTime() - entityStart) / 1_000_000L;
        assertThat(entity.get("ok").getAsBoolean()).isTrue();
        assertThat(entity.get("id").getAsString()).isEqualTo(busId);
        assertThat(entityMs).isLessThan(2_000L);

        AclfBranch branch = firstActiveBranch(net);
        long neighborhoodStart = System.nanoTime();
        JsonObject neighborhood = NetworkQuery.neighborhood(net, ctx, "Branch", branch.getId(), 2, null);
        long neighborhoodMs = (System.nanoTime() - neighborhoodStart) / 1_000_000L;
        assertThat(neighborhood.getAsJsonArray("buses").size()).isPositive();
        assertThat(neighborhoodMs).isLessThan(2_000L);

        assertThatThrownBy(() -> StudyQuery.substation(net, ctx, null))
                .isInstanceOf(QueryException.class)
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.NOT_NODE_BREAKER);

        assertThatThrownBy(() -> NetworkQuery.contingencyContext(net, ctx, resultsDir, "texas2k",
                null, null, 100.0))
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.MISSING_RESULTS);

        AclfRunner.runOnNet(net, configPath, resultsDir, "texas2k");
        assertThat(net.isLfConverged()).isTrue();

        long voltageStart = System.nanoTime();
        JsonObject voltage = StudyQuery.voltageContext(net, ctx, null, "nerc_p0", null, null);
        long voltageMs = (System.nanoTime() - voltageStart) / 1_000_000L;
        assertThat(voltage.get("ok").getAsBoolean()).isTrue();
        assertThat(voltage.get("outsideCount").getAsInt()).isGreaterThanOrEqualTo(0);
        assertThat(voltage.getAsJsonArray("busesOutsideBand").size())
                .isLessThanOrEqualTo(QueryContract.MAX_OUTSIDE_BUSES);
        if (voltage.get("outsideCount").getAsInt() > QueryContract.MAX_OUTSIDE_BUSES) {
            assertThat(voltage.get("truncated").getAsBoolean()).isTrue();
        } else {
            assertThat(voltage.get("truncated").getAsBoolean()).isFalse();
        }
        assertThat(voltageMs).isLessThan(5_000L);

        JsonObject tight = StudyQuery.voltageContext(net, ctx, null, null, 0.999, 1.0001);
        assertThat(tight.get("outsideCount").getAsInt()).isGreaterThan(QueryContract.MAX_OUTSIDE_BUSES);
        assertThat(tight.getAsJsonArray("busesOutsideBand").size()).isEqualTo(QueryContract.MAX_OUTSIDE_BUSES);
        assertThat(tight.get("truncated").getAsBoolean()).isTrue();

        Path root = AgentTestSupport.projectRootPath("");
        long studyStart = System.nanoTime();
        JsonObject study = ProcessQuery.studyContext(net, net, ctx, root, resultsDir, "texas2k", null);
        long studyMs = (System.nanoTime() - studyStart) / 1_000_000L;
        assertThat(study.getAsJsonObject("readiness").getAsJsonObject("ca").get("ratedBranches").getAsInt())
                .isPositive();
        assertThat(studyMs).isLessThan(5_000L);

        long aclfStart = System.nanoTime();
        JsonObject aclf = ProcessQuery.aclfContext(net, ctx, root, busId);
        long aclfMs = (System.nanoTime() - aclfStart) / 1_000_000L;
        JsonObject balance = aclf.getAsJsonObject("reactiveBalance");
        assertThat(Math.abs(balance.get("residualMvar").getAsDouble())).isLessThan(1.0);
        assertThat(aclf.getAsJsonObject("generatorsAtQLimit").getAsJsonArray("rows").size())
                .isLessThanOrEqualTo(QueryContract.MAX_ROWS);
        assertThat(aclf.getAsJsonObject("loadsServedShort").getAsJsonArray("rows").size())
                .isLessThanOrEqualTo(QueryContract.MAX_ROWS);
        assertThat(aclfMs).isLessThan(5_000L);

        long senStart = System.nanoTime();
        JsonObject sen = StudyQuery.sensitivity(net, ctx, "BRANCH_FLOW", busId, branch.getId(), null);
        long senMs = (System.nanoTime() - senStart) / 1_000_000L;
        assertThat(sen.get("ok").getAsBoolean()).isTrue();
        assertThat(sen.get("unit").getAsString()).isEqualTo("pu/pu");
        assertThat(senMs).isLessThan(20_000L);

        StringBuilder csv = new StringBuilder("BranchID,OutageBranchId,PostFlowMW,LineRatingMW,LoadingPercent\n");
        List<AclfBranch> lines = new ArrayList<>();
        for (AclfBranch candidate : net.getBranchList()) {
            if (candidate.isActive() && !candidate.isGroundBranch() && !candidate.isConnect2RefBus()) {
                lines.add(candidate);
            }
            if (lines.size() == 20) {
                break;
            }
        }
        for (int i = 0; i + 1 < lines.size(); i += 2) {
            csv.append(lines.get(i).getId()).append(',').append(lines.get(i + 1).getId())
                    .append(",100,90,111\n");
        }
        Files.writeString(resultsDir.resolve("texas2k_DF_contingency.csv"), csv);
        long cgsfStart = System.nanoTime();
        JsonObject cgsf = StudyQuery.contingencyContextWithCgsf(net, ctx, resultsDir, "texas2k",
                null, null, 100.0, StudyQuery.DEFAULT_CGSF_THRESHOLD);
        long cgsfMs = (System.nanoTime() - cgsfStart) / 1_000_000L;
        assertThat(cgsf.get("rowCount").getAsInt()).isEqualTo(10);
        int listed = 0;
        for (int i = 0; i < 10; i++) {
            JsonObject list = cgsf.getAsJsonArray("rows").get(i).getAsJsonObject()
                    .getAsJsonObject("highCgsfGenerators");
            assertThat(list.getAsJsonArray("rows").size()).isLessThanOrEqualTo(QueryContract.MAX_ROWS);
            listed += list.get("count").getAsInt();
        }
        assertThat(listed).isPositive();
        assertThat(cgsfMs).isLessThan(20_000L);

        System.out.println("Texas2K query ms: entity=" + entityMs
                + " cgsf=" + cgsfMs
                + " neighborhood=" + neighborhoodMs
                + " voltage=" + voltageMs
                + " ptdf=" + senMs
                + " study=" + studyMs
                + " aclf=" + aclfMs
                + " outsideCount=" + voltage.get("outsideCount").getAsInt());
    }

    private static AclfBranch firstActiveBranch(AclfNetwork net) {
        for (AclfBranch branch : net.getBranchList()) {
            if (branch.isActive()) {
                return branch;
            }
        }
        throw new IllegalStateException("Texas 2K has no active branch");
    }

    private static String firstActiveBusId(AclfNetwork net) {
        for (AclfBus bus : net.getBusList()) {
            if (bus.isActive()) {
                return bus.getId();
            }
        }
        throw new IllegalStateException("Texas 2K has no active bus");
    }
}
