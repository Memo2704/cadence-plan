package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** Undo/redo through the engine's UndoControllers, one step per web action. */
public class UndoTest {
	@After
	public void closeAll() {
		for (OpenProject p : Engine.get().list()) Engine.get().close(p);
	}

	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@Test
	public void linkTypedInPredecessorsUndoesAndRedoes() {
		String id = engine.create("Vínculos " + System.nanoTime()).id();
		ops.addTask(id, "A", null, null);
		Dto.Snapshot s = ops.addTask(id, "B", null, null);
		long b = s.tasks().get(1).uid();
		s = ops.updateTask(id, b, Map.of("predecessors", "1"));
		assertEquals(1, s.tasks().get(1).predecessors().size());
		s = ops.undo(id);
		assertTrue(s.tasks().get(1).predecessors().isEmpty());
		s = ops.redo(id);
		assertEquals(1, s.tasks().get(1).predecessors().size());
		// change type and lag, then remove: each step undoes back to the previous link
		s = ops.updateTask(id, b, Map.of("predecessors", "1SS+2d"));
		assertEquals("SS", s.tasks().get(1).predecessors().get(0).type());
		s = ops.updateTask(id, b, Map.of("predecessors", ""));
		assertTrue(s.tasks().get(1).predecessors().isEmpty());
		s = ops.undo(id);
		assertEquals("SS", s.tasks().get(1).predecessors().get(0).type());
		s = ops.undo(id);
		assertEquals("FS", s.tasks().get(1).predecessors().get(0).type());
		assertEquals(1, s.tasks().get(1).predecessors().size());
		s = ops.undo(id);
		assertTrue(s.tasks().get(1).predecessors().isEmpty());
		s = ops.redo(id);
		s = ops.redo(id);
		s = ops.redo(id);
		assertTrue(s.tasks().get(1).predecessors().isEmpty());
	}

