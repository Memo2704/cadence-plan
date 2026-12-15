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

	@Test
	public void automaticLevelingSequencesTasksThatShareAResource() {
		String id = engine.create("Nivelar " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		s = ops.addTask(id, "B", null, byName(s, "A").uid());
		for (String n : new String[] { "A", "B" }) {
			ops.updateTask(id, byName(ops.snapshot(id), n).uid(), Map.of("duration", "5d"));
			ops.updateTask(id, byName(ops.snapshot(id), n).uid(), Map.of("resourceNames", "Ana"));
		}
		assertFalse("both tasks use Ana on the same days", leveling.overallocations(id).resources().isEmpty());
		long finishBefore = ops.snapshot(id).project().finish();

		Dto.Snapshot leveled = leveling.level(id, null);
		assertTrue("no overallocation left", leveling.overallocations(id).resources().isEmpty());
		Dto.Task a = byName(leveled, "A"), b = byName(leveled, "B");
		assertTrue("A keeps precedence (lower ID)", a.levelingDelay() == 0 && b.levelingDelay() > 0);
		assertTrue("B starts once A is done", b.start() >= a.finish());
		assertTrue("the plan gets longer", leveled.project().finish() > finishBefore);
		assertEquals("Redistribuir recursos", leveled.project().undoLabel());
		assertTrue("the user gets a summary", leveled.messages().stream().anyMatch(m -> m.level().equals("info") && m.text().contains("1 tarea")));

		Dto.Snapshot undone = ops.undo(id);
		assertEquals("one undo step restores the plan", 0, byName(undone, "B").levelingDelay());
		assertEquals(finishBefore, undone.project().finish());
	}

	@Test
	public void automaticLevelingOnTheSampleOnlyAddsDelaysAndLeavesNoSolvableConflict() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot before = ops.snapshot(id);
		long t0 = System.currentTimeMillis();
		Dto.Snapshot leveled = leveling.level(id, null);
		assertTrue("finishes in reasonable time", System.currentTimeMillis() - t0 < 60_000);
		for (Dto.Task t : leveled.tasks()) {
			Dto.Task old = before.tasks().stream().filter(x -> x.uid() == t.uid()).findFirst().orElseThrow();
			assertTrue("leveling never moves a task earlier: " + t.name(), t.start() >= old.start());
			if (old.percentComplete() > 0) assertEquals("started work keeps its place: " + t.name(), old.start(), t.start());
		}
		assertTrue(leveled.tasks().stream().anyMatch(t -> t.levelingDelay() > 0));
		// whatever is still overallocated must have been reported as unsolvable
		boolean left = !leveling.overallocations(id).resources().isEmpty();
		assertEquals(left, leveled.messages().stream().anyMatch(m -> m.text().contains("retrasar no resuelve")));
		assertEquals(before.project().finish(), ops.undo(id).project().finish());
	}

	/** D-39: a finished task is not an overallocation risk, and leveling neither counts nor moves it. */
	@Test
	public void finishedTasksAreNotOverallocated() {
		String id = engine.create("Terminadas " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		s = ops.addTask(id, "B", null, byName(s, "A").uid());
		s = ops.addTask(id, "C", null, byName(s, "B").uid());
		for (String n : new String[] { "A", "B", "C" })
			ops.updateTask(id, byName(ops.snapshot(id), n).uid(), Map.of("duration", "2d", "resourceNames", "Ana"));
		long a = byName(ops.snapshot(id), "A").uid(), b = byName(ops.snapshot(id), "B").uid(), c = byName(ops.snapshot(id), "C").uid();
		assertEquals("three tasks for Ana on the same days", java.util.Set.of(a, b, c),
				new java.util.HashSet<>(leveling.overallocations(id).taskUids()));

		ops.updateTask(id, a, Map.of("percentComplete", 1.0));
		Dto.Overallocation o = leveling.overallocations(id);
		assertEquals("the finished task is not flagged", java.util.Set.of(b, c), new java.util.HashSet<>(o.taskUids()));
		assertEquals("and its hours do not count: 16 h on an 8 h day", 16.0, o.resources().get(0).periods().get(0).peakHours(), 0.01);

		ops.updateTask(id, b, Map.of("percentComplete", 1.0));
		assertTrue("one pending task alone fits the day", leveling.overallocations(id).resources().isEmpty());

		Dto.Snapshot levelled = leveling.level(id, null);
		assertEquals("nothing left to level", "No hacía falta retrasar ninguna tarea.", levelled.messages().stream()
				.filter(m -> m.text().startsWith("No hacía falta") || m.text().startsWith("Se retrasaron")).findFirst().orElseThrow().text());
		for (long uid : new long[] { a, b, c }) assertEquals(0, task(levelled, uid).levelingDelay());
	}

	private static Dto.Task byName(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}

	private static Dto.Task byRow(Dto.Snapshot s, long row) {
		return s.tasks().stream().filter(t -> t.id() == row).findFirst().orElseThrow();
	}

	private static Dto.Task task(Dto.Snapshot s, long uid) {
		return s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow();
	}
}
