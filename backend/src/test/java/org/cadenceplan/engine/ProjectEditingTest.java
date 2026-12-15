package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

import org.junit.After;
import org.junit.Test;

/** Project information (start date, manager, notes) and moving tasks. */
public class ProjectEditingTest {
	private static final long DAY = 86_400_000L;
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void projectStartMovesTheScheduleAndPersists() throws Exception {
		OpenProject p = engine.create("Inicio " + System.nanoTime());
		String id = p.id();
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		s = ops.addTask(id, "B", null, task(s, "A").uid());
		ops.updateTask(id, task(s, "A").uid(), Map.of("duration", "3d"));
		s = ops.updateTask(id, task(s, "B").uid(), Map.of("duration", "2d", "predecessors", "" + task(s, "A").id()));
		long oldStart = s.project().start();
		long newStart = Math.floorDiv(oldStart, DAY) * DAY + 35 * DAY + 8 * 3_600_000L; // 5 weeks later, same weekday, 08:00

		Dto.Snapshot moved = ops.updateProject(id, Map.of("start", newStart, "manager", "María Ruiz", "notes", "Notas del proyecto",
				"statusDate", newStart + 10 * DAY));
		assertEquals(newStart, moved.project().start());
		assertEquals("tasks follow the project start", newStart, task(moved, "A").start());
		assertTrue(task(moved, "B").start() >= task(moved, "A").finish());
		assertEquals("María Ruiz", moved.project().manager());
		assertEquals("Notas del proyecto", moved.project().notes());
		assertEquals("Edit project", moved.project().undoLabel());

		Path file = Files.createTempFile("project-info-", ".pod");
		try {
			engine.save(p, file);
			engine.close(p);
			Dto.Snapshot reopened = ops.snapshot(engine.open(file).id());
			assertEquals(newStart, reopened.project().start());
			assertEquals("María Ruiz", reopened.project().manager());
			assertEquals("Notas del proyecto", reopened.project().notes());
			assertEquals(task(moved, "B").finish(), task(reopened, "B").finish());
		} finally {
			Files.deleteIfExists(file);
		}
	}

	/** D-37: a resource saved as "Luis " (trailing space) can be assigned by typing "Luis". */
	@Test
	public void resourcesWithStraySpacesCanBeAssigned() throws Exception {
		String id = engine.create("Espacios " + System.nanoTime()).id();
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		ops.addResource(id, "Luis Ortega");
		s = ops.addResource(id, "Luis");
		long uid = s.resources().stream().filter(r -> r.name().equals("Luis")).findFirst().orElseThrow().uid();
		engine.call(() -> { // as it comes in a .pod made elsewhere: the space is in the file
			OpenProject p = engine.find(id);
			com.projity.configuration.Configuration.getFieldFromId("Field.name").setText(Ops.resourceNode(p.project(), uid),
					p.project().getResourcePool().getResourceOutline(), "Luis ", null);
			return null;
		});
		assertEquals("Luis ", ops.snapshot(id).resources().stream().filter(r -> r.uid() == uid).findFirst().orElseThrow().name());

		s = ops.updateTask(id, task(s, "A").uid(), Map.of("resourceNames", "Luis Ortega; Luis [50%]"));
		List<String> assigned = List.of(task(s, "A").resourceNames().split(";"));
		assertTrue(assigned.toString(), assigned.contains("Luis Ortega") && assigned.stream().anyMatch(n -> n.startsWith("Luis[50")));
		assertEquals("the resource lost its stray space", "Luis", s.resources().stream().filter(r -> r.uid() == uid).findFirst().orElseThrow().name());
		s = ops.undo(id);
		assertEquals("one undo step: the name comes back too", "Luis ", s.resources().stream().filter(r -> r.uid() == uid).findFirst().orElseThrow().name());
		assertTrue(task(s, "A").resourceNames() == null || task(s, "A").resourceNames().isBlank());

		assertEquals("typed names are trimmed", "Ana", ops.addResource(id, "  Ana ").resources().stream()
				.filter(r -> r.name().startsWith("Ana")).findFirst().orElseThrow().name());
	}

