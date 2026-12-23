package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/**
 * D-58: another plan file inserted into the open plan, as a copy: its outline, durations, links,
 * people (matched by name or added with their days off), constraints and deadlines moved with the
 * chosen start, in one undo step.
 */
public class PlanInsertTest {
	private static final long DAY = 86_400_000L;
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Calendars calendars = new Calendars(engine, ops);
	private final PlanInsert insert = new PlanInsert(engine, ops);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> name.equals(t.name())).findFirst().orElseThrow(() -> new AssertionError("no task " + name + " in " + s.tasks()));
	}

	private static long day(long t) {
		return Math.floorDiv(t, DAY) * DAY;
	}

	/** Build (Design 2d Ana; Code 3d Ana and Luis at 50 % after Design; Release, a milestone after Code) and Docs (1 day? from day 9, deadline day 18). Luis has a day off. */
	private record Source(Path file, Dto.Snapshot snapshot, long dayOff) {
	}

	private Source source() throws Exception {
		String id = engine.create("Source").id();
		ops.addResource(id, "Ana");
		Dto.Snapshot s = ops.addResource(id, "Luis");
		long luis = s.resources().stream().filter(r -> r.name().equals("Luis")).findFirst().orElseThrow().uid();
		// from a Monday, whatever day the test runs: the days counted from it are then working days
		long today = day(s.project().start()), start = today + Math.floorMod(4 - today / DAY, 7) * DAY;
		s = ops.updateProject(id, Map.of("start", start + 8 * 3_600_000L));
		assertEquals(start, day(s.project().start()));
		long dayOff = start + 14 * DAY;
		calendars.setDays(id, "r" + luis, dayOff, dayOff, "nonworking", null);

		long build = task(ops.addTask(id, "Build", null, null), "Build").uid();
		long design = task(ops.addTask(id, "Design", build, null), "Design").uid();
		ops.updateTask(id, design, Map.of("duration", "2d", "resourceNames", "Ana"));
		long code = task(ops.addTask(id, "Code", build, null), "Code").uid();
		s = ops.updateTask(id, code, Map.of("resourceNames", "Ana;Luis[50%]"));
		s = ops.updateTask(id, code, Map.of("duration", "3d", "predecessors", String.valueOf(task(s, "Design").id())));
		long release = task(ops.addTask(id, "Release", build, null), "Release").uid();
		s = ops.updateTask(id, release, Map.of("duration", "0d", "predecessors", String.valueOf(task(s, "Code").id())));
		long docs = task(ops.addTask(id, "Docs", null, null), "Docs").uid();
		s = ops.updateTask(id, docs, Map.of("start", start + 9 * DAY, "deadline", start + 18 * DAY));

		Path file = Files.createTempFile("cadence-insert-source", ".pod");
		OpenProject o = engine.find(id);
		engine.save(o, file);
		s = Mapper.snapshot(o);
		engine.close(o);
		return new Source(file, s, dayOff);
	}

	@Test
	public void insertsAPlanAsANewPhase() throws Exception {
		Source src = source();
		try {
			String id = engine.create("Target").id();
			ops.addResource(id, "Ána"); // the same person, written another way
			Dto.Snapshot before = ops.addTask(id, "Upgrade", null, null);

			Dto.PlanInsertPreview preview = insert.preview(id, src.file(), "Source");
			assertEquals(4, preview.tasks());
			assertEquals(1, preview.phases());
			assertEquals(1, preview.milestones());
			assertEquals(2, preview.links());
			Dto.PlanInsertPerson ana = preview.people().stream().filter(p -> p.name().equals("Ana")).findFirst().orElseThrow();
			Dto.PlanInsertPerson luis = preview.people().stream().filter(p -> p.name().equals("Luis")).findFirst().orElseThrow();
			assertTrue(ana.inPlan());
			assertEquals(2, ana.tasks());
			assertFalse(luis.inPlan());
			assertEquals(1, luis.daysOff());

			long sourceStart = day(src.snapshot().project().start());
			long shift = 7 * DAY;
			Dto.Snapshot s = insert.apply(id, src.file(), "Source", new Dto.PlanInsertRequest("new", null, null, sourceStart + shift, true, null));

			Dto.Task phase = task(s, "Source");
			assertTrue(phase.summary());
			assertEquals(phase.uid(), (long) task(s, "Build").parentUid());
			assertEquals(task(s, "Build").uid(), (long) task(s, "Code").parentUid());
			assertEquals(phase.uid(), (long) task(s, "Docs").parentUid());
			for (String name : List.of("Design", "Code", "Release", "Docs"))
				assertEquals(name, task(src.snapshot(), name).durationText(), task(s, name).durationText());
			assertEquals(String.valueOf(task(s, "Design").id()), task(s, "Code").predecessorsText());
			assertEquals(String.valueOf(task(s, "Code").id()), task(s, "Release").predecessorsText());
			assertTrue(task(s, "Release").milestone());
			String code = task(s, "Code").resourceNames();
			assertEquals("the plan's own person: " + code, java.util.Set.of("Ána", "Luis"), new java.util.HashSet<>(PlanInsert.names(code)));
			assertTrue("each share: " + code, code.matches(".*Luis\\[50\\W*%\\].*"));
			assertEquals(2, s.resources().size());

			// dates move with the chosen start: a task with no links, a constraint and a deadline
			assertEquals(day(src.snapshot().project().start()) + shift, day(task(s, "Design").start()));
			assertEquals(day(task(src.snapshot(), "Docs").start()) + shift, day(task(s, "Docs").start()));
			assertEquals(task(src.snapshot(), "Docs").deadline() + shift, (long) task(s, "Docs").deadline());

			// Luis comes with his day off
			Dto.Calendar luisCal = calendars.list(id).calendars().stream().filter(c -> "Luis".equals(c.resourceName())).findFirst().orElseThrow();
			assertTrue(luisCal.exceptions().toString(), luisCal.exceptions().stream().anyMatch(x -> !x.working() && x.start() <= src.dayOff() && src.dayOff() <= x.end()));

			// one step: undo leaves the plan as it was
			s = ops.undo(id);
			assertEquals(before.tasks().size(), s.tasks().size());
			assertEquals(1, s.resources().size());
		} finally {
			Files.deleteIfExists(src.file());
		}
	}

	@Test
	public void aTaskOfThePlanBecomesItsPhase() throws Exception {
		Source src = source();
		try {
			String id = engine.create("Target").id();
			ops.addResource(id, "Ana");
			Dto.Snapshot s = ops.addTask(id, "Upgrade", null, null);
			long upgrade = task(s, "Upgrade").uid();
			s = ops.updateTask(id, upgrade, Map.of("duration", "5d", "resourceNames", "Ana"));
			long promised = task(s, "Upgrade").finish();

			s = insert.apply(id, src.file(), "Source",
					new Dto.PlanInsertRequest("into", null, upgrade, task(s, "Upgrade").start(), false, true));
			Dto.Task phase = task(s, "Upgrade");
			assertTrue(phase.summary());
			assertTrue("a phase has no people of its own", phase.resourceNames() == null || phase.resourceNames().isBlank());
			assertEquals("its finish stays as the deadline", promised, (long) phase.deadline());
			assertEquals(upgrade, (long) task(s, "Build").parentUid());
			assertEquals("people the plan does not have are not added", "Ana", task(s, "Code").resourceNames());
			assertEquals(1, s.resources().size());
		} finally {
			Files.deleteIfExists(src.file());
		}
	}

	@Test
	public void linkTextsGetTheNewRowNumbers() {
		assertEquals(List.of("7", "9SS+1 day"), PlanInsert.remapped("2;3SS+1 day;Other\\4", Map.of(2L, 7L, 3L, 9L), false));
		assertEquals(List.of("Ana", "Luis"), PlanInsert.names("Ana;Luis[50%]"));
		assertEquals("ana perez", PlanInsert.key("  Ána   Pérez "));
	}
}
