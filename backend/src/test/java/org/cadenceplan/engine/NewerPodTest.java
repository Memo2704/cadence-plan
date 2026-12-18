package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.stream.Stream;

import org.junit.After;
import org.junit.Test;

/**
 * D-57: a .pod saved by a newer ProjectLibre (its classes renamed to com.projectlibre1) opens in
 * full, the same as the classic file it was made from. The newer file is made here from a sample
 * by the reverse renaming, so no real plan is needed.
 */
public class NewerPodTest {
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", "..")).toAbsolutePath().normalize()
			.resolve("openproj_build/resources/samples/New Product.pod");

	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void opensAPodFromANewerProjectLibre() throws Exception {
		Dto.Snapshot classic = ops.snapshot(engine.open(SAMPLE).id());
		closeAll();

		Path dir = Files.createTempDirectory("cadence-newer");
		Path newer = dir.resolve("New Product.pod");
		try {
			Files.write(newer, newerFormat(SAMPLE));
			assertTrue(NewerPod.isNewer(newer));
			assertFalse(NewerPod.isNewer(SAMPLE));

			String id = engine.open(newer).id();
			Dto.Snapshot s = ops.snapshot(id);
			assertTrue(s.messages().toString(), s.messages().stream().anyMatch(m -> m.text().contains("newer version of ProjectLibre")));
			assertEquals(classic.tasks().size(), s.tasks().size());
			for (int i = 0; i < classic.tasks().size(); i++) {
				Dto.Task a = classic.tasks().get(i), b = s.tasks().get(i);
				assertEquals(a.name(), b.name());
				assertEquals(a.name(), a.durationText(), b.durationText());
				assertEquals(a.name(), a.start(), b.start());
				assertEquals(a.name(), a.finish(), b.finish());
				assertEquals(a.name(), a.resourceNames(), b.resourceNames());
				assertEquals(a.name(), a.predecessorsText(), b.predecessorsText());
			}
			assertEquals("people come with their calendars", classic.resources().size(), s.resources().size());
			assertEquals("the saved file stays the one opened", newer.toAbsolutePath(), engine.find(id).file());
			try (Stream<Path> tmp = Files.list(Paths.get(System.getProperty("java.io.tmpdir")))) {
				assertTrue("no converted copy left behind", tmp.noneMatch(f -> f.getFileName().toString().startsWith("cadence-classic-")));
			}
		} finally {
			closeAll();
			Files.deleteIfExists(newer);
			Files.deleteIfExists(dir);
		}
	}

	/** The classic file as a newer ProjectLibre writes it: the same objects, its classes in com.projectlibre1. */
	private static byte[] newerFormat(Path classic) throws Exception {
		Object version, doc;
		try (ObjectInputStream in = new ObjectInputStream(Files.newInputStream(classic))) {
			version = in.readObject();
			doc = version instanceof String ? in.readObject() : version;
		}
		NewerPod.renameInner(doc, NewerPod.CLASSIC, NewerPod.NEWER, Collections.newSetFromMap(new IdentityHashMap<>()));
		ByteArrayOutputStream bytes = new ByteArrayOutputStream();
		try (ObjectOutputStream out = new ObjectOutputStream(bytes)) {
			if (version instanceof String) out.writeObject(version);
			out.writeObject(doc);
		}
		// the inner objects no longer hold classic names, so this only renames the outer stream's classes
		return NewerPod.renameNames(bytes.toByteArray(), NewerPod.CLASSIC, NewerPod.NEWER);
	}

	@Test
	public void renamesOnlyWholeClassNames() {
		byte[] s = { 0x72, 0, 22, 'c', 'o', 'm', '.', 'p', 'r', 'o', 'j', 'i', 't', 'y', '.', 'p', 'm', '.', 't', 'a', 's', 'k', '.', 'X', 0x74, 0, 3, 'a',
				'b', 'c' };
		byte[] r = NewerPod.renameNames(s, NewerPod.CLASSIC, NewerPod.NEWER);
		String text = new String(r, java.nio.charset.StandardCharsets.ISO_8859_1);
		assertTrue(text, text.contains("com.projectlibre1.pm.task.X"));
		assertEquals("length rewritten", 28, ((r[1] & 0xff) << 8) | (r[2] & 0xff));
		assertTrue("other strings untouched", text.endsWith("abc"));
	}
}
