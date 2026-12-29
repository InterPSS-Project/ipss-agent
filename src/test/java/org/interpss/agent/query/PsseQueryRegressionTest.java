package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.nio.file.Files;
import java.nio.file.Path;

import org.interpss.agent.input.PsseFileAdapter;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfNetwork;

class PsseQueryRegressionTest {

    @TempDir
    Path tempDir;

    @Test
    void ieee9PsseCaseSupportsEntityAndNeighborhoodQueries() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp(AgentTestSupport.PSSE9_CASE);
        Path aclfConfig = AgentTestSupport.copyResourceToTemp(AgentTestSupport.IEEE14_ACLF_CONFIG);
        AclfNetwork net = PsseFileAdapter.createAclfNet(caseFile.toString());
        Path resultsDir = tempDir.resolve("result");
        Files.createDirectories(resultsDir);
        AclfRunner.runOnNet(net, aclfConfig.toString(), resultsDir, "ieee9");
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);

        assertThat(net.getNoActiveBus()).isEqualTo(9);
        assertThat(net.isLfConverged()).isTrue();

        JsonObject bus1 = NetworkQuery.entity(net, ctx, "Bus", "Bus1");
        assertThat(bus1.get("ok").getAsBoolean()).isTrue();
        assertThat(bus1.get("type").getAsString()).isEqualTo("Bus");
        assertThat(bus1.get("id").getAsString()).isEqualTo("Bus1");

        AclfBranch branch = firstActiveBranch(net);
        String reversed = branch.getToBusId() + "->" + branch.getFromBusId()
                + "(" + branch.getCircuitNumber() + ")";
        JsonObject entity = NetworkQuery.entity(net, ctx, "Branch", reversed);
        assertThat(entity.get("type").getAsString()).isEqualTo("Branch");
        assertThat(entity.get("id").getAsString()).isEqualTo(branch.getId());
        if (!reversed.equals(branch.getId())) {
            assertThat(entity.get("storedId").getAsBoolean()).isFalse();
        }

        JsonObject neighborhood = NetworkQuery.neighborhood(net, ctx, "Bus", "Bus4", 1, null);
        assertThat(neighborhood.getAsJsonArray("branches").size()).isPositive();

        JsonObject voltage = StudyQuery.voltageContext(net, ctx, "Bus1", "nerc_p1", null, null);
        assertThat(voltage.getAsJsonObject("bus").get("voltageMagPu").getAsDouble()).isCloseTo(1.04, within(0.02));
    }

    private static AclfBranch firstActiveBranch(AclfNetwork net) {
        for (AclfBranch branch : net.getBranchList()) {
            if (branch.isActive()) {
                return branch;
            }
        }
        throw new IllegalStateException("IEEE 9 has no active branch");
    }
}
