package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.BeforeClass;
import org.junit.After;
import org.junit.Test;

import com.projity.exchange.LocalFileImporter;
import com.projity.pm.task.Project;

/**
 * Open -> save -> reopen must preserve what the desktop app shows. Files are compared
 * semantically (task tree, schedule, links, assignments, resources): byte equality is not
 * possible because the engine re-serialises its objects and renumbers ids on load.
 */
public class PodRoundTripTest {
	@After
	public void closeAll() {
		for (OpenProject p : Engine.get().list()) Engine.get().close(p);
	}

	private static final Path ROOT = Paths.get(System.getProperty("cadence.root", "..")).toAbsolutePath().normalize();
	private static final Path SAMPLES = ROOT.resolve("openproj_build/resources/samples");
	private static Engine engine;
	private static Ops ops;

	@BeforeClass
	public static void boot() {
		engine = Engine.get();
		ops = new Ops(engine);
	}

	@Test
	public void samplesOpenWithTasksAndResources() throws IOException {
		for (Path pod : samples()) {
			OpenProject p = engine.open(pod);
			Dto.Snapshot s = ops.snapshot(p.id());
			engine.close(p);
			assertFalse(pod + " has no tasks", s.tasks().isEmpty());
			assertTrue(pod + " has no finish", s.project().finish() > s.project().start());
		}
	}

	@Test
	public void samplesSurviveRoundTrip() throws IOException {
		for (Path pod : samples()) {
			OpenProject original = engine.open(pod);
			Dto.Snapshot before = ops.snapshot(original.id());
			Path copy = Files.createTempFile("roundtrip-", ".pod");
			try {
				engine.save(original, copy);
				assertPodLayout(copy);
				engine.close(original); // the engine keeps one instance per project
				Dto.Snapshot after = ops.snapshot(engine.open(copy).id());
				assertEquals(pod.getFileName() + " tasks", normalize(before), normalize(after));
				assertEquals(pod.getFileName() + " resources", resources(before), resources(after));
				// and through the exact class the desktop app uses for File > Open
				assertNotNull(readWithDesktopImporter(copy));
			} finally {
				Files.deleteIfExists(copy);
			}
		}
	}

	@Test
	public void projectBuiltFromApiSurvivesRoundTrip() throws IOException {
		OpenProject p = engine.create("Prueba web");
		String id = p.id();
		ops.addResource(id, "Ana");
		ops.addResource(id, "Luis");
		Dto.Snapshot s = ops.addTask(id, "Fase 1", null, null);
		long phase = s.tasks().get(0).uid();
		s = ops.addTask(id, "Diseño", null, phase);
		long design = last(s).uid();
		s = ops.addTask(id, "Construcción", null, design);
		long build = last(s).uid();
		ops.indentTasks(id, List.of(design), 1);
		ops.indentTasks(id, List.of(build), 1);
		ops.updateTask(id, design, Map.of("duration", "3d", "resourceNames", "Ana"));
		ops.updateTask(id, build, Map.of("duration", "5d", "resourceNames", "Ana;Luis",
				"predecessors", String.valueOf(row(ops.snapshot(id), design))));
		s = ops.snapshot(id);

		Dto.Task b = byUid(s, build);
		assertEquals(Long.valueOf(phase), b.parentUid());
		assertEquals(1, b.predecessors().size());
		assertTrue("successor starts after predecessor", b.start() >= byUid(s, design).finish());
		assertEquals(3, s.assignments().size());

		Path file = Files.createTempFile("api-", ".pod");
		try {
			engine.save(p, file);
			assertPodLayout(file);
			engine.close(p);
			Dto.Snapshot reopened = ops.snapshot(engine.open(file).id());
			assertEquals(normalize(s), normalize(reopened));
			assertEquals(resources(s), resources(reopened));
			assertNotNull(readWithDesktopImporter(file));
		} finally {
			Files.deleteIfExists(file);
		}
	}

	/** .pod = Java serialisation of DocumentData + separator + MSPDI XML fallback. */
	private static void assertPodLayout(Path file) throws IOException {
		byte[] b = Files.readAllBytes(file);
		assertTrue("Java serialisation header", (b[0] & 0xff) == 0xAC && (b[1] & 0xff) == 0xED);
		String tail = new String(b, StandardCharsets.ISO_8859_1);
		assertTrue("XML recovery section", tail.contains("@@@@@@@@@@ProjectLibreSeparator_MSXML@@@@@@@@@@"));
	}

	private static Project readWithDesktopImporter(Path file) {
		return engine.call(() -> {
			LocalFileImporter importer = new LocalFileImporter();
			importer.setFileName(file.toString());
			importer.importFile();
			return importer.getProject();
		});
	}

	private static List<Path> samples() throws IOException {
		List<Path> out = new ArrayList<>();
		try (DirectoryStream<Path> ds = Files.newDirectoryStream(SAMPLES, "*.pod")) {
			ds.forEach(out::add);
		}
		assertFalse("no sample .pod files in " + SAMPLES, out.isEmpty());
		return out;
	}

	/** Everything the UI shows for a task, with uids replaced by row-stable references. */
	private static List<String> normalize(Dto.Snapshot s) {
		Map<Long, String> names = new HashMap<>();
		for (Dto.Task t : s.tasks()) names.put(t.uid(), t.id() + ":" + t.name());
		List<String> out = new ArrayList<>();
		for (Dto.Task t : s.tasks()) {
			StringBuilder links = new StringBuilder();
			for (Dto.Link l : t.predecessors()) links.append(names.get(l.predecessorUid())).append(l.type()).append(l.lag()).append(',');
			StringBuilder asg = new StringBuilder();
			for (Dto.Assignment a : s.assignments())
				if (a.taskUid() == t.uid()) asg.append(resourceName(s, a.resourceUid())).append('@').append(a.units()).append('/').append(round(a.workHours())).append(',');
			out.add(String.join("|", String.valueOf(t.id()), t.name(), String.valueOf(t.level()),
					String.valueOf(t.parentUid() == null ? null : names.get(t.parentUid())), String.valueOf(t.start()),
					String.valueOf(t.finish()), String.valueOf(t.duration()), String.valueOf(t.percentComplete()),
					String.valueOf(t.milestone()), String.valueOf(t.summary()), String.valueOf(t.critical()),
					links.toString(), asg.toString(), String.valueOf(round(t.cost())), String.valueOf(round(t.workHours())),
					String.valueOf(t.baselineStart()), String.valueOf(t.baselineFinish()), String.valueOf(t.notes())));
		}
		return out;
	}

	private static List<String> resources(Dto.Snapshot s) {
		List<String> out = new ArrayList<>();
		for (Dto.Resource r : s.resources())
			out.add(String.join("|", r.name(), String.valueOf(r.initials()), r.type(), String.valueOf(r.group()),
					String.valueOf(r.maxUnits()), String.valueOf(r.standardRateText()), String.valueOf(r.costPerUseText())));
		return out;
	}

	private static String resourceName(Dto.Snapshot s, long uid) {
		for (Dto.Resource r : s.resources()) if (r.uid() == uid) return r.name();
		return "?" + uid;
	}

	private static long round(double v) {
		return Math.round(v * 100);
	}

	private static Dto.Task last(Dto.Snapshot s) {
		return s.tasks().get(s.tasks().size() - 1);
	}

	private static Dto.Task byUid(Dto.Snapshot s, long uid) {
		for (Dto.Task t : s.tasks()) if (t.uid() == uid) return t;
		throw new AssertionError("missing task " + uid);
	}

	private static long row(Dto.Snapshot s, long uid) {
		return byUid(s, uid).id();
	}
}
