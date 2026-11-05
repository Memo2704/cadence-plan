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