	@Test
	public void undoRestoresTheProjectStart() {
		String id = engine.create("Deshacer inicio " + System.nanoTime()).id();
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		long oldStart = s.project().start();
		ops.updateProject(id, Map.of("start", oldStart + 14 * DAY));
		Dto.Snapshot undone = ops.undo(id);
		assertEquals(oldStart, undone.project().start());
		assertEquals(oldStart, task(undone, "A").start());
	}

	@Test
	public void renamingKeepsNamesUnique() {
		String a = engine.create("Uno " + System.nanoTime()).id();
		OpenProject b = engine.create("Dos " + System.nanoTime());
		try {
			ops.updateProject(b.id(), Map.of("name", ops.snapshot(a).project().name()));
			fail("duplicate name");
		} catch (EngineException expected) {
		}
		try {
			ops.updateProject(b.id(), Map.of("name", " "));
			fail("empty name");
		} catch (EngineException expected) {
		}
	}

	@Test
	public void movingTasksKeepsLinksAssignmentsAndNotes() throws Exception {
		OpenProject p = engine.open(SAMPLE);
		String id = p.id();
		Dto.Snapshot before = ops.snapshot(id);
		// a leaf with predecessors, successors and resources, and a sibling at least two rows above it
		Dto.Task t = before.tasks().stream()
				.filter(x -> !x.summary() && !x.predecessors().isEmpty() && x.resourceNames() != null && !x.resourceNames().isEmpty()
						&& before.tasks().stream().anyMatch(y -> y.predecessors().stream().anyMatch(l -> l.predecessorUid() == x.uid()))
						&& before.tasks().stream().anyMatch(y -> java.util.Objects.equals(y.parentUid(), x.parentUid()) && y.id() < x.id() - 1))
				.findFirst().orElseThrow();
		Dto.Task sibling = before.tasks().stream()
				.filter(x -> java.util.Objects.equals(x.parentUid(), t.parentUid()) && x.id() < t.id() - 1).findFirst().orElseThrow();
		Set<String> linksBefore = links(before);

		Dto.Snapshot after = ops.moveTasks(id, List.of(t.uid()), sibling.uid(), "before");
		Dto.Task m = byName(after, t.name());
		assertEquals("moved right before the target", byName(after, sibling.name()).id() - 1, m.id());
		assertEquals("every link survives", linksBefore, links(after));
		assertEquals(t.resourceNames(), m.resourceNames());
		assertEquals(t.duration(), m.duration());
		assertEquals(before.tasks().size(), after.tasks().size());
		assertEquals("Move tasks", after.project().undoLabel());

		Dto.Snapshot undone = ops.undo(id);
		assertEquals(order(before), order(undone));
		assertEquals(linksBefore, links(undone));

		// into another summary, then save and reopen
		Dto.Task otherSummary = before.tasks().stream().filter(x -> x.summary() && x.uid() != (t.parentUid() == null ? -1L : t.parentUid()))
				.reduce((a, b) -> b).orElseThrow();
		Dto.Snapshot into = ops.moveTasks(id, List.of(byName(undone, t.name()).uid()), byName(undone, otherSummary.name()).uid(), "into");
		assertEquals(byName(into, otherSummary.name()).uid(), byName(into, t.name()).parentUid().longValue());
		assertEquals(linksBefore, links(into));
		Path file = Files.createTempFile("move-", ".pod");
		try {
			engine.save(p, file);
			engine.close(p);
			Dto.Snapshot reopened = ops.snapshot(engine.open(file).id());
			assertEquals(order(into), order(reopened));
			assertEquals(linksBefore, links(reopened));
		} finally {
			Files.deleteIfExists(file);
		}
	}

