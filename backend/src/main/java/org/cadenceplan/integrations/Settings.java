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

	/**
	 * baseUrl e.g. https://jira.empresa.com (Data Center / Server) or https://empresa.atlassian.net
	 * (Cloud). Without user, token is a personal access token (Bearer, Data Center). With user, the
	 * pair goes as Basic: email + API token on Cloud, username + password or token on a Data Center
	 * without personal tokens. startField / endField: the issue's dates the plan is compared with
	 * (D-38); null = none / the due date.
	 */
	public record Jira(String baseUrl, String token, String user, String startField, String endField) {
		public boolean configured() {
			return notBlank(baseUrl) && notBlank(token);
		}

		public boolean basic() {
			return notBlank(user);
		}

		/** Atlassian Cloud: Basic auth and the /rest/api/3/search/jql endpoint */
		public boolean cloud() {
			if (!notBlank(baseUrl)) return false;
			String host = java.net.URI.create(baseUrl).getHost();
			return host != null && (host.endsWith(".atlassian.net") || host.endsWith(".jira.com"));
		}

		/** the issue field compared with the plan's finish (the due date when none was chosen) */
		public String end() {
			return notBlank(endField) ? endField : "duedate";
		}
	}

	/**
	 * OpenAI-compatible chat completions endpoint: baseUrl up to /v1 (or equivalent), token, model.
	 * provider: "openai" (any compatible service, the default) or "copilot" (GitHub Copilot's API,
	 * which also needs the Copilot-Integration-Id header: integrationId, or the default).
	 */
	public record Ai(String baseUrl, String token, String model, String provider, String integrationId) {
		public static final String OPENAI = "openai", COPILOT = "copilot";

		public boolean configured() {
			return notBlank(baseUrl) && notBlank(token) && notBlank(model);
		}

		public boolean copilot() {
			return COPILOT.equals(provider);
		}
	}

	record Stored(Jira jira, Ai ai) {
	}

	private static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

	private final Path file;
	private Jira jira = new Jira(null, null, null, null, null);
	private Ai ai = new Ai(null, null, null, null, null);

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
		setJira(baseUrl, token, jira.user());
	}

	/** token: null keeps the stored one, "" removes it; user: blank = personal access token (Bearer) */
	public synchronized void setJira(String baseUrl, String token, String user) throws IOException {
		String u = user == null || user.isBlank() ? null : user.trim();
		jira = new Jira(trimUrl(baseUrl), token == null ? jira.token() : token.trim(), u, jira.startField(), jira.endField());
		save();
	}

	/** Which issue fields hold the dates compared with the plan (field ids, e.g. customfield_10015); blank = none / due date. */
	public synchronized void setJiraDateFields(String startField, String endField) throws IOException {
		jira = new Jira(jira.baseUrl(), jira.token(), jira.user(), fieldId(startField), fieldId(endField));
		save();
	}

	private static String fieldId(String id) {
		if (id == null || id.isBlank()) return null;
		String s = id.trim();
		if (!s.matches("[A-Za-z0-9_.-]{1,64}")) throw new org.cadenceplan.engine.EngineException("Campo de Jira no válido: " + s);
		return s;
	}

	/** token: null keeps the stored one, "" removes it */
	public synchronized void setAi(String baseUrl, String token, String model) throws IOException {
		setAi(baseUrl, token, model, Ai.OPENAI, null);
	}

	/** token: null keeps the stored one, "" removes it; provider: openai | copilot */
	public synchronized void setAi(String baseUrl, String token, String model, String provider, String integrationId) throws IOException {
		String p = Ai.COPILOT.equals(provider) ? Ai.COPILOT : Ai.OPENAI;
		String id = integrationId == null || integrationId.isBlank() ? null : integrationId.trim();
		if (id != null && !id.matches("[A-Za-z0-9._-]{1,64}"))
			throw new org.cadenceplan.engine.EngineException("Copilot-Integration-Id no válido: solo letras, números, «.», «_» y «-»");
		ai = new Ai(trimUrl(baseUrl), token == null ? ai.token() : token.trim(), model == null ? null : model.trim(), p, id);
		save();
	}

	/** What the web may see: addresses and model, never the tokens. */
	public synchronized Map<String, Object> publicView() {
		Map<String, Object> j = new LinkedHashMap<>();
		j.put("baseUrl", jira.baseUrl());
		j.put("user", jira.user());
		j.put("hasToken", notBlank(jira.token()));
		j.put("configured", jira.configured());
		j.put("cloud", jira.cloud());
		j.put("startField", jira.startField());
		j.put("endField", jira.end());
		Map<String, Object> a = new LinkedHashMap<>();
		a.put("baseUrl", ai.baseUrl());
		a.put("model", ai.model());
		a.put("provider", ai.copilot() ? Ai.COPILOT : Ai.OPENAI);
		a.put("integrationId", ai.integrationId());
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
