package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** Manual leveling: overallocation report from the engine's work distribution, leveling delays it schedules. */
public class LevelingTest {
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Leveling leveling = new Leveling(engine, ops);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void reportsOverallocatedResourcesAndTheirTasks() {
		String id = engine.open(SAMPLE).id();
		Dto.Overallocation o = leveling.overallocations(id);
		assertFalse("the sample has overallocations", o.resources().isEmpty());
		Dto.Snapshot s = ops.snapshot(id);
		for (Dto.ResourceOverload r : o.resources()) {
			assertFalse(r.periods().isEmpty());
			for (Dto.OverloadPeriod p : r.periods()) {
				assertTrue(p.peakHours() > p.capacityHours());
				assertTrue(p.end() >= p.start());
			}
			for (Long uid : r.taskUids())
				assertTrue("task " + uid + " is assigned to " + r.name(),
						s.assignments().stream().anyMatch(a -> a.taskUid() == uid && a.resourceUid() == r.resourceUid()));
		}
	}

	@Test
	public void levelingDelayMovesTheTaskAndClearRestoresIt() throws Exception {
		String id = engine.open(SAMPLE).id();
		long uid = leveling.overallocations(id).taskUids().get(0);
		Dto.Task before = task(ops.snapshot(id), uid);
		assertEquals(0, before.levelingDelay());

		Dto.Task delayed = task(ops.updateTask(id, uid, Map.of("levelingDelay", "5ed")), uid);
		assertEquals(5L * 86_400_000L, delayed.levelingDelay());
		assertTrue("start moves later", delayed.start() > before.start());

		Path file = Files.createTempFile("leveling-", ".pod");
		try {
			OpenProject p = engine.find(id);
			engine.save(p, file);
			engine.close(p);
			String reopened = engine.open(file).id();
			long row = delayed.id(); // uids are renumbered on load; the row number is stable
			Dto.Task again = byRow(ops.snapshot(reopened), row);
			assertEquals("delay persists in the .pod", delayed.levelingDelay(), again.levelingDelay());
			assertEquals(delayed.start(), again.start());

			Dto.Snapshot cleared = leveling.clear(reopened);
			assertEquals(0, byRow(cleared, row).levelingDelay());
			assertEquals(before.start(), byRow(cleared, row).start());
			assertEquals("Quitar redistribución", cleared.project().undoLabel());

			assertEquals(delayed.levelingDelay(), byRow(ops.undo(reopened), row).levelingDelay());
		} finally {
			Files.deleteIfExists(file);
		}
	}

	private static Dto.Task byRow(Dto.Snapshot s, long row) {
		return s.tasks().stream().filter(t -> t.id() == row).findFirst().orElseThrow();
	}

	private static Dto.Task task(Dto.Snapshot s, long uid) {
		return s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow();
	}
}
