// IEEE 14 low-voltage fixture: store a 0.95–1.05 pu case voltage band on every bus.
// The CDF file itself has no voltage-limit fields. Absolute assignments are safe to re-run.

import org.interpss.numeric.datatype.LimitType

aclfnet.busList.each { bus ->
	bus.vLimit = new LimitType(1.05, 0.95)
}

return aclfnet.busList.size() + " buses limited to 0.95-1.05 pu"
