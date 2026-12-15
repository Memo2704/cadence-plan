package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.junit.After;
import org.junit.Test;

/** Unsaved-changes indicator, recovery copies, and what the UI selects after an action. */
public class DataSafetyTest {
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@After
	public void cleanUp() {
		for (OpenProject p : engine.list()) engine.close(p);
		engine.setRecoveryDir(null);
	}

	@Test
	public void unsavedIndicatorFollowsRealChanges() throws Exception {
		Path copy = Files.createTempFile("dirty-", ".pod");
		Files.copy(SAMPLE, copy, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
		try {
			OpenProject p = engine.open(copy);
			String id = p.id();
			assertFalse("just opened", ops.snapshot(id).project().dirty());
			long uid = ops.snapshot(id).tasks().get(1).uid();
			assertTrue("after an edit", ops.updateTask(id, uid, Map.of("name", "Cambio")).project().dirty());
			engine.bytes(p, ".pod"); // download
			assertTrue("a download is not a save", ops.snapshot(id).project().dirty());
			engine.save(p, copy);
			assertFalse("after saving", ops.snapshot(id).project().dirty());
			assertTrue("undo after saving changes the file content again", ops.undo(id).project().dirty());
		} finally {
			Files.deleteIfExists(copy);
		}
	}

	@Test
	public void recoveryCopiesOnlyForNewChangesAndGoAwayOnSaveOrClose() throws Exception {
		Path dir = Files.createTempDirectory("recovery-");
		Path copy = Files.createTempFile("recover-me-", ".pod");
		Files.copy(SAMPLE, copy, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
		engine.setRecoveryDir(dir);
		try {
			OpenProject p = engine.open(copy);
			String id = p.id();
			assertEquals("nothing to recover yet", 0, engine.autosave());
			long uid = ops.snapshot(id).tasks().get(1).uid();
			ops.updateTask(id, uid, Map.of("name", "Trabajo sin guardar"));
			assertEquals(1, engine.autosave());
			assertEquals("no new changes, no new copy", 0, engine.autosave());
			Path rec = only(dir);
			assertEquals(copy.getFileName().toString(), rec.getFileName().toString());
			assertTrue("the copy of a project that is still open is not offered for recovery",
					engine.liveRecoveryNames().contains(rec.getFileName().toString()));

			// the copy holds the unsaved edit (opened as a separate file)
			Path probe = Files.createTempFile("probe-", ".pod");
			Files.copy(rec, probe, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
			engine.close(p);
			assertFalse("closing removes the copy", Files.exists(rec));
			OpenProject r = engine.open(probe);
			assertTrue(ops.snapshot(r.id()).tasks().stream().anyMatch(t -> t.name().equals("Trabajo sin guardar")));
			engine.close(r);
			Files.deleteIfExists(probe);

			OpenProject again = engine.open(copy);
			ops.updateTask(again.id(), ops.snapshot(again.id()).tasks().get(1).uid(), Map.of("name", "Otra"));
			assertEquals(1, engine.autosave());
			engine.save(again, copy);
			assertFalse("saving removes the copy", Files.exists(only(dir, true)));
			assertFalse(engine.list().isEmpty());
		} finally {
			Files.deleteIfExists(copy);
			try (Stream<Path> s = Files.list(dir)) {
				for (Path f : s.toList()) Files.deleteIfExists(f);
			}
			Files.deleteIfExists(dir);
		}
	}

	/** D-37: the 47-byte file the engine leaves when its writer fails is never taken as saved. */
	@Test
	public void onlyAPodThatReadsBackCountsAsSaved() throws Exception {
		Path dir = Files.createTempDirectory("save-check-");
		Path header = dir.resolve("vacio.pod");
		Files.write(header, "@@@@@@@@@@ProjectLibreSeparator_MSXML@@@@@@@@@@".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
		Path garbage = dir.resolve("roto.pod");
		Files.write(garbage, new byte[4096]);
		Path copy = dir.resolve("bueno.pod");
		Files.copy(SAMPLE, copy);
		try {
			assertNotNull("header only", SaveCheck.pod(header));
			assertNotNull("not a serialized project", SaveCheck.pod(garbage));
			assertEquals("a real .pod", null, SaveCheck.pod(copy));

			OpenProject p = engine.open(copy);
			ops.updateTask(p.id(), ops.snapshot(p.id()).tasks().get(1).uid(), Map.of("name", "Guardado seguro"));
			engine.save(p, copy);
			assertEquals(null, SaveCheck.pod(copy));
			assertEquals("the engine serialises this project", "", SaveCheck.cause(p.project()));
			try (Stream<Path> s = Files.list(dir)) {
				assertEquals("no temporary file is left next to the project", 3, s.count());
			}
		} finally {
			for (OpenProject o : engine.list()) engine.close(o);
			try (Stream<Path> s = Files.list(dir)) {
				for (Path f : s.toList()) Files.deleteIfExists(f);
			}
			Files.deleteIfExists(dir);
		}
	}

	@Test
	public void actionsTellTheUiWhatToSelect() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot s = ops.snapshot(id);
		assertEquals(null, s.focus());
		Dto.Task last = s.tasks().get(s.tasks().size() - 1);
		Dto.Snapshot added = ops.addTask(id, "Nueva", null, last.uid());
		assertNotNull(added.focus());
		assertEquals("Nueva", added.tasks().stream().filter(t -> t.uid() == added.focus().get(0)).findFirst().orElseThrow().name());

		Dto.Task leaf = s.tasks().stream().filter(t -> !t.summary()).skip(2).findFirst().orElseThrow();
		Dto.Snapshot moved = ops.moveTasks(id, List.of(leaf.uid()), s.tasks().get(0).uid(), "before");
		assertEquals(1, moved.focus().size());
		assertEquals(leaf.name(), moved.tasks().stream().filter(t -> t.uid() == moved.focus().get(0)).findFirst().orElseThrow().name());
		assertEquals("focus is consumed", null, ops.snapshot(id).focus());

		Dto.Task withLag = ops.snapshot(id).tasks().stream().filter(t -> t.predecessors().stream().anyMatch(l -> l.lagText() != null))
				.findFirst().orElse(null);
		if (withLag != null) assertFalse(withLag.predecessors().stream().filter(l -> l.lagText() != null).findFirst().get().lagText().isBlank());
	}

	private static Path only(Path dir) throws Exception {
		return only(dir, false);
	}

	private static Path only(Path dir, boolean allowNone) throws Exception {
		try (Stream<Path> s = Files.list(dir)) {
			List<Path> files = s.filter(f -> f.toString().endsWith(".pod")).toList();
			if (allowNone && files.isEmpty()) return dir.resolve("none.pod");
			assertEquals(1, files.size());
			return files.get(0);
		}
	}
}
