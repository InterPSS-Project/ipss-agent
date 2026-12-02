package org.interpss.agent.model;

import com.interpss.core.aclf.AclfNetwork;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * SimuModelRepository holds the AclfNetwork base case and an optional working
 * copy created by {@link #copyAclfNetBase()}.
 */

public class SimuModelRepository {
	private static final Logger log = LoggerFactory.getLogger(SimuModelRepository.class);

	// AclfNetwork base-case cache
	private AclfNetwork aclfNetBase;

	// Working copy of the base case (jsonCopy), when present
	private AclfNetwork aclfNetCopy;

	/**
	 * Constructor for DataModelRepository.
	 *
	 */
	public SimuModelRepository() {
	}

	public AclfNetwork getAclfNetBase() {
		return aclfNetBase;
	}

	public AclfNetwork getAclfNetCopy() {
		return this.aclfNetCopy;
	}

	public void setAclfNetBase(AclfNetwork baseAclfNet) {
		if (baseAclfNet != null) {
			log.info("Setting ACLF network base case: {}", baseAclfNet.getName());
		} else {
			log.info("Clearing ACLF network base case");
		}
		this.aclfNetBase = baseAclfNet;
		// A re-parse / clear must not leave a stale working copy active.
		this.aclfNetCopy = null;
	}

	/**
	 * Deep-copy the base case into the working-copy slot via {@code jsonCopy()}.
	 *
	 * @return {@code true} when a copy was created; {@code false} when no base is loaded
	 */
	public boolean copyAclfNetBase() {
		if (aclfNetBase == null) {
			log.error("ACLF network base case is null");
			return false;
		}
		this.aclfNetCopy = aclfNetBase.jsonCopy();
		this.aclfNetCopy.setName(aclfNetBase.getName() + "_copy");
		log.info("Copied ACLF network base case to: {}", aclfNetCopy.getName());
		return true;
	}
}
