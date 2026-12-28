package org.interpss.agent.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;

import org.interpss.agent.input.IeeeFileAdapter;
import org.interpss.agent.support.AgentTestSupport;
import org.junit.jupiter.api.Test;

import com.google.gson.JsonObject;
import com.interpss.core.aclf.AclfNetwork;

class QueryContractTest {

    @Test
    void unknownIdAndMissingResultsCarryStableCodes() throws Exception {
        Path caseFile = AgentTestSupport.copyResourceToTemp("cases/ieee14/ieee14.ieee");
        AclfNetwork net = IeeeFileAdapter.createAclfNet(caseFile.toString());
        NetworkQuery.QueryContext ctx = new NetworkQuery.QueryContext(caseFile.toString(), false);

        assertThatThrownBy(() -> NetworkQuery.entity(net, ctx, "Bus", "Bus999"))
                .isInstanceOf(QueryException.class)
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.UNKNOWN_ID);
        assertThatThrownBy(() -> NetworkQuery.contingencyContext(net, ctx, caseFile.getParent().resolve("missing"),
                "ieee14", null, null, 100.0))
                .isInstanceOf(QueryException.class)
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.MISSING_RESULTS);
        assertThatThrownBy(() -> StudyQuery.voltageContext(net, ctx, "Bus14", "nerc_p0", null, null))
                .isInstanceOf(QueryException.class)
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.NOT_SOLVED);
        assertThatThrownBy(() -> StudyQuery.substation(net, ctx, "1"))
                .isInstanceOf(QueryException.class)
                .extracting(e -> ((QueryException) e).code())
                .isEqualTo(QueryContract.NOT_NODE_BREAKER);
    }

    @Test
    void errorJsonIncludesCodeAndPinnedVersions() {
        JsonObject error = QueryContract.error(QueryException.noCase());
        assertThat(error.get("ok").getAsBoolean()).isFalse();
        assertThat(error.get("errorCode").getAsString()).isEqualTo(QueryContract.NO_CASE);
        assertThat(error.get("contractVersion").getAsInt()).isEqualTo(QueryContract.CONTRACT_VERSION);
        assertThat(error.get("vocabularyVersion").getAsInt()).isEqualTo(QueryContract.VOCABULARY_VERSION);
    }
}
