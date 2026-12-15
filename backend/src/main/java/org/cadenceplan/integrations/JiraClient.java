/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.integrations;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;

import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.EngineException;

/**
 * Read-only Jira client. It only ever sends GET requests: Cadence Plan never creates or changes
 * anything in Jira (DECISIONS D-26). Writing would need a new, explicit decision.
 * <ul>
 * <li>Data Center / Server: REST API v2, a personal access token as Bearer, or username and
 * password (or token) as Basic where personal tokens are not enabled.</li>
 * <li>Cloud (*.atlassian.net): email and API token as Basic, and the search endpoint Cloud keeps
 * ({@code /rest/api/3/search/jql}, paged with nextPageToken), D-38.</li>
 * </ul>
 */
public final class JiraClient {
	static final String FIELDS = "summary,issuetype,status,assignee,timeoriginalestimate,timeestimate,timespent,duedate,issuelinks,resolutiondate";
	/** keys per query: keeps the URL short */
	private static final int KEYS_PER_QUERY = 50;
	private static final int PAGE = 100;
	public static final int MAX = 500;

	private final Settings settings;

	public JiraClient(Settings settings) {
		this.settings = settings;
	}

	/** Who the credentials belong to (GET /myself), with advice when Jira refuses them. */
	public String test() {
		try {
			JsonNode me = get(base() + api() + "/myself");
			String name = me.path("displayName").asText("");
			return name.isEmpty() ? me.path("name").asText("?") : name;
		} catch (Http.Status e) {
			throw new EngineException(e.getMessage() + advice(e.status));
		}
	}

	/** What to try next when Jira refuses the login, for the way it is set up. */
	String advice(int status) {
		Settings.Jira j = settings.jira();
		if (status != 401 && status != 403) return "";
		if (j.cloud() && !j.basic())
			return " Jira Cloud no acepta tokens solos: escribe tu correo en «Usuario o correo» y usa un token de API (id.atlassian.com → Seguridad → Tokens de API).";
		if (j.cloud()) return " En Jira Cloud el usuario es tu correo y la contraseña es un token de API, no la contraseña de tu cuenta.";
		if (!j.basic())
			return " Si tu Jira no tiene habilitados los tokens personales (Perfil → Tokens de acceso personal), prueba con tu usuario y contraseña en «Usuario o correo».";
		return " Si la empresa entra a Jira con inicio de sesión único (SSO), la contraseña puede no servir aquí: pide que habiliten los tokens de acceso personal.";
	}

	/** Issues matching a JQL query, at most {@code max} (paged GET search). */
	public List<Dto.JiraIssue> search(String jql, int max) {
		if (jql == null || jql.isBlank()) throw new EngineException("Escribe una consulta JQL");
		int limit = Math.max(1, Math.min(max <= 0 ? 200 : max, MAX));
		String base = base();
		List<Dto.JiraIssue> out = new ArrayList<>();
		if (settings.jira().cloud()) {
			String next = null;
			while (out.size() < limit) {
				String url = base + "/rest/api/3/search/jql?jql=" + enc(jql) + "&fields=" + fields() + "&maxResults="
						+ Math.min(PAGE, limit - out.size()) + (next == null ? "" : "&nextPageToken=" + enc(next));
				JsonNode page = get(url);
				for (JsonNode i : page.path("issues")) out.add(issue(base, i));
				next = page.path("nextPageToken").asText(null);
				if (next == null || page.path("isLast").asBoolean(false) || page.path("issues").isEmpty()) break;
			}
			return out;
		}
		int start = 0;
		while (out.size() < limit) {
			String url = base + "/rest/api/2/search?jql=" + enc(jql) + "&fields=" + fields() + "&startAt=" + start
					+ "&maxResults=" + Math.min(PAGE, limit - out.size());
			JsonNode page = get(url);
			JsonNode issues = page.path("issues");
			for (JsonNode i : issues) out.add(issue(base, i));
			start += issues.size();
			if (issues.size() == 0 || start >= page.path("total").asInt(0)) break;
		}
		return out;
	}

