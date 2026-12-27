package org.interpss.agent.query;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import org.interpss.numeric.datatype.LimitType;

import com.interpss.core.aclf.AclfBranch;
import com.interpss.core.aclf.AclfGen;
import com.interpss.core.aclf.AclfNetwork;

/**
 * SHA-256 of the live-network facts that contingency loading depends on:
 * branch ratings and status, plus generator P limits. Groovy and OptAdj mutate
 * the in-memory network without rewriting the case file, so file timestamps
 * cannot tell a later reader whether a contingency CSV is still current.
 */
public final class NetworkFingerprint {

    private NetworkFingerprint() {
    }

    public static String of(AclfNetwork net) {
        if (net == null) {
            throw new IllegalArgumentException("network is required");
        }
        List<String> lines = new ArrayList<>();
        for (AclfBranch branch : net.getBranchList()) {
            lines.add("branch|" + branch.getId()
                    + "|active=" + branch.isActive()
                    + "|rateA=" + format(branch.getRatingMvaA())
                    + "|rateB=" + format(branch.getRatingMvaB()));
        }
        Map<String, AclfGen> gens = net.createAclfGenUIDLookupTable(false);
        for (Map.Entry<String, AclfGen> entry : gens.entrySet()) {
            AclfGen gen = entry.getValue();
            LimitType limit = gen.getPGenLimit();
            String pMin = limit == null ? "none" : format(limit.getMin());
            String pMax = limit == null ? "none" : format(limit.getMax());
            lines.add("gen|" + entry.getKey()
                    + "|active=" + gen.isActive()
                    + "|pMin=" + pMin
                    + "|pMax=" + pMax);
        }
        lines.sort(String::compareTo);
        String payload = String.join("\n", lines) + "\n";
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(payload.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required", e);
        }
    }

    private static String format(double value) {
        return String.format(java.util.Locale.ROOT, "%.6f", value);
    }
}
