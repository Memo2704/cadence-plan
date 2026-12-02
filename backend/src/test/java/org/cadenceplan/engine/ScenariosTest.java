package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** Scenarios: a copy of the plan that schedules like it, changes, compares and can be adopted. */
public class ScenariosTest {
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Leveling leveling = new Leveling(engine, ops);
	private final Scenarios scenarios = new Scenarios(engine, ops, leveling);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void unchangedCopyOfTheSampleSchedulesIdentically() {
		String base = engine.open(Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		Dto.Snapshot sc = scenarios.create(base, null, List.of(), false);
		assertEquals(base, sc.project().scenarioOf());
		assertNull("a scenario is not saved anywhere yet", sc.project().file());
		assertTrue(sc.project().dirty());
		Dto.Comparison c = scenarios.compare(sc.project().id());
		assertEquals(c.base().finish(), c.scenario().finish());
		assertTrue("every task matched and unchanged: " + c.tasks().stream().filter(t -> !t.status().equals("same")).toList(),
				c.tasks().stream().allMatch(t -> t.status().equals("same")));
		assertEquals(ops.snapshot(base).tasks().size(), c.tasks().size());
	}

	@Test
	public void oneBackendInsteadOfTwoLengthensThePlanAndLeavesTheBaseAlone() {
		String base = engine.create("Dos backends " + System.nanoTime()).id();
		ops.addResource(base, "Backend 1");
		ops.addResource(base, "Backend 2");
		Long after = null;
		for (String n : new String[] { "A", "B", "C", "D" }) {
			Dto.Snapshot s = ops.addTask(base, n, null, after);
			after = byName(s, n).uid();
			ops.updateTask(base, after, Map.of("duration", "5d"));
			ops.updateTask(base, after, Map.of("resourceNames", n.compareTo("C") < 0 ? "Backend 1" : "Backend 2"));
		}
		ops.updateTask(base, byName(ops.snapshot(base), "B").uid(), Map.of("predecessors", "1"));
		ops.updateTask(base, byName(ops.snapshot(base), "D").uid(), Map.of("predecessors", "3"));
		Dto.Snapshot before = ops.snapshot(base);
		assertTrue(leveling.overallocations(base).resources().isEmpty());
		long b2 = before.resources().stream().filter(r -> r.name().equals("Backend 2")).findFirst().orElseThrow().uid();
		long b1 = before.resources().stream().filter(r -> r.name().equals("Backend 1")).findFirst().orElseThrow().uid();

		Dto.Snapshot sc = scenarios.create(base, "Un backend", List.of(new Dto.ResourceChange(b2, null, b1, true)), true);
		String id = sc.project().id();
		assertEquals("Un backend", sc.project().name());
		assertFalse("Backend 2 is gone", sc.resources().stream().anyMatch(r -> r.name().equals("Backend 2")));
		assertTrue("every task now on Backend 1", sc.tasks().stream().allMatch(t -> "Backend 1".equals(t.resourceNames())));
		assertTrue("leveled: nobody overallocated", leveling.overallocations(id).resources().isEmpty());

		Dto.Comparison c = scenarios.compare(id);
		assertTrue("the plan gets longer", c.scenario().finish() > c.base().finish());
		assertEquals("the base plan is untouched", before.project().finish(), ops.snapshot(base).project().finish());
		assertTrue(ops.snapshot(base).resources().stream().anyMatch(r -> r.name().equals("Backend 2")));
		Dto.ResourceDelta gone = c.resources().stream().filter(r -> r.name().equals("Backend 2")).findFirst().orElseThrow();
		assertTrue(gone.baseWorkHours() > 0);
		assertEquals(0, gone.workHours(), 0.001);
		assertTrue(gone.inBase() && !gone.inScenario());
		assertTrue(c.tasks().stream().anyMatch(t -> t.status().equals("changed") && t.finish() > t.baseFinish()));

		// one undo in the scenario reverts the leveling, another the resource changes
		assertEquals("Redistribuir recursos", sc.project().undoLabel());

		String baseName = before.project().name();
		Dto.Snapshot adopted = scenarios.adopt(id);
		assertEquals(baseName, adopted.project().name());
		assertNull(adopted.project().scenarioOf());
		assertTrue(adopted.project().dirty());
		assertEquals(1, engine.list().size());
		assertEquals(c.scenario().finish(), adopted.project().finish());
	}

	@Test
	public void addedTasksShowAsAdded() {
		String base = engine.create("Base " + System.nanoTime()).id();
		ops.addTask(base, "Existente", null, null);
		Dto.Snapshot sc = scenarios.create(base, null, null, false);
		ops.addTask(sc.project().id(), "Nueva", null, null);
		Dto.Comparison c = scenarios.compare(sc.project().id());
		assertEquals("added", c.tasks().stream().filter(t -> t.name().equals("Nueva")).findFirst().orElseThrow().status());
		assertEquals("same", c.tasks().stream().filter(t -> t.name().equals("Existente")).findFirst().orElseThrow().status());
		assertNotNull(c.baseName());
	}

	private static Dto.Task byName(Dto.Snapshot s, String n) {
		return s.tasks().stream().filter(t -> t.name().equals(n)).findFirst().orElseThrow();
	}
}
