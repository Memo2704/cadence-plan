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
	static final String FIELDS = "summary,issuetype,status,assignee,timeoriginalestimate,timeestimate,timespent,duedate,issuelinks,resolutiondate,parent";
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
			return " Jira Cloud does not accept a token alone: write your email in «User or email» and use an API token (id.atlassian.com → Security → API tokens).";
		if (j.cloud()) return " On Jira Cloud the user is your email and the password is an API token, not your account password.";
		if (!j.basic())
			return " If your Jira does not have personal tokens enabled (Profile → Personal access tokens), try your user and password in «User or email».";
		return " If your company signs in to Jira with single sign-on (SSO), the password may not work here: ask for personal access tokens to be enabled.";
	}

	/** Issues matching a JQL query, at most {@code max} (paged GET search). */
	public List<Dto.JiraIssue> search(String jql, int max) {
		if (jql == null || jql.isBlank()) throw new EngineException("Write a JQL query");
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
				if (!k.matches("[A-Z][A-Z0-9_]*-[0-9]+")) throw new EngineException("Invalid Jira key: " + k);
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

	/** An issue (usually an epic) and the issues under it, in Jira's order; their sub-tasks too (D-59). */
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
		if (k == null) throw new EngineException("Write the epic's key (for example WEB-120) or paste its Jira link");
		List<Dto.JiraIssue> found = byKeys(List.of(k));
		if (found.isEmpty()) throw new EngineException.NotFound(k + " was not found in Jira (or you are not allowed to see it)");
		for (String jql : List.of("parent = " + k + " ORDER BY Rank", "\"Epic Link\" = " + k + " ORDER BY Rank", "parent = " + k,
				"\"Epic Link\" = " + k)) {
			try {
				List<Dto.JiraIssue> children = search(jql, MAX);
				children.removeIf(i -> i.key().equals(k));
				if (!children.isEmpty()) return new Epic(found.get(0), withSubtasks(children));
			} catch (Http.Status e) {
				if (e.status != 400) throw e;
			}
		}
		return new Epic(found.get(0), List.of());
	}

	/**
	 * These issues plus their sub-tasks (D-59), which neither "parent = epic" nor "Epic Link" lists:
	 * a sub-task only knows its own parent. Asked for with {@code parent in (...)}, GET like the rest.
	 */
	private List<Dto.JiraIssue> withSubtasks(List<Dto.JiraIssue> children) {
		java.util.LinkedHashMap<String, Dto.JiraIssue> all = new java.util.LinkedHashMap<>();
		List<String> parents = new ArrayList<>();
		for (Dto.JiraIssue c : children) {
			all.put(c.key(), c);
			if (c.parentKey() == null) parents.add(c.key()); // a sub-task has no sub-tasks
		}
		for (int from = 0; from < parents.size(); from += KEYS_PER_QUERY) {
			String in = "parent in (" + String.join(",", parents.subList(from, Math.min(parents.size(), from + KEYS_PER_QUERY))) + ")";
			for (String jql : List.of(in + " ORDER BY Rank", in)) {
				try {
					for (Dto.JiraIssue s : search(jql, MAX)) if (s.parentKey() != null) all.putIfAbsent(s.key(), s);
					break;
				} catch (Http.Status e) {
					if (e.status != 400) throw e; // no Rank to sort by: ask again without it
				}
			}
		}
		return new ArrayList<>(all.values());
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
		List<String> blockedBy = new ArrayList<>(), blocks = new ArrayList<>();
		for (JsonNode l : f.path("issuelinks")) {
			// Jira gives each link as this issue sees it: «outward» words for an outwardIssue, «inward» for an inwardIssue
			boolean out = l.has("outwardIssue");
			String other = l.path(out ? "outwardIssue" : "inwardIssue").path("key").asText("");
			if (other.isEmpty() || other.equals(key)) continue;
			JsonNode type = l.path("type");
			int order = order(type.path(out ? "outward" : "inward").asText(""));
			if (order == 0 && "blocks".equalsIgnoreCase(type.path("name").asText())) order = out ? 1 : -1;
			List<String> list = order < 0 ? blockedBy : order > 0 ? blocks : null;
			if (list != null && !list.contains(other)) list.add(other);
		}
		return new Dto.JiraIssue(key, f.path("summary").asText(""), f.path("issuetype").path("name").asText(null),
				f.path("status").path("name").asText(null), text(f.path("assignee").path("displayName")), hours, due,
				blockedBy, base + "/browse/" + key, text(f.path("status").path("statusCategory").path("key")),
				seconds(f.path("timespent")), seconds(f.path("timeestimate")),
				startField == null ? null : day(f.path(startField)), day(f.path(endField == null ? "duedate" : endField)),
				day(f.path("resolutiondate")), blocks, parentKey(f));
	}

	/** A sub-task's parent, or null. Cloud also gives an epic as «parent» of its issues: only sub-tasks count. */
	private static String parentKey(JsonNode fields) {
		if (!fields.path("issuetype").path("subtask").asBoolean(true)) return null;
		return text(fields.path("parent").path("key"));
	}

	/**
	 * How a link reads from the issue that has it (D-56): 1 when the other issue goes after this one
	 * («blocks», «is needed by», «is required by», «is depended on by»), -1 when it goes before
	 * («is blocked by», «depends on», «needs», «requires»), 0 when it says nothing about order
	 * («relates to», «duplicates», «clones»). Any link type counts, whatever its name, and the
	 * wording of a Jira set up in Spanish too.
	 */
	static int order(String words) {
		String s = words == null ? "" : java.text.Normalizer.normalize(words, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "")
				.toLowerCase(java.util.Locale.ROOT).replaceAll("\\s+", " ").trim();
		if (s.isEmpty()) return 0;
		if (GOES_FIRST.matcher(s).find()) return 1;
		if (WAITS.matcher(s).find()) return -1;
		return 0;
	}

	/** this issue goes first: the other one needs it */
	private static final java.util.regex.Pattern GOES_FIRST = java.util.regex.Pattern.compile(
			"^blocks\\b|\\b(needed|required|depended (up)?on|waited (for|on)) by\\b|\\bprerequisite (of|for)\\b|\\bdependency (of|for)\\b"
					+ "|\\bprecedes\\b|\\bbefore\\b|^bloquea\\b|\\bnecesari[oa] para\\b|\\brequerid[oa] por\\b|\\bprecede a\\b");

	/** this issue waits for the other one */
	private static final java.util.regex.Pattern WAITS = java.util.regex.Pattern.compile(
			"\\bblocked by\\b|\\bdepends (up)?on\\b|\\bdependent (up)?on\\b|\\bhas (a )?dependency on\\b|^needs\\b|^requires\\b"
					+ "|\\bwaits (for|on)\\b|\\bpreceded by\\b|\\bafter\\b|\\bbloquead[oa] por\\b|\\bdepende de\\b|^necesita\\b|^requiere\\b"
					+ "|\\bprecedid[oa] por\\b");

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
		if (!j.configured()) throw new EngineException("Set up the Jira address and token first (Settings → Jira)");
		return j.baseUrl();
	}

	private static String text(JsonNode n) {
		return n.isMissingNode() || n.isNull() || n.asText().isBlank() ? null : n.asText();
	}

	private static String enc(String s) {
		return URLEncoder.encode(s, StandardCharsets.UTF_8);
	}
}
