package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** Mi equipo: one person's work in several open plans is added up; capacity is not. */
public class TeamTest {
	private static final long DAY = 86_400_000L;
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Team team = new Team(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	private String plan(String name, String who) {
		String id = engine.create(name + " " + System.nanoTime()).id();
		ops.addResource(id, who);
		Dto.Snapshot s = ops.addTask(id, "Trabajo de " + name, null, null);
		long uid = s.tasks().get(s.tasks().size() - 1).uid();
		ops.updateTask(id, uid, Map.of("duration", "5d"));
		ops.updateTask(id, uid, Map.of("resourceNames", who));
		return id;
	}

	@Test
	public void addsUpAPersonsWorkAcrossOpenPlans() {
		String a = plan("A", "Ana");
		plan("B", "ana");
		plan("C", "Luis");
		long start = ops.snapshot(a).project().start() - 7 * DAY;
		Dto.TeamLoad load = team.load(start, start + 4 * 7 * DAY, 7 * DAY);

		assertEquals(4, load.starts().size());
		assertEquals("same name, same person", 2, load.members().size());
		Dto.TeamMember ana = load.members().get(0);
		assertEquals("Ana", ana.name());
		assertEquals(2, ana.projects().size());
		double work = ana.work().stream().mapToDouble(Double::doubleValue).sum();
		double hpd = ops.snapshot(a).project().hoursPerDay();
		assertEquals("5 days in each plan", 10 * hpd, work, 0.01);
		double peak = ana.work().stream().mapToDouble(Double::doubleValue).max().orElse(0);
		int at = ana.work().indexOf(peak);
		assertTrue("both plans on the same days: overloaded", peak > ana.capacity().get(at));
		assertTrue("capacity is one person's, not two", ana.capacity().get(at) <= 5 * hpd + 0.01);
		assertNotNull(load.dataStart());
	}

	@Test
	public void leavesScenariosOut() {
		String a = plan("A", "Ana");
		new Scenarios(engine, ops, new Leveling(engine, ops)).create(a, "Escenario", null, false);
		long start = ops.snapshot(a).project().start() - 7 * DAY;
		Dto.TeamMember ana = team.load(start, start + 4 * 7 * DAY, 7 * DAY).members().get(0);
		assertEquals("the scenario copy does not count", 1, ana.projects().size());
	}
}
