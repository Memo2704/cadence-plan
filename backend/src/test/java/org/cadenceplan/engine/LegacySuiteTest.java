package org.cadenceplan.engine;

import static org.junit.Assert.assertTrue;

import org.junit.BeforeClass;
import org.junit.Test;
import org.junit.runner.JUnitCore;
import org.junit.runner.Result;
import org.junit.runner.notification.Failure;

/**
 * Runs the original repository's tests unchanged. They were never wired into a build target
 * and assume the session/job queue that the desktop GUI sets up at start-up, so the engine
 * is bootstrapped first (the same way the server does it).
 */
public class LegacySuiteTest {
	@BeforeClass
	public static void boot() {
		Engine.get();
	}

	@Test
	public void originalTestsPass() throws Exception {
		Result r = JUnitCore.runClasses(Class.forName("test.com.projity.exchange.MicrosoftImporterTest"));
		StringBuilder msg = new StringBuilder();
		for (Failure f : r.getFailures()) msg.append(f.getTestHeader()).append(": ").append(f.getTrace()).append('\n');
		assertTrue(msg.toString(), r.wasSuccessful());
		assertTrue("no original tests ran", r.getRunCount() > 0);
	}
}