	@Test
	public void movingASummaryCarriesItsChildrenAndCyclesAreRefused() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot s = ops.snapshot(id);
		Dto.Task summary = s.tasks().stream().filter(Dto.Task::summary).skip(1).findFirst().orElseThrow();
		List<String> children = s.tasks().stream().filter(x -> summary.uid() == (x.parentUid() == null ? -1 : x.parentUid()))
				.map(Dto.Task::name).toList();
		Dto.Task first = s.tasks().get(0);
		Dto.Snapshot after = ops.moveTasks(id, List.of(summary.uid()), first.uid(), "before");
		assertEquals(summary.name(), after.tasks().get(0).name());
		long newUid = after.tasks().get(0).uid();
		assertEquals(children, after.tasks().stream().filter(x -> x.parentUid() != null && x.parentUid() == newUid).map(Dto.Task::name).toList());
		try {
			ops.moveTasks(id, List.of(newUid), after.tasks().get(1).uid(), "into");
			fail("a task cannot go inside its own branch");
		} catch (EngineException expected) {
		}
		assertNotEquals(0, after.tasks().size());
	}

	@Test
	public void bulkDeleteAndIndent() {
		String id = engine.create("Lote " + System.nanoTime()).id();
		Dto.Snapshot s = ops.addTask(id, "P", null, null);
		long prev = task(s, "P").uid();
		for (String n : List.of("X", "Y", "Z")) {
			s = ops.addTask(id, n, null, prev);
			prev = task(s, n).uid();
		}
		s = ops.indentTasks(id, List.of(task(s, "X").uid(), task(s, "Y").uid(), task(s, "Z").uid()), 1);
		assertTrue(task(s, "P").summary());
		s = ops.deleteTasks(id, List.of(task(s, "X").uid(), task(s, "Z").uid()));
		assertEquals(List.of("P", "Y"), s.tasks().stream().map(Dto.Task::name).toList());
		assertFalse(ops.undo(id).tasks().isEmpty());
	}

	private static Set<String> links(Dto.Snapshot s) {
		Map<Long, String> names = s.tasks().stream().collect(Collectors.toMap(Dto.Task::uid, Dto.Task::name));
		Set<String> out = new TreeSet<>();
		for (Dto.Task t : s.tasks())
			for (Dto.Link l : t.predecessors()) out.add(names.get(l.predecessorUid()) + " -" + l.type() + "/" + l.lag() + "-> " + t.name());
		return out;
	}

	private static List<String> order(Dto.Snapshot s) {
		return s.tasks().stream().map(t -> t.level() + ":" + t.name()).toList();
	}

	private static Dto.Task byName(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return byName(s, name);
	}

	/** Effort next to duration: work follows the task type, like the desktop task form. */
	@Test
	public void workIsEditableAndFollowsTheTaskType() {
		String id = engine.open(SAMPLE).id();
		Dto.Task plan = byName(ops.snapshot(id), "Create business plan"); // John Melville at 100%, 15 days
		assertEquals(120.0, plan.workHours(), 0.01);
		assertEquals(0, plan.taskType()); // fixed units

		Dto.Task more = byName(ops.updateTask(id, plan.uid(), Map.of("work", "160h")), "Create business plan");
		assertEquals(160.0, more.workHours(), 0.01);
		assertEquals("fixed units: more work takes longer", 20 * 8 * 3_600_000L, more.duration());

		Dto.Task fixed = byName(ops.updateTask(id, plan.uid(), Map.of("taskType", 1)), "Create business plan");
		assertEquals(1, fixed.taskType());
		Dto.Task less = byName(ops.updateTask(id, plan.uid(), Map.of("work", "80h")), "Create business plan");
		assertEquals(80.0, less.workHours(), 0.01);
		assertEquals("fixed duration: the length stays", more.duration(), less.duration());

		Dto.Task notDriven = byName(ops.updateTask(id, plan.uid(), Map.of("effortDriven", false)), "Create business plan");
		assertFalse(notDriven.effortDriven());
		try {
			ops.updateTask(id, plan.uid(), Map.of("taskType", 7));
			fail("no such task type");
		} catch (EngineException expected) {
		}
		ops.undo(id);
		ops.undo(id);
		ops.undo(id);
		Dto.Task back = byName(ops.undo(id), "Create business plan");
		assertEquals(120.0, back.workHours(), 0.01);
		assertEquals(plan.duration(), back.duration());
		assertEquals(0, back.taskType());
	}

	/** "1.5h" and "1,5h" are the same amount whatever the system language (in Spanish the point groups thousands). */
	@Test
	public void decimalHoursAndDaysWithEitherSeparator() {
		String id = engine.open(SAMPLE).id();
		Dto.Task plan = byName(ops.snapshot(id), "Create business plan");
		assertEquals(80.5, byName(ops.updateTask(id, plan.uid(), Map.of("work", "80.5h")), "Create business plan").workHours(), 0.01);
		assertEquals(90.5, byName(ops.updateTask(id, plan.uid(), Map.of("work", "90,5h")), "Create business plan").workHours(), 0.01);
		assertEquals("a day and a half", 12 * 3_600_000L,
				byName(ops.updateTask(id, plan.uid(), Map.of("duration", "1.5d")), "Create business plan").duration());
		assertEquals("1.000 stays a thousands group", "1.000h", Ops.localDecimals("1.000h"));
	}

	/** Effort-driven: taking resources off gives the work back to the others, or to the task's duration (D-41). */
	@Test
	public void removingResourcesKeepsTheWork() {
		String id = engine.create("Esfuerzo " + System.nanoTime()).id();
		for (String r : new String[] { "Ana", "Luis", "Eva" }) ops.addResource(id, r);
		long uid = byName(ops.addTask(id, "Informe", null, null), "Informe").uid();
		Dto.Task t = byName(ops.updateTask(id, uid, Map.of("duration", "60d")), "Informe");
		long sixty = t.duration();
		assertEquals(480.0, t.workHours(), 0.01);

		// one at a time, as when they are typed in the cell: the work is shared and the task shortens
		ops.updateTask(id, uid, Map.of("resourceNames", "Ana"));
		ops.updateTask(id, uid, Map.of("resourceNames", "Ana;Luis"));
		t = byName(ops.updateTask(id, uid, Map.of("resourceNames", "Ana;Luis;Eva")), "Informe");
		assertEquals(480.0, t.workHours(), 0.01);
		assertEquals("three people: a third of the time", sixty / 3, t.duration());

		t = byName(ops.updateTask(id, uid, Map.of("resourceNames", "Ana")), "Informe");
		assertEquals("the one left does all the work", 480.0, t.workHours(), 0.01);
		assertEquals(sixty, t.duration());

		ops.updateTask(id, uid, Map.of("resourceNames", "Ana;Luis;Eva"));
		t = byName(ops.updateTask(id, uid, Map.of("resourceNames", "")), "Informe");
		assertEquals("no resources: back to 60 days", sixty, t.duration());
		assertEquals(480.0, t.workHours(), 0.01);

		Dto.Task undone = byName(ops.undo(id), "Informe");
		assertEquals("one undo step: the three are back", sixty / 3, undone.duration());
		assertEquals("Ana;Eva;Luis", java.util.Arrays.stream(undone.resourceNames().split(";")).sorted().collect(Collectors.joining(";")));
	}

	private static String people(Dto.Task t) {
		return t.resourceNames() == null || t.resourceNames().isBlank() ? ""
				: java.util.Arrays.stream(t.resourceNames().split(";")).sorted().collect(Collectors.joining(";"));
	}

	private static long resourceUid(Dto.Snapshot s, String name) {
		return s.resources().stream().filter(r -> r.name().equals(name)).findFirst().orElseThrow().uid();
	}

	/** D-45: deleting a person takes them off their tasks, keeping the work; or hands the tasks to someone else */
	@Test
	public void deletingAPersonTakesThemOffTheirTasks() {
		String id = engine.create("Baja " + System.nanoTime()).id();
		for (String r : new String[] { "Ana", "Luis", "Eva" }) ops.addResource(id, r);
		long informe = byName(ops.addTask(id, "Informe", null, null), "Informe").uid();
		long prueba = byName(ops.addTask(id, "Prueba", null, null), "Prueba").uid();
		ops.updateTask(id, informe, Map.of("duration", "60d"));
		long sixty = byName(ops.snapshot(id), "Informe").duration();
		ops.updateTask(id, informe, Map.of("resourceNames", "Ana;Luis"));
		ops.updateTask(id, prueba, Map.of("duration", "4d", "resourceNames", "Luis"));

		Dto.Snapshot s = ops.deleteResource(id, resourceUid(ops.snapshot(id), "Luis"));
		assertTrue(s.resources().stream().noneMatch(r -> r.name().equals("Luis")));
		assertEquals("Ana", people(byName(s, "Informe")));
		assertEquals("Ana does all the work now", 480.0, byName(s, "Informe").workHours(), 0.01);
		assertEquals(sixty, byName(s, "Informe").duration());
		assertEquals("", people(byName(s, "Prueba")));
		assertEquals("nobody left: the work as duration", 32.0, byName(s, "Prueba").workHours(), 0.01);
		s = ops.undo(id);
		assertEquals("one undo step", "Ana;Luis", people(byName(s, "Informe")));
		assertEquals("Luis", people(byName(s, "Prueba")));

		s = ops.deleteResource(id, resourceUid(s, "Luis"), resourceUid(s, "Eva"));
		assertEquals("Ana;Eva", people(byName(s, "Informe")));
		assertEquals("Eva", people(byName(s, "Prueba")));
		assertEquals(sixty / 2, byName(s, "Informe").duration());
	}

	/** D-46: people on several tasks at once, one undo step */
	@Test
	public void assignsPeopleToSeveralTasks() {
		String id = engine.create("Bloque " + System.nanoTime()).id();
		for (String r : new String[] { "Ana", "Luis", "Eva" }) ops.addResource(id, r);
		long a = byName(ops.addTask(id, "A", null, null), "A").uid();
		long b = byName(ops.addTask(id, "B", null, null), "B").uid();
		long c = byName(ops.addTask(id, "C", null, null), "C").uid();
		ops.updateTask(id, c, Map.of("resourceNames", "Ana"));
		Dto.Snapshot s = ops.snapshot(id);
		long luis = resourceUid(s, "Luis"), ana = resourceUid(s, "Ana"), eva = resourceUid(s, "Eva");

		s = ops.assignPeople(id, List.of(a, b, c), List.of(luis), "add");
		assertEquals("Luis", people(byName(s, "A")));
		assertEquals("Luis", people(byName(s, "B")));
		assertEquals("Ana;Luis", people(byName(s, "C")));
		s = ops.assignPeople(id, List.of(a, c), List.of(ana, luis), "remove");
		assertEquals("", people(byName(s, "A")));
		assertEquals("", people(byName(s, "C")));
		assertEquals("Luis", people(byName(s, "B")));
		s = ops.assignPeople(id, List.of(a, b, c), List.of(eva), "replace");
		for (String n : new String[] { "A", "B", "C" }) assertEquals("Eva", people(byName(s, n)));
		s = ops.undo(id);
		assertEquals("one undo step", "Luis", people(byName(s, "B")));
		assertEquals("", people(byName(s, "A")));
		try {
			ops.assignPeople(id, List.of(a), List.of(eva), "swap");
			fail("unknown mode");
		} catch (EngineException expected) {
		}
	}
}
