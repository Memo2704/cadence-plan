package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** D-50: the open plan against its saved file, its baseline or another file. */
public class CompareTest {
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Leveling leveling = new Leveling(engine, ops);
	private final Scenarios scenarios = new Scenarios(engine, ops, leveling);
	private final Compare compare = new Compare(engine, scenarios, leveling);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	private static Dto.Task byName(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}

	private static Dto.TaskDelta delta(Dto.Comparison c, String name) {
		return c.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}

	private String plan(String name) {
		String id = engine.create(name + " " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		for (String[] t : new String[][] { { "A", "2d" }, { "B", "3d" }, { "C", "4d" } }) {
			long uid = byName(ops.addTask(id, t[0], null, null), t[0]).uid();
			ops.updateTask(id, uid, Map.of("duration", t[1]));
		}
		return id;
	}

	@Test
	public void comparesWithTheSavedVersion() throws Exception {
		String id = plan("Guardado");
		Path dir = Files.createTempDirectory("cadence-compare");
		engine.save(engine.find(id), dir.resolve("plan.pod"));
		Dto.Snapshot s = ops.snapshot(id);
		ops.updateTask(id, byName(s, "B").uid(), Map.of("duration", "5d", "resourceNames", "Ana"));
		ops.updateTask(id, byName(s, "C").uid(), Map.of("percentComplete", 1.0));
		ops.addTask(id, "D", null, null);
		ops.deleteTasks(id, List.of(byName(s, "A").uid()));

		int open = engine.list().size();
		String name = engine.find(id).project().getName();
		Dto.Comparison c = compare.compare(id, "saved", null);
		assertEquals("saved", c.kind());
		assertNotNull(c.baseTime());
		assertEquals("removed", delta(c, "A").status());
		assertEquals("changed", delta(c, "B").status());
		assertTrue("B finishes later", delta(c, "B").finish() > delta(c, "B").baseFinish());
		assertEquals("Ana", delta(c, "B").resources());
		assertEquals("changed", delta(c, "C").status());
		assertEquals(0.0, delta(c, "C").basePercent(), 0.001);
		assertEquals(1.0, delta(c, "C").percent(), 0.001);
		assertEquals("added", delta(c, "D").status());
		assertEquals("the saved copy is closed again", open, engine.list().size());
		assertEquals("the open plan keeps its name", name, engine.find(id).project().getName());
		assertTrue(ops.snapshot(id).project().dirty());
		assertEquals("a second time works too", "removed", delta(compare.compare(id, "saved", null), "A").status());

		engine.save(engine.find(id), engine.find(id).file());
		Dto.Comparison none = compare.compare(id, "saved", null);
		assertTrue("just saved: nothing changed " + none.tasks(), none.tasks().stream().allMatch(t -> t.status().equals("same")));
	}

	@Test
	public void comparesWithTheBaseline() {
		String id = plan("Base");
		try {
			compare.compare(id, "baseline", null);
			fail("no baseline yet");
		} catch (EngineException expected) {
		}
		try {
			compare.compare(id, "saved", null);
			fail("never saved");
		} catch (EngineException expected) {
		}
		Dto.Snapshot s = ops.saveBaseline(id);
		assertEquals(byName(s, "A").finish(), (long) byName(s, "A").baselineFinish());
		ops.updateTask(id, byName(s, "A").uid(), Map.of("duration", "4d"));
		ops.addTask(id, "Extra", null, null);
		Dto.Comparison c = compare.compare(id, "baseline", null);
		assertEquals("baseline", c.kind());
		assertEquals("changed", delta(c, "A").status());
		assertEquals("same", delta(c, "B").status());
		assertEquals("added after the baseline", "added", delta(c, "Extra").status());
		assertEquals(16.0 + 24 + 32, c.base().workHours(), 0.01);

		ops.undo(id);
		ops.undo(id);
		Dto.Snapshot undone = ops.undo(id);
		try {
			compare.compare(id, "baseline", null);
			fail("undo removes the baseline");
		} catch (EngineException expected) {
		}
	}
}
