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
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;

import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.EngineException;

/**
 * Read-only Jira Data Center / Server client (REST API v2, personal access token as Bearer).
 * It only ever sends GET requests: Cadence Plan never creates or changes anything in Jira
 * (DECISIONS D-26). Writing would need a new, explicit decision.
 */
public final class JiraClient {
	static final String FIELDS = "summary,issuetype,status,assignee,timeoriginalestimate,timeestimate,duedate,issuelinks";
	private static final int PAGE = 100;
	public static final int MAX = 500;

	private final Settings settings;

	public JiraClient(Settings settings) {
		this.settings = settings;
	}

	/** Who the token belongs to (GET /rest/api/2/myself). */
	public String test() {
		JsonNode me = Http.get(base() + "/rest/api/2/myself", settings.jira().token(), "Jira");
		String name = me.path("displayName").asText("");
		return name.isEmpty() ? me.path("name").asText("?") : name;
	}

	/** Issues matching a JQL query, at most {@code max} (paged GET /rest/api/2/search). */
	public List<Dto.JiraIssue> search(String jql, int max) {
		if (jql == null || jql.isBlank()) throw new EngineException("Escribe una consulta JQL");
		int limit = Math.max(1, Math.min(max <= 0 ? 200 : max, MAX));
		String base = base();
		List<Dto.JiraIssue> out = new ArrayList<>();
		int start = 0;
		while (out.size() < limit) {
			String url = base + "/rest/api/2/search?jql=" + enc(jql) + "&fields=" + FIELDS + "&startAt=" + start
					+ "&maxResults=" + Math.min(PAGE, limit - out.size());
			JsonNode page = Http.get(url, settings.jira().token(), "Jira");
			JsonNode issues = page.path("issues");
			for (JsonNode i : issues) out.add(issue(base, i));
			start += issues.size();
			if (issues.size() == 0 || start >= page.path("total").asInt(0)) break;
		}
		return out;
	}

	static Dto.JiraIssue issue(String base, JsonNode i) {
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
				blockedBy, base + "/browse/" + key);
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
