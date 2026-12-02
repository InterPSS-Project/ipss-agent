package org.interpss.agent.model;

import static org.assertj.core.api.Assertions.assertThat;

import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;

import com.interpss.core.aclf.AclfNetwork;

class SimuModelRepositoryTest {

    @Test
    void getAclfNetBase_initiallyNull() {
        SimuModelRepository repo = new SimuModelRepository();
        assertThat(repo.getAclfNetBase()).isNull();
        assertThat(repo.getAclfNetCopy()).isNull();
    }

    @Test
    void setAclfNetBase_roundTripsLoadedNetwork() throws Exception {
        SimuModelRepository repo = new SimuModelRepository();
        AclfNetwork net = IeeeFileAdapter.createAclfNet(
                AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString());

        repo.setAclfNetBase(net);

        assertThat(repo.getAclfNetBase()).isSameAs(net);
        assertThat(repo.getAclfNetBase().getNoActiveBus()).isEqualTo(net.getNoActiveBus());
    }

    @Test
    void copyAclfNetBase_createsDistinctNamedCopy() throws Exception {
        SimuModelRepository repo = new SimuModelRepository();
        AclfNetwork net = IeeeFileAdapter.createAclfNet(
                AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString());
        String baseName = net.getName() == null ? "" : net.getName();
        repo.setAclfNetBase(net);

        assertThat(repo.copyAclfNetBase()).isTrue();

        AclfNetwork copy = repo.getAclfNetCopy();
        assertThat(copy).isNotNull().isNotSameAs(net);
        assertThat(copy.getName()).isEqualTo(baseName + "_copy");
        assertThat(copy.getNoActiveBus()).isEqualTo(net.getNoActiveBus());
        assertThat(repo.getAclfNetBase()).isSameAs(net);
    }

    @Test
    void copyAclfNetBase_failsWhenBaseIsNull() {
        SimuModelRepository repo = new SimuModelRepository();

        assertThat(repo.copyAclfNetBase()).isFalse();
        assertThat(repo.getAclfNetCopy()).isNull();
    }

    @Test
    void setAclfNetBase_clearsPriorCopy() throws Exception {
        SimuModelRepository repo = new SimuModelRepository();
        AclfNetwork net = IeeeFileAdapter.createAclfNet(
                AgentTestSupport.absoluteResourcePath(AgentTestSupport.IEEE14_CASE).toString());
        repo.setAclfNetBase(net);
        assertThat(repo.copyAclfNetBase()).isTrue();
        assertThat(repo.getAclfNetCopy()).isNotNull();

        repo.setAclfNetBase(net);

        assertThat(repo.getAclfNetCopy()).isNull();
        assertThat(repo.getAclfNetBase()).isSameAs(net);
    }
}
