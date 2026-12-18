/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.ObjectStreamClass;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collection;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import com.projity.server.data.SerializedDataObject;

/**
 * .pod files saved by newer ProjectLibre versions (D-57). Those versions renamed the engine's
 * packages from {@code com.projity} to {@code com.projectlibre1} and kept the classes as they were,
 * so the engine cannot read them and falls back to the MS Project XML the file also carries. That
 * fallback (LocalFileImporter) loses the people's calendars and time off, moves holidays by the
 * computer's time zone and stretches tasks through their timephased work («1.625 days» for a 1-day
 * task). Here the file is rewritten with the classic names, the outer stream through the engine's
 * own classes and each object serialized inside it (tasks, people, calendars, some zipped) by
 * renaming its class names in place, and the engine then reads it like any other .pod.
 */
final class NewerPod {
	static final String NEWER = "com.projectlibre1.", CLASSIC = "com.projity.";
	private static final int MAGIC = 0xACED;

	private NewerPod() {
	}

	/** A Java-serialized .pod whose first classes are in the newer packages. */
	static boolean isNewer(Path file) {
		try (InputStream in = Files.newInputStream(file)) {
			byte[] head = in.readNBytes(512);
			if (head.length < 4 || (((head[0] & 0xff) << 8) | (head[1] & 0xff)) != MAGIC) return false;
			return new String(head, StandardCharsets.ISO_8859_1).contains(NEWER);
		} catch (IOException e) {
			return false;
		}
	}

	/** The same plan in the classic format, in a temporary file the caller deletes. */
	static Path toClassic(Path file) throws IOException, ClassNotFoundException, ReflectiveOperationException {
		Object version, doc;
		try (ObjectInputStream in = renaming(new BufferedInputStream(Files.newInputStream(file)))) {
			version = in.readObject();
			doc = version instanceof String ? in.readObject() : version; // LocalFileImporter: a version string may come first
		}
		renameInner(doc, NEWER, CLASSIC, Collections.newSetFromMap(new IdentityHashMap<>()));
		Path out = Files.createTempFile("cadence-classic-", ".pod");
		try (ObjectOutputStream o = new ObjectOutputStream(new BufferedOutputStream(Files.newOutputStream(out)))) {
			if (version instanceof String) o.writeObject(version);
			o.writeObject(doc);
		} catch (IOException | RuntimeException e) {
			Files.deleteIfExists(out);
			throw e;
		}
		return out;
	}

	/** Reads the newer classes as the engine's: same simple names and same serialVersionUID, other package. */
	private static ObjectInputStream renaming(InputStream s) throws IOException {
		return new ObjectInputStream(s) {
			@Override
			protected ObjectStreamClass readClassDescriptor() throws IOException, ClassNotFoundException {
				ObjectStreamClass d = super.readClassDescriptor();
				if (!d.getName().contains(NEWER)) return d;
				ObjectStreamClass local = ObjectStreamClass.lookup(Class.forName(d.getName().replace(NEWER, CLASSIC), false, NewerPod.class.getClassLoader()));
				if (local == null) throw new java.io.InvalidClassException(d.getName(), "no serializable class " + d.getName().replace(NEWER, CLASSIC));
				// arrays' ids come from their names; any other class must be the same one
				if (!d.getName().startsWith("[") && local.getSerialVersionUID() != d.getSerialVersionUID())
					throw new java.io.InvalidClassException(d.getName(), "differs from " + local.getName());
				return local;
			}
		};
	}

	/** Every serialized object the document holds (DataUtil keeps tasks, people, calendars… as bytes) gets the classic names. */
	static void renameInner(Object o, String from, String to, Set<Object> seen) throws ReflectiveOperationException, IOException {
		if (o == null || !seen.add(o)) return;
		if (o instanceof SerializedDataObject s && s.getSerialized() != null) s.setSerialized(renameStream(s.getSerialized(), from, to));
		if (o instanceof Collection<?> c) {
			for (Object x : c) renameInner(x, from, to, seen);
			return;
		}
		if (o instanceof Map<?, ?> m) {
			for (Map.Entry<?, ?> e : m.entrySet()) {
				renameInner(e.getKey(), from, to, seen);
				renameInner(e.getValue(), from, to, seen);
			}
			return;
		}
		if (o instanceof Object[] arr) {
			for (Object x : arr) renameInner(x, from, to, seen);
			return;
		}
		Class<?> k = o.getClass();
		if (!k.getName().startsWith(CLASSIC + "server.data.")) return; // only the document's own holders
		for (; k != null && k != Object.class; k = k.getSuperclass())
			for (Field f : k.getDeclaredFields()) {
				if (Modifier.isStatic(f.getModifiers()) || f.getType().isPrimitive() || f.getType() == byte[].class) continue;
				f.setAccessible(true);
				renameInner(f.get(o), from, to, seen);
			}
	}

	/** One serialized object's bytes, zipped or not, with its class names moved from one package root to the other. */
	static byte[] renameStream(byte[] bytes, String from, String to) throws IOException {
		boolean zip = bytes.length > 4 && bytes[0] == 'P' && bytes[1] == 'K'; // SerializeUtil zips calendars and people
		byte[] raw = zip ? unzip(bytes) : bytes;
		byte[] renamed = renameNames(raw, from, to);
		return zip ? zip(renamed) : renamed;
	}

	/**
	 * Class names in a serialization stream: a class descriptor (TC_CLASSDESC 0x72) and a field's type
	 * (TC_STRING 0x74, «Lcom/…;») carry the name as a 2-byte length and its text, so the length is
	 * written again. Only text that is a whole class name of the package root is touched.
	 */
	static byte[] renameNames(byte[] s, String from, String to) {
		String fromSlash = from.replace('.', '/'), toSlash = to.replace('.', '/');
		java.util.regex.Pattern name = java.util.regex.Pattern.compile("^\\[*L?(" + java.util.regex.Pattern.quote(from) + "|"
				+ java.util.regex.Pattern.quote(fromSlash) + ")[\\w./$;\\[]*$");
		ByteArrayOutputStream out = new ByteArrayOutputStream(s.length);
		int i = 0;
		while (i < s.length) {
			if ((s[i] == 0x72 || s[i] == 0x74) && i + 3 < s.length) {
				int len = ((s[i + 1] & 0xff) << 8) | (s[i + 2] & 0xff), start = i + 3;
				if (len > 0 && start + len <= s.length) {
					String text = new String(s, start, len, StandardCharsets.ISO_8859_1);
					if (name.matcher(text).matches()) {
						byte[] t = text.replace(from, to).replace(fromSlash, toSlash).getBytes(StandardCharsets.ISO_8859_1);
						out.write(s[i]);
						out.write(t.length >> 8);
						out.write(t.length & 0xff);
						out.writeBytes(t);
						i = start + len;
						continue;
					}
				}
			}
			out.write(s[i++]);
		}
		return out.toByteArray();
	}

	private static byte[] unzip(byte[] b) throws IOException {
		try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(b))) {
			if (z.getNextEntry() == null) throw new IOException("empty zipped object");
			return z.readAllBytes();
		}
	}

	private static byte[] zip(byte[] b) throws IOException {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		try (ZipOutputStream z = new ZipOutputStream(out)) {
			z.putNextEntry(new ZipEntry("Serialized"));
			z.write(b);
		}
		return out.toByteArray();
	}
}