	/**
	 * The current state of these issues (GET search with {@code key in (...)}). Keys that no longer
	 * exist are skipped instead of failing the whole query, so they are simply missing from the
	 * answer: Data Center with validateQuery=false; Cloud, which has no such switch, by asking
	 * for the keys of a refused query one by one.
	 */
	public List<Dto.JiraIssue> byKeys(Collection<String> keys) {
		String base = base();
		List<String> all = new ArrayList<>(new LinkedHashSet<>(keys));
		List<Dto.JiraIssue> out = new ArrayList<>();
		for (int from = 0; from < all.size(); from += KEYS_PER_QUERY) {
			List<String> chunk = all.subList(from, Math.min(all.size(), from + KEYS_PER_QUERY));
			for (String k : chunk)
				if (!k.matches("[A-Z][A-Z0-9_]*-[0-9]+")) throw new EngineException("Clave de Jira no válida: " + k);
			String jql = "key in (" + String.join(",", chunk) + ")";
			if (settings.jira().cloud()) {
				try {
					for (JsonNode i : get(base + "/rest/api/3/search/jql?jql=" + enc(jql) + "&fields=" + fields() + "&maxResults=" + chunk.size())
							.path("issues"))
						out.add(issue(base, i));
				} catch (Http.Status e) {
					if (e.status != 400) throw e;
					for (String k : chunk) // a key that does not exist makes Cloud refuse the whole query
						try {
							out.add(issue(base, get(base + "/rest/api/3/issue/" + k + "?fields=" + fields())));
						} catch (Http.Status missing) {
							if (missing.status != 404 && missing.status != 400) throw missing;
						}
				}
				continue;
			}
			String url = base + "/rest/api/2/search?jql=" + enc(jql) + "&fields=" + fields() + "&validateQuery=false&maxResults="
					+ chunk.size();
			for (JsonNode i : get(url).path("issues")) out.add(issue(base, i));
		}
		return out;
	}

	/** An issue (usually an epic) and the issues under it, in Jira's order. */
	public record Epic(Dto.JiraIssue epic, List<Dto.JiraIssue> children) {
	}

	/**
	 * An epic and its issues, from its key or a link to it (D-42). Cloud and recent Data Center
	 * link them with "parent", older Data Center with the "Epic Link" field, which Cloud no longer
	 * has: both are tried, and a query Jira refuses (an unknown field, no Rank to sort by) counts as
	 * no answer. For a story, "parent" gives its sub-tasks.
	 */
	public Epic epic(String keyOrLink) {
		String k = keyIn(keyOrLink);
		if (k == null) throw new EngineException("Escribe la clave de la épica (por ejemplo WEB-120) o pega su enlace de Jira");
		List<Dto.JiraIssue> found = byKeys(List.of(k));
		if (found.isEmpty()) throw new EngineException.NotFound("No se encontró " + k + " en Jira (o no tienes permiso para verla)");
		for (String jql : List.of("parent = " + k + " ORDER BY Rank", "\"Epic Link\" = " + k + " ORDER BY Rank", "parent = " + k,
				"\"Epic Link\" = " + k)) {
			try {
				List<Dto.JiraIssue> children = search(jql, MAX);
				children.removeIf(i -> i.key().equals(k));
				if (!children.isEmpty()) return new Epic(found.get(0), children);
			} catch (Http.Status e) {
				if (e.status != 400) throw e;
			}
		}
		return new Epic(found.get(0), List.of());
	}

	/** The issue key in what the user pasted: the key itself or a link (the last key in it: hosts can look like keys). */
	static String keyIn(String text) {
		if (text == null) return null;
		java.util.regex.Matcher m = java.util.regex.Pattern.compile("[A-Z][A-Z0-9_]*-[0-9]+").matcher(text.trim().toUpperCase(java.util.Locale.ROOT));
		String last = null;
		while (m.find()) last = m.group();
		return last;
	}

