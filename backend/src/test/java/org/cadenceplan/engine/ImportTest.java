package org.cadenceplan.engine;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.junit.After;
import org.junit.Test;

/** MS Project files (.mpp, MSPDI .xml) open through the engine's MicrosoftImporter and save as .pod. */
public class ImportTest {
	private static final Path TESTDATA = Paths.get(System.getProperty("cadence.root", "..")).resolve("openproj_exchange/testdata").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void mppOpensAndSavesAsPod() throws Exception {
		check(TESTDATA.resolve("New Product.mpp"));
	}

	@Test
	public void mspdiXmlOpensAndSavesAsPod() throws Exception {
		check(TESTDATA.resolve("New Product.xml"));
	}

	private void check(Path file) throws Exception {
		OpenProject p = engine.open(file);
		Dto.Snapshot s = ops.snapshot(p.id());
		assertFalse(file + " has tasks", s.tasks().isEmpty());
		assertFalse(file + " has resources", s.resources().isEmpty());
		assertNull("imports are not bound to a .pod yet", p.file());
		Path pod = Files.createTempFile("import-", ".pod");
		try {
			engine.save(p, pod);
			assertTrue(Files.size(pod) > 0);
		} finally {
			Files.deleteIfExists(pod);
		}
	}
}
