package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;
import static org.junit.Assert.assertTrue;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** Dialogs the desktop app would show are returned with the snapshot instead of being lost. */
public class EngineMessagesTest {
	@After
	public void closeAll() {
		for (OpenProject p : Engine.get().list()) Engine.get().close(p);
	}

	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@Test
	public void startBeforeProjectStartReportsTheAutoAcceptedConfirmation() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot s = ops.snapshot(id);
		assertTrue("plain snapshot carries no messages", s.messages().isEmpty());
		Dto.Task t = s.tasks().stream().filter(x -> !x.summary()).findFirst().orElseThrow();
		Dto.Snapshot after = ops.updateTask(id, t.uid(), Map.of("start", s.project().start() - 10L * 86_400_000));
		assertFalse("confirmation surfaced", after.messages().isEmpty());
		assertTrue(after.messages().get(0).level().equals("answered-ok"));
		assertTrue("undo is offered for it", after.project().undoLabel() != null);
	}

	@Test
	public void circularLinkIsRejectedWithTheEngineMessage() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot s = ops.snapshot(id);
		Dto.Task a = s.tasks().stream().filter(x -> !x.summary() && !x.predecessors().isEmpty()).findFirst().orElseThrow();
		long pred = a.predecessors().get(0).predecessorUid();
		Dto.Task p = s.tasks().stream().filter(x -> x.uid() == pred).findFirst().orElseThrow();
		try {
			ops.updateTask(id, p.uid(), Map.of("predecessors", String.valueOf(a.id())));
			fail("a circular link must be rejected");
		} catch (EngineException e) {
			assertTrue(e.getMessage(), e.getMessage().contains("("));
		}
		assertEquals(p.predecessorsText(), ops.snapshot(id).tasks().stream().filter(x -> x.uid() == p.uid()).findFirst().orElseThrow().predecessorsText());
	}

	@Test
	public void newProjectsGetUniqueNames() {
		OpenProject a = engine.create("Plan");
		OpenProject b = engine.create("Plan");
		assertEquals("Plan 2", b.project().getName());
		try {
			ops.renameProject(b.id(), "Plan");
			fail("duplicate name must be refused");
		} catch (EngineException expected) {
			assertTrue(expected.getMessage().contains("Plan"));
		}
		engine.save(b, b.file() == null ? tmp() : b.file()); // still saveable: it is in the portfolio
		assertTrue(a != b);
	}

	private static Path tmp() {
		try {
			Path f = java.nio.file.Files.createTempFile("uniq-", ".pod");
			f.toFile().deleteOnExit();
			return f;
		} catch (java.io.IOException e) {
			throw new RuntimeException(e);
		}
	}

	@Test
	public void sameProjectFromAnotherFileIsRefused() throws Exception {
		OpenProject p = engine.open(SAMPLE);
		Path copy = java.nio.file.Files.createTempFile("dup-", ".pod");
		try {
			java.nio.file.Files.copy(SAMPLE, copy, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
			assertEquals("same file reuses the open project", p.id(), engine.open(SAMPLE).id());
			try {
				engine.open(copy);
				fail("second copy of the same project must be refused");
			} catch (EngineException expected) {
				assertTrue(expected.getMessage().contains("Ciérralo"));
			}
		} finally {
			java.nio.file.Files.deleteIfExists(copy);
		}
	}
}
