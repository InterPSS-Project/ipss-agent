package org.interpss.agent.report;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;

import org.interpss.agent.support.ReportTestSupport;
import org.interpss.agent.util.ProjectPaths;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class NercContingencySummaryTest {

    private static final Clock FIXED_CLOCK =
            Clock.fixed(Instant.parse("2020-01-01T12:00:00Z"), ZoneId.of("UTC"));
    private static final String HEADER =
            "BranchID,BranchName,BranchCode,IsXfmr,ContingencyName,OutageBranchId,OutageBranchName,"
                    + "BasecaseFlowMW,PostFlowMW,LineRatingMW,LoadingPercent\n";

    @TempDir
    Path tempDir;

    private Path resultDir;
    private ProjectPaths paths;

    private String reportForIeee14() throws Exception {
        ReportConfig config = ReportConfig.load(paths.projectRoot());
        return NercTplReportGenerator.generate(paths, config, "IEEE 14-Bus System",
                ReportTestSupport.IEEE14_RESULT, FIXED_CLOCK).markdown();
    }

    private void installIeee14() throws Exception {
        paths = ReportTestSupport.createReportProjectLayout(tempDir);
        ReportTestSupport.installFixtures(paths, "ieee14", ReportTestSupport.IEEE14_RESULT);
        resultDir = paths.resolveWspace(ReportTestSupport.IEEE14_RESULT);
    }

    private void writeCsv(String rows) throws Exception {
        Files.writeString(resultDir.resolve("ieee14_DF_contingency.csv"), HEADER + rows);
    }

    private static String overloadRow() {
        return "BR1,Branch 1,,false,C1,BR2,Outage 2,100,120,100,120\n";
    }

    @Test
    void headerOnlyResultWithSummaryIsReportedAsCompletedZeroOverloadScan() throws Exception {
        installIeee14();
        writeCsv("");
        new ContingencyRunSummary(90, 18, 20, 0).write(resultDir, "ieee14");

        String report = reportForIeee14();

        assertThat(report)
                .contains("Contingency analysis was performed on **18 unique N-1 contingencies**")
                .contains("monitoring **20** branch flow conditions")
                .contains("Post-Contingency Overloads")
                .contains("**No post-contingency thermal overloads detected.**")
                .contains("18** N-1 contingencies evaluated across **20** monitored branches")
                .doesNotContain("No contingency analysis data")
                .doesNotContain("screening totals unavailable");
    }

    @Test
    void nonEmptyResultUsesPersistedScreenedAndMonitoredTotalsNotViolationRowCount() throws Exception {
        installIeee14();
        writeCsv(overloadRow());
        new ContingencyRunSummary(90, 18, 20, 1).write(resultDir, "ieee14");

        String report = reportForIeee14();

        assertThat(report)
                .contains("Contingency analysis was performed on **18 unique N-1 contingencies**")
                .contains("monitoring **20** branch flow conditions")
                .contains("**1 post-contingency overloads** detected")
                .doesNotContain("No contingency analysis data");
        assertThat(report).doesNotContain("18 N-1 contingencies from 1");
    }

    @Test
    void legacyHeaderOnlyResultIsPresentButTotalsAreExplicitlyUnavailable() throws Exception {
        installIeee14();
        writeCsv("");

        String report = reportForIeee14();

        assertThat(report)
                .contains("Result present; screening totals unavailable")
                .contains("No overload rows were listed in the result CSV")
                .contains("P1 Thermal Status: INCONCLUSIVE")
                .doesNotContain("No contingency analysis data")
                .doesNotContain("P1 thermal criteria PASS");
    }

    @Test
    void legacyNonEmptyResultStillReportsListedViolations() throws Exception {
        installIeee14();
        writeCsv(overloadRow());

        String report = reportForIeee14();

        assertThat(report)
                .contains("Result present; screening totals unavailable")
                .contains("**1 post-contingency overloads** are listed in the result CSV")
                .contains("P1 Thermal Status: **FAIL**")
                .doesNotContain("No contingency analysis data");
    }

    @Test
    void mismatchedSummaryWarnsAndDoesNotClaimCompliance() throws Exception {
        installIeee14();
        writeCsv(overloadRow());
        new ContingencyRunSummary(90, 18, 20, 0).write(resultDir, "ieee14");

        String report = reportForIeee14();

        assertThat(report)
                .contains("Summary warning:")
                .contains("contingency summary lists 0 result rows but the CSV contains 1")
                .contains("P1 Thermal Status: **FAIL**")
                .doesNotContain("No contingency analysis data");
    }

    @Test
    void screeningThresholdAboveReportCriterionIsNotReportedAsPass() throws Exception {
        installIeee14();
        writeCsv("");
        new ContingencyRunSummary(150, 18, 20, 0).write(resultDir, "ieee14");

        String report = reportForIeee14();

        assertThat(report)
                .contains("screening threshold of **150.0%**")
                .contains("P1 Thermal Status: INCONCLUSIVE")
                .doesNotContain("P1 thermal criteria PASS")
                .doesNotContain("**P1 Thermal Status: PASS**");
    }
}
