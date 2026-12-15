/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.engine;

import java.io.BufferedInputStream;
import java.io.InputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.OutputStream;
import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import com.projity.pm.task.Project;
import com.projity.server.data.DocumentData;

/**
 * Checks a file the engine just wrote before it replaces the user's (DECISIONS D-37). The engine's
 * writers catch their own exceptions and only print them, so "saved" proves nothing: a .pod whose
 * project part failed is the 47-byte header alone, and opening it gives an empty project.
 */
final class SaveCheck {
	private SaveCheck() {
	}

	/**
	 * null if the .pod reads back as the desktop reads it (version, then the project data);
	 * otherwise what is wrong, for the user.
	 */
	static String pod(Path file) {
		try {
			if (Files.size(file) < 64) return "the engine did not write the plan (a file of " + Files.size(file) + " bytes)";
			try (InputStream in = new BufferedInputStream(Files.newInputStream(file)); ObjectInputStream o = new ObjectInputStream(in)) {
				Object x = o.readObject();
				if (x instanceof String) x = o.readObject();
				if (!(x instanceof DocumentData)) return "the written file holds no plan";
			}
			return null;
		} catch (Exception e) {
			return "the written file cannot be read back (" + e.getClass().getSimpleName() + ")";
		}
	}

	/** null if the MS Project XML is complete. */
	static String xml(Path file) {
		try {
			long size = Files.size(file);
			if (size == 0) return "the engine did not write the XML";
			byte[] tail;
			try (InputStream in = Files.newInputStream(file)) {
				in.skip(Math.max(0, size - 256));
				tail = in.readAllBytes();
			}
			return new String(tail, StandardCharsets.UTF_8).contains("</Project>") ? null : "the XML was left incomplete";
		} catch (Exception e) {
			return "the written XML could not be read (" + e.getClass().getSimpleName() + ")";
		}
	}

	/**
	 * The engine's error, found by serialising the project again the way its writer does, with the
	 * exception left visible this time. Returned as " (Type: message)" for the user, or "" when
	 * the serialisation works (the failure was elsewhere: disk, MS Project XML). The stack trace
	 * goes to the log, which is what a bug report needs.
	 */
	static String cause(Project project) {
		try {
			DocumentData data = new com.projity.server.data.Serializer().serializeDocument(project);
			if (data == null) return " (the engine could not convert the plan)";
			try (ObjectOutputStream out = new ObjectOutputStream(OutputStream.nullOutputStream())) {
				out.writeObject(data);
			}
			return "";
		} catch (Throwable t) {
			Throwable root = t;
			while ((root instanceof InvocationTargetException || root.getCause() != null) && root.getCause() != null && root.getCause() != root)
				root = root.getCause();
			System.err.println("Save: the engine failed to serialize «" + project.getName() + "»");
			t.printStackTrace();
			String msg = root.getMessage();
			return " (" + root.getClass().getSimpleName() + (msg == null || msg.isBlank() ? "" : ": " + shorten(msg)) + ")";
		}
	}

	private static String shorten(String s) {
		return s.length() > 200 ? s.substring(0, 200) + "…" : s;
	}
}