	/** Fields holding a date or a date and time, to choose which ones are compared with the plan. */
	public List<Dto.JiraField> dateFields() {
		List<Dto.JiraField> out = new ArrayList<>();
		for (JsonNode f : get(base() + api() + "/field")) {
			String type = f.path("schema").path("type").asText("");
			if (!type.equals("date") && !type.equals("datetime")) continue;
			out.add(new Dto.JiraField(f.path("id").asText(), f.path("name").asText(f.path("id").asText()), f.path("custom").asBoolean(false)));
		}
		out.sort((a, b) -> a.custom() != b.custom() ? (a.custom() ? 1 : -1) : a.name().compareToIgnoreCase(b.name()));
		return out;
	}

	/** the fields asked for: the usual ones plus the dates chosen for the comparison */
	private String fields() {
		Settings.Jira j = settings.jira();
		LinkedHashSet<String> f = new LinkedHashSet<>(List.of(FIELDS.split(",")));
		if (j.startField() != null) f.add(j.startField());
		f.add(j.end());
		return String.join(",", f);
	}

	private Dto.JiraIssue issue(String base, JsonNode i) {
		Settings.Jira j = settings.jira();
		return issue(base, i, j.startField(), j.end());
	}

	static Dto.JiraIssue issue(String base, JsonNode i, String startField, String endField) {
		String key = i.path("key").asText();
		JsonNode f = i.path("fields");
		Double hours = null;
		JsonNode est = f.path("timeoriginalestimate");
		if (!est.isNumber()) est = f.path("timeestimate");
		if (est.isNumber()) hours = est.asDouble() / 3600.0;
		Long due = null;
		String d = f.path("duedate").asText(null);
		if (d != null && d.length() >= 10) // end of that day: a deadline "on" the due date, not before it
			due = LocalDate.parse(d.substring(0, 10)).atTime(17, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
		List<String> blockedBy = new ArrayList<>();
		for (JsonNode l : f.path("issuelinks")) {
			JsonNode type = l.path("type");
			boolean blocks = "blocks".equalsIgnoreCase(type.path("name").asText())
					|| "blocks".equalsIgnoreCase(type.path("outward").asText());
			if (blocks && l.has("inwardIssue")) blockedBy.add(l.path("inwardIssue").path("key").asText());
		}
		return new Dto.JiraIssue(key, f.path("summary").asText(""), f.path("issuetype").path("name").asText(null),
				f.path("status").path("name").asText(null), text(f.path("assignee").path("displayName")), hours, due,
				blockedBy, base + "/browse/" + key, text(f.path("status").path("statusCategory").path("key")),
				seconds(f.path("timespent")), seconds(f.path("timeestimate")),
				startField == null ? null : day(f.path(startField)), day(f.path(endField == null ? "duedate" : endField)),
				day(f.path("resolutiondate")));
	}

	/**
	 * A date or date-time field as midnight UTC of its day, the way the engine and the web keep
	 * days; null if empty or not a date. The day is the one Jira shows: the first ten characters of
	 * "2027-03-15" or "2027-03-15T18:00:00.000-0300".
	 */
	static Long day(JsonNode n) {
		String s = n == null || n.isNull() || n.isMissingNode() ? null : n.asText(null);
		if (s == null || s.length() < 10) return null;
		try {
			return LocalDate.parse(s.substring(0, 10)).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
		} catch (java.time.format.DateTimeParseException e) {
			return null;
		}
	}

	private JsonNode get(String url) {
		Settings.Jira j = settings.jira();
		String auth = j.basic() ? Http.basic(j.user(), j.token()) : "Bearer " + j.token();
		return Http.getAuthorized(url, auth, "Jira", Map.of());
	}

	private String api() {
		return settings.jira().cloud() ? "/rest/api/3" : "/rest/api/2";
	}

	private static Double seconds(JsonNode n) {
		return n.isNumber() ? n.asDouble() / 3600.0 : null;
	}

	private String base() {
		Settings.Jira j = settings.jira();
		if (!j.configured()) throw new EngineException("Configura la dirección y el token de Jira primero (Ajustes → Jira)");
		return j.baseUrl();
	}

	private static String text(JsonNode n) {
		return n.isMissingNode() || n.isNull() || n.asText().isBlank() ? null : n.asText();
	}

	private static String enc(String s) {
		return URLEncoder.encode(s, StandardCharsets.UTF_8);
	}
}
