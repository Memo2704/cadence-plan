/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.integrations;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.LinkedHashMap;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;

/**
 * Connection settings of the optional integrations (Jira, AI assistant), kept in the user's
 * home folder ({@code ~/.cadence-plan/settings.json}), never in the project or the repository.
 * Tokens stay on the server: {@link #publicView()} is what the browser gets, with only
 * {@code hasToken}. Both integrations are off until the user fills them in.
 */
public final class Settings {

	/** baseUrl e.g. https://jira.empresa.com (Data Center / Server); token: personal access token */
	public record Jira(String baseUrl, String token) {
		public boolean configured() {
			return notBlank(baseUrl) && notBlank(token);
		}
	}

	/** OpenAI-compatible chat completions endpoint: baseUrl up to /v1 (or equivalent), token, model */
	public record Ai(String baseUrl, String token, String model) {
		public boolean configured() {
			return notBlank(baseUrl) && notBlank(token) && notBlank(model);
		}
	}

	record Stored(Jira jira, Ai ai) {
	}

	private static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

	private final Path file;
	private Jira jira = new Jira(null, null);
	private Ai ai = new Ai(null, null, null);

	public Settings(Path file) {
		this.file = file;
		load();
	}

	/** ~/.cadence-plan/settings.json */
	public static Path defaultFile() {
		return Path.of(System.getProperty("user.home"), ".cadence-plan", "settings.json");
	}

	public Path file() {
		return file;
	}

	public synchronized Jira jira() {
		return jira;
	}

	public synchronized Ai ai() {
		return ai;
	}

	/** token: null keeps the stored one, "" removes it */
	public synchronized void setJira(String baseUrl, String token) throws IOException {
		jira = new Jira(trimUrl(baseUrl), token == null ? jira.token() : token.trim());
		save();
	}

	/** token: null keeps the stored one, "" removes it */
	public synchronized void setAi(String baseUrl, String token, String model) throws IOException {
		ai = new Ai(trimUrl(baseUrl), token == null ? ai.token() : token.trim(), model == null ? null : model.trim());
		save();
	}

	/** What the web may see: addresses and model, never the tokens. */
	public synchronized Map<String, Object> publicView() {
		Map<String, Object> j = new LinkedHashMap<>();
		j.put("baseUrl", jira.baseUrl());
		j.put("hasToken", notBlank(jira.token()));
		j.put("configured", jira.configured());
		Map<String, Object> a = new LinkedHashMap<>();
		a.put("baseUrl", ai.baseUrl());
		a.put("model", ai.model());
		a.put("hasToken", notBlank(ai.token()));
		a.put("configured", ai.configured());
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("jira", j);
		out.put("ai", a);
		out.put("file", file.toString());
		return out;
	}

	private void load() {
		if (!Files.isRegularFile(file)) return;
		try {
			Stored s = JSON.readValue(file.toFile(), Stored.class);
			if (s.jira() != null) jira = s.jira();
			if (s.ai() != null) ai = s.ai();
		} catch (IOException e) {
			System.err.println("No se pudo leer " + file + ": " + e.getMessage());
		}
	}

	private void save() throws IOException {
		Files.createDirectories(file.getParent());
		Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
		JSON.writeValue(tmp.toFile(), new Stored(jira, ai));
		try { // owner-only where the file system supports it (on Windows the home folder is already private)
			Files.setPosixFilePermissions(tmp, PosixFilePermissions.fromString("rw-------"));
		} catch (UnsupportedOperationException ignored) {
			// not a POSIX file system
		}
		Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
	}

	private static String trimUrl(String url) {
		if (url == null) return null;
		String u = url.trim();
		while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
		if (!u.isEmpty() && !u.matches("(?i)https?://.+")) throw new org.cadenceplan.engine.EngineException("La dirección debe empezar con http:// o https://");
		return u.isEmpty() ? null : u;
	}

	static boolean notBlank(String s) {
		return s != null && !s.isBlank();
	}
}
