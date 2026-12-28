package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;

import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.runner.AclfRunner;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfNetwork;

class Ieee118QueryTest {

    @TempDir
    Path tempDir;

    private AclfNetwork net;
    private NetworkQuery.QueryContext ctx;

    @BeforeEach
    void setUp() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee118/ieee118.ieee");
        Path aclfConfig = AgentTestSupport.copyResourceToTemp("cases/ieee118/config/aclf_run.json");
        net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        Path resultsDir = tempDir.resolve("result");
        Files.createDirectories(resultsDir);
        AclfRunner.runOnNet(net, aclfConfig.toString(), resultsDir, "ieee118");
        ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);
    }

    @Test
    void ieee118RegressionCoversEntityNeighborhoodAndVoltage() {
        assertThat(net.getNoActiveBus()).isEqualTo(118);
        assertThat(net.isLfConverged()).isTrue();

        JsonObject bus1 = NetworkQuery.entity(net, ctx, "Bus", "Bus1");
        assertThat(bus1.get("ok").getAsBoolean()).isTrue();
        assertThat(bus1.get("type").getAsString()).isEqualTo("Bus");
        assertThat(bus1.get("id").getAsString()).isEqualTo("Bus1");
        assertThat(bus1.get("storedId").getAsBoolean()).isTrue();
        assertThat(bus1.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);
        assertThat(bus1.getAsJsonObject("fields").get("nomVoltV").getAsDouble()).isEqualTo(1000.0);

        AclfBranch first = net.getBranch("Bus1", "Bus2", "1");
        assertThat(first).isNotNull();
        JsonObject reversed = NetworkQuery.entity(net, ctx, "Branch", "Bus2->Bus1(1)");
        assertThat(reversed.get("id").getAsString()).isEqualTo(first.getId());
        assertThat(reversed.get("storedId").getAsBoolean()).isFalse();

        JsonObject neighborhood = NetworkQuery.neighborhood(net, ctx, "Bus", "Bus1", 1, null);
        assertThat(neighborhood.getAsJsonArray("buses").size()).isGreaterThan(1);

        JsonObject voltage = StudyQuery.voltageContext(net, ctx, "Bus1", "nerc_p0", null, null);
        assertThat(voltage.get("ok").getAsBoolean()).isTrue();
        assertThat(voltage.getAsJsonObject("bus").get("voltageUnit").getAsString()).isEqualTo("pu");
        assertThat(voltage.getAsJsonObject("bus").get("voltageMagPu").getAsDouble()).isGreaterThan(0.9);

        JsonObject listed = StudyQuery.voltageContext(net, ctx, null, "nerc_p0", null, null);
        assertThat(listed.get("outsideCount").getAsInt()).isGreaterThanOrEqualTo(0);
        assertThat(listed.get("truncated").getAsBoolean()).isFalse();

        assertThatThrownBy(() -> NetworkQuery.entity(net, ctx, "Bus", "Bus999"))
                .isInstanceOf(QueryException.class)
                .hasMessageContaining("unknown ID");
        assertThatThrownBy(() -> StudyQuery.substation(net, ctx, "1"))
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.NOT_NODE_BREAKER);
    }
}