	@Test
	public void resourceTypedInResourceNamesUndoesAndRedoes() {
		String id = engine.create("Asignaciones " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		ops.addResource(id, "Luis");
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		long a = s.tasks().get(0).uid();
		ops.updateTask(id, a, Map.of("duration", "5d"));
		s = ops.updateTask(id, a, Map.of("resourceNames", "Ana"));
		assertEquals("Ana", s.tasks().get(0).resourceNames());
		s = ops.updateTask(id, a, Map.of("resourceNames", "Luis[50%]"));
		assertEquals(1, s.assignments().size());
		s = ops.undo(id);
		assertEquals("Ana", s.tasks().get(0).resourceNames());
		assertEquals(40.0, s.tasks().get(0).workHours(), 0.01);
		s = ops.undo(id);
		assertTrue(s.tasks().get(0).resourceNames() == null || s.tasks().get(0).resourceNames().isEmpty());
		assertTrue(s.assignments().isEmpty());
		s = ops.redo(id);
		s = ops.redo(id);
		assertTrue(s.tasks().get(0).resourceNames(), s.tasks().get(0).resourceNames().startsWith("Luis"));
		assertEquals(0.5, s.assignments().get(0).units(), 0.001);
	}

	@Test
	public void insertedTaskLinkedThenBothUndone() {
		String id = engine.open(SAMPLE).id();
		int n = ops.snapshot(id).tasks().size();
		Dto.Snapshot s = ops.addTask(id, "Nueva", null, null);
		long uid = s.tasks().stream().filter(t -> t.name().equals("Nueva")).findFirst().orElseThrow().uid();
		ops.updateTask(id, uid, Map.of("predecessors", "3"));
		ops.undo(id);
		assertEquals(n, ops.undo(id).tasks().size());
	}

	@Test
	public void severalInsertsInANewPlanUndoOneByOne() {
		String id = engine.create("Filas " + System.nanoTime()).id();
		ops.addTask(id, "A", null, null);
		ops.addTask(id, "B", null, null);
		ops.addResource(id, "R1");
		ops.addResource(id, "R2");
		assertEquals(1, ops.undo(id).resources().size());
		assertEquals(0, ops.undo(id).resources().size());
		assertEquals(1, ops.undo(id).tasks().size());
		assertEquals(0, ops.undo(id).tasks().size());
		ops.redo(id);
		assertEquals(2, ops.redo(id).tasks().size());
	}

	@FunctionalInterface
	private interface Step {
		void run(OpenProject p) throws Exception;
	}

	/** do, undo, redo, undo, redo: the plan alternates between exactly two states */
	private void cycles(String what, Step step) {
		String id = engine.create("Ciclos " + System.nanoTime()).id();
		ops.addTask(id, "Existente", null, null);
		String before = plan(ops.snapshot(id));
		String after = plan(ops.mutate(id, what, step::run));
		for (int i = 0; i < 2; i++) {
			assertEquals(what + ": undo " + i, before, plan(ops.undo(id)));
			assertEquals(what + ": redo " + i, after, plan(ops.redo(id)));
		}
	}

	@Test
	public void insertsSurviveRepeatedUndoAndRedo() {
		cycles("one task", p -> ops.newTask(p, root(p), -1, "A"));
		cycles("one resource", p -> ops.newResource(p, "R"));
		cycles("after the last row", p -> ops.newTask(p, root(p), 1, "A"));
		cycles("summary and subtask", p -> ops.newTask(p, ops.newTask(p, root(p), -1, "G"), -1, "A"));
		cycles("task linked to another", p -> ops.setField(p.project().getTaskOutline(), ops.newTask(p, root(p), -1, "B"), "Field.predecessors", "1"));
		cycles("new resource assigned to a new task", p -> {
			ops.newResource(p, "R");
			ops.setField(p.project().getTaskOutline(), ops.newTask(p, root(p), -1, "A"), "Field.resourceNames", "R");
		});
	}

	/** tasks with dates and links, resources, assignments */
	private static String plan(Dto.Snapshot s) {
		return names(s) + " " + s.tasks().stream().map(t -> t.predecessors().size()).toList()
				+ " " + s.resources().stream().map(Dto.Resource::name).toList() + " " + s.assignments().size();
	}

	private static com.projity.grouping.core.Node root(OpenProject p) {
		return (com.projity.grouping.core.Node) p.project().getTaskOutline().getRoot();
	}

	@Test
	public void freshProjectHasNothingToUndo() {
		Dto.Snapshot s = ops.snapshot(engine.open(SAMPLE).id());
		assertNull(s.project().undoLabel());
		assertNull(s.project().redoLabel());
	}

	@Test
	public void undoRedoTextEditRestoresScheduleExactly() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot before = ops.snapshot(id);
		Dto.Task t = leaf(before);
		Dto.Snapshot edited = ops.updateTask(id, t.uid(), Map.of("duration", "40d", "name", "Cambiada"));
		assertEquals("Editar tarea", edited.project().undoLabel());
		assertTrue(edited.project().finish() != before.project().finish() || task(edited, t.uid()).duration() != t.duration());

		Dto.Snapshot undone = ops.undo(id);
		assertEquals(t.name(), task(undone, t.uid()).name());
		assertEquals(t.duration(), task(undone, t.uid()).duration());
		assertEquals(before.project().finish(), undone.project().finish());
		assertEquals("Editar tarea", undone.project().redoLabel());

		Dto.Snapshot redone = ops.redo(id);
		assertEquals("Cambiada", task(redone, t.uid()).name());
		assertEquals(task(edited, t.uid()).duration(), task(redone, t.uid()).duration());
	}

	@Test
	public void undoStructureAndResourceActions() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot before = ops.snapshot(id);
		ops.addTask(id, "Temporal", null, null);
		ops.addResource(id, "Recurso temporal");
		Dto.Task first = leaf(before);
		ops.deleteTasks(id, List.of(first.uid()));

		ops.undo(id); // delete
		ops.undo(id); // resource
		Dto.Snapshot back = ops.undo(id); // insert
		assertEquals(before.tasks().size(), back.tasks().size());
		assertEquals(before.resources().size(), back.resources().size());
		assertNull(back.project().undoLabel());
		assertEquals(names(before), names(back));
	}

	@Test
	public void newEditClearsRedo() {
		String id = engine.open(SAMPLE).id();
		Dto.Task t = leaf(ops.snapshot(id));
		ops.updateTask(id, t.uid(), Map.of("name", "A"));
		ops.undo(id);
		Dto.Snapshot s = ops.updateTask(id, t.uid(), Map.of("name", "B"));
		assertNull(s.project().redoLabel());
	}

	private static Dto.Task leaf(Dto.Snapshot s) {
		return s.tasks().stream().filter(x -> !x.summary() && !x.milestone()).findFirst().orElseThrow();
	}

	private static Dto.Task task(Dto.Snapshot s, long uid) {
		return s.tasks().stream().filter(x -> x.uid() == uid).findFirst().orElseThrow();
	}

	private static List<String> names(Dto.Snapshot s) {
		return s.tasks().stream().map(x -> x.id() + ":" + x.name() + ":" + x.start() + ":" + x.finish()).toList();
	}
}
