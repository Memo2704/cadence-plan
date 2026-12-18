package org.cadenceplan.integrations;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import com.sun.net.httpserver.HttpServer;

import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.Engine;
import org.cadenceplan.engine.EngineException;
import org.cadenceplan.engine.JiraSync;
import org.cadenceplan.engine.OpenProject;
import org.cadenceplan.engine.Ops;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Read-only Jira import against a local fake Jira Data Center. */
public class JiraTest {
	private static final String TOKEN = "test-token-not-real";

	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final JiraSync sync = new JiraSync(engine, ops);
	private final List<String> requests = Collections.synchronizedList(new ArrayList<>());
	private HttpServer server;
	private Path dir;
	private Settings settings;
	private volatile String issuesJson;
	/** when set, answers each search by its JQL; null makes Jira refuse the query (400) */
	private volatile java.util.function.Function<String, String> searchByJql;

	@Before
	public void fakeJira() throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", ex -> {
			requests.add(ex.getRequestMethod() + " " + ex.getRequestURI());
			String auth = ex.getRequestHeaders().getFirst("Authorization");
			String path = ex.getRequestURI().getPath();
			String body;
			int status = 200;
			String basic = "Basic " + java.util.Base64.getEncoder().encodeToString(("jperez:" + TOKEN).getBytes(StandardCharsets.UTF_8));
			if ("Bearer captcha".equals(auth)) {
				status = 401;
				body = "{}";
				ex.getResponseHeaders().add("X-Seraph-LoginReason", "AUTHENTICATION_DENIED");
			} else if ("Bearer sso".equals(auth)) { // a company login page answers instead of Jira
				body = "<!DOCTYPE html><html><body>Iniciar sesión</body></html>";
			} else if (!("Bearer " + TOKEN).equals(auth) && !basic.equals(auth)) {
				status = 401;
				body = "{}";
				ex.getResponseHeaders().add("X-Seraph-LoginReason", "AUTHENTICATED_FAILED");
			} else if (path.equals("/rest/api/2/myself")) {
				body = "{\"name\":\"jperez\",\"displayName\":\"Juan Pérez\"}";
			} else if (path.equals("/rest/api/2/search") && searchByJql != null) {
				String q = ex.getRequestURI().getRawQuery(), jql = "";
				for (String part : q.split("&"))
					if (part.startsWith("jql=")) jql = java.net.URLDecoder.decode(part.substring(4), StandardCharsets.UTF_8);
				body = searchByJql.apply(jql);
				if (body == null) {
					status = 400;
					body = "{\"errorMessages\":[\"Field does not exist\"]}";
				}
			} else if (path.equals("/rest/api/2/search")) {
				body = issuesJson;
			} else {
				status = 404;
				body = "{}";
			}
			byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
			ex.getResponseHeaders().add("Content-Type", "application/json");
			ex.sendResponseHeaders(status, bytes.length);
			try (OutputStream o = ex.getResponseBody()) {
				o.write(bytes);
			}
		});
		server.start();
		dir = Files.createTempDirectory("cadence-settings");
		settings = new Settings(dir.resolve("settings.json"));
		settings.setJira("http://127.0.0.1:" + server.getAddress().getPort() + "/", TOKEN);
		issuesJson = issues(issue("WEB-1", "Login page", "Juan Pérez", 16 * 3600, "2026-12-15", null),
				issue("WEB-2", "Session API", "Pérez, Ana", 8 * 3600, null, "WEB-1"),
				issue("WEB-3", "Logout", null, null, null, null));
	}

	@After
	public void stop() throws IOException {
		server.stop(0);
		for (OpenProject p : engine.list()) engine.close(p);
		Files.deleteIfExists(dir.resolve("settings.json"));
		Files.deleteIfExists(dir);
	}

	@Test
	public void testsTheTokenAndKeepsItOutOfThePublicView() throws IOException {
		assertEquals("Juan Pérez", new JiraClient(settings).test());
		Map<String, Object> view = settings.publicView();
		assertFalse("the token never reaches the browser", view.toString().contains(TOKEN));
		assertEquals(Boolean.TRUE, ((Map<?, ?>) view.get("jira")).get("hasToken"));
		// stored outside the project, read back by a new instance; null keeps the token
		settings.setJira(settings.jira().baseUrl(), null);
		assertEquals(TOKEN, new Settings(dir.resolve("settings.json")).jira().token());

		settings.setJira(settings.jira().baseUrl(), "wrong");
		try {
			new JiraClient(settings).test();
			fail("401 expected");
		} catch (EngineException e) {
			assertTrue(e.getMessage(), e.getMessage().contains("401"));
			assertFalse(e.getMessage().contains("wrong"));
		}
	}

	/** D-38: username + password (Basic) where personal tokens are off, and why a login fails. */
	@Test
	public void basicLoginAndExplainedFailures() throws IOException {
		String url = settings.jira().baseUrl();
		settings.setJira(url, TOKEN, "jperez");
		assertEquals("Juan Pérez", new JiraClient(settings).test());
		assertEquals("jperez", ((Map<?, ?>) settings.publicView().get("jira")).get("user"));
		assertEquals("the user stays when only the address changes", "jperez", new Settings(dir.resolve("settings.json")).jira().user());

		settings.setJira(url, "wrong", "jperez");
		String sso = failure(), refused;
		assertTrue(sso, sso.contains("401") && sso.contains("SSO"));
		settings.setJira(url, "wrong", "");
		refused = failure();
		assertTrue("advice for a personal token", refused.contains("user and password"));
		assertFalse(refused.contains("wrong"));

		settings.setJira(url, "captcha", "");
		assertTrue(failure().contains("CAPTCHA"));
		settings.setJira(url, "sso", "");
		assertTrue(failure().contains("web page"));
		assertTrue(requests.stream().allMatch(r -> r.startsWith("GET ")));

		assertTrue(new Settings.Jira("https://empresa.atlassian.net", "t", null, null, null).cloud());
		assertFalse(new Settings.Jira("https://jira.empresa.com/jira", "t", null, null, null).cloud());
		settings.setJira("https://empresa.atlassian.net", "t", "");
		assertTrue("Cloud needs the email", new JiraClient(settings).advice(401).contains("email"));
	}

	private String failure() {
		try {
			new JiraClient(settings).test();
		} catch (EngineException e) {
			return e.getMessage();
		}
		throw new AssertionError("the login should fail");
	}

	/**
	 * D-38: the plan's dates against its tickets', read only. Names as pasted from Jira (tabs
	 * around the key) count, the plan does not change, and the roadmap's extra tickets are listed.
	 */
	@Test
	public void comparesPlanDatesWithJiraWithoutChangingThem() throws IOException {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		Dto.Snapshot s = ops.snapshot(id);
		long last = s.tasks().get(s.tasks().size() - 1).uid();
		s = ops.addTask(id, "\tDEMO-1\t[Exp] Alpha", null, last);
		s = ops.addTask(id, "DEMO-2 Beta", null, byKey(s, "DEMO-1").uid());
		s = ops.addTask(id, "[DEMO-3] Gamma", null, byKey(s, "DEMO-2").uid());
		s = ops.addTask(id, "DEMO-4 · Gone", null, byKey(s, "DEMO-3").uid());
		s = ops.addTask(id, "DEMO-5 Done", null, byKey(s, "DEMO-4").uid());
		for (String k : List.of("DEMO-1", "DEMO-2", "DEMO-3", "DEMO-4", "DEMO-5"))
			s = ops.updateTask(id, byKey(s, k).uid(), Map.of("duration", "3d"));
		Dto.Snapshot before = s;
		java.time.ZoneId zone = java.time.ZoneId.systemDefault();
		java.time.LocalDate f1 = day(byKey(s, "DEMO-1").finish() - 1), f2 = day(byKey(s, "DEMO-2").finish() - 1);
		settings.setJiraDateFields("customfield_1", "customfield_2");
		issuesJson = issues(dated("DEMO-1", "indeterminate", null, f1.plusDays(4) + "T18:00:00.000-0300"),
				dated("DEMO-2", "new", day(byKey(s, "DEMO-2").start()).toString(), f2.toString()),
				dated("DEMO-3", "new", null, null), dated("DEMO-5", "done", null, f1.minusDays(30).toString()),
				dated("DEMO-9", "new", null, null));

		JiraClient client = new JiraClient(settings);
		org.cadenceplan.engine.JiraDates dates = new org.cadenceplan.engine.JiraDates(engine);
		assertEquals(List.of("DEMO-1", "DEMO-2", "DEMO-3", "DEMO-4", "DEMO-5"), dates.keys(id));
		List<Dto.JiraIssue> found = client.byKeys(dates.keys(id));
		assertTrue(requests.toString(), requests.get(requests.size() - 1).contains("customfield_2"));
		long early = s.project().start();
		Dto.JiraDates r = dates.compare(id, found, client.search("filter = Roadmap", 50), "customfield_1", "customfield_2", early);
		assertEquals("customfield_2", r.endField());
		Dto.JiraDateItem i1 = item(r, "DEMO-1"), i2 = item(r, "DEMO-2"), i3 = item(r, "DEMO-3"), i4 = item(r, "DEMO-4"), i5 = item(r, "DEMO-5");
		assertEquals("differs", i1.state());
		assertEquals("Jira ends 4 days after the plan", Integer.valueOf(4), i1.endDiffDays());
		assertEquals("ok", i2.state());
		assertEquals(Integer.valueOf(0), i2.startDiffDays());
		assertEquals("noDate", i3.state());
		assertEquals("missing", i4.state());
		assertEquals("done", i5.state());
		assertEquals(List.of("DEMO-9"), r.onlyInJira().stream().map(Dto.JiraIssue::key).toList());

		// a month later: the plan's finish has passed and nothing is done
		long later = java.time.LocalDate.from(f2).plusDays(30).atStartOfDay(zone).toInstant().toEpochMilli();
		Dto.JiraDates r2 = dates.compare(id, found, List.of(), null, "customfield_2", later);
		assertEquals("late", item(r2, "DEMO-2").state());
		assertEquals(Integer.valueOf(30), item(r2, "DEMO-2").planLateDays());
		assertEquals(Integer.valueOf(30), item(r2, "DEMO-2").jiraLateDays());
		assertEquals("still differs, and late too", "differs", item(r2, "DEMO-1").state());
		assertNotNull(item(r2, "DEMO-1").planLateDays());
		assertNull("done is never late", item(r2, "DEMO-5").planLateDays());

		Dto.Snapshot after = ops.snapshot(id);
		for (Dto.Task t : before.tasks()) {
			Dto.Task a = after.tasks().stream().filter(x -> x.uid() == t.uid()).findFirst().orElseThrow();
			assertEquals(t.name(), t.start(), a.start());
			assertEquals(t.name(), t.finish(), a.finish());
		}
		assertEquals("nothing to undo: the comparison changed nothing", before.project().undoLabel(), after.project().undoLabel());
		assertTrue(requests.stream().allMatch(x -> x.startsWith("GET ")));
		assertEquals("the progress refresh finds pasted names too", List.of("DEMO-1", "DEMO-2", "DEMO-3", "DEMO-4", "DEMO-5"), sync.keys(id));
	}

	private static java.time.LocalDate day(long millis) {
		return java.time.Instant.ofEpochMilli(millis).atZone(java.time.ZoneOffset.UTC).toLocalDate();
	}

	private static Dto.Task byKey(Dto.Snapshot s, String key) {
		return s.tasks().stream().filter(t -> key.equals(JiraSync.keyOf(t.name()))).findFirst().orElseThrow(() -> new AssertionError("no task " + key));
	}

	private static Dto.JiraDateItem item(Dto.JiraDates r, String key) {
		return r.items().stream().filter(i -> i.key().equals(key)).findFirst().orElseThrow(() -> new AssertionError("no item " + key));
	}

	private static String dated(String key, String category, String start, String end) {
		return "{\"key\":\"" + key + "\",\"fields\":{\"summary\":\"s\",\"status\":{\"name\":\"x\",\"statusCategory\":{\"key\":\"" + category
				+ "\"}},\"issuelinks\":[],\"customfield_1\":" + (start == null ? "null" : "\"" + start + "\"") + ",\"customfield_2\":"
				+ (end == null ? "null" : "\"" + end + "\"") + "}}";
	}

	@Test
	public void importsIssuesAsTasksAndReimportsWithoutDuplicates() {
		// a plan read from a file (brand-new plans have a separate, older undo problem with inserted rows)
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		ops.addResource(id, "Juan Pérez");
		Dto.Snapshot base = ops.snapshot(id);
		List<Dto.JiraIssue> found = new JiraClient(settings).search("project = WEB", 50);
		assertEquals(3, found.size());
		Dto.JiraIssue web1 = found.get(0);
		assertEquals(16.0, web1.estimateHours(), 0.001);
		assertNotNull(web1.dueDate());
		assertEquals(List.of("WEB-1"), found.get(1).blockedBy());
		assertTrue(web1.url().endsWith("/browse/WEB-1"));

		List<Dto.JiraPreviewItem> preview = sync.preview(id, found);
		assertTrue(preview.stream().allMatch(p -> p.action().equals("new")));
		assertTrue(preview.get(1).changes().toString(), preview.get(1).changes().contains("assigned to Ana Pérez (new person)"));
		assertTrue(preview.get(1).changes().contains("after WEB-1"));

		Dto.Snapshot s = sync.apply(id, new Dto.JiraImport(found, "Jira", true, null, null, null, null, null, null));
		Dto.Task t1 = task(s, "WEB-1"), t2 = task(s, "WEB-2"), t3 = task(s, "WEB-3");
		assertEquals("the issue type first (D-56)", "[Story] WEB-1 · Login page", t1.name());
		assertEquals("Juan Pérez", t1.resourceNames());
		assertEquals("16 h estimate, one person full time", 16.0, t1.workHours(), 0.001);
		assertEquals("Ana Pérez", t2.resourceNames());
		assertEquals("blocked by -> finish to start", t1.uid(), (long) t2.predecessors().get(0).predecessorUid());
		assertTrue("starts after its blocker", t2.start() >= t1.finish());
		assertEquals("grouped under the summary task", task(s, "Jira").uid(), (long) t1.parentUid());
		assertNull(t3.resourceNames() == null || t3.resourceNames().isBlank() ? null : t3.resourceNames());
		assertEquals("Ana Pérez is new, Juan Pérez existed", base.resources().size() + 1, s.resources().size());
		assertTrue(t1.notes().contains("/browse/WEB-1"));
		assertEquals("one undo step", "Import from Jira (3)", s.project().undoLabel());

		// Jira changed: new summary and estimate. Importing again updates, never duplicates.
		issuesJson = issues(issue("WEB-1", "Login page v2", "Juan Pérez", 24 * 3600, "2026-12-15", null),
				issue("WEB-2", "Session API", "Pérez, Ana", 8 * 3600, null, "WEB-1"));
		List<Dto.JiraIssue> again = new JiraClient(settings).search("project = WEB", 50);
		List<Dto.JiraPreviewItem> p2 = sync.preview(id, again);
		assertEquals("update", p2.get(0).action());
		assertEquals("same", p2.get(1).action());
		Dto.Snapshot s2 = sync.apply(id, new Dto.JiraImport(again, "Jira", true, null, null, null, null, null, null));
		assertEquals(s.tasks().size(), s2.tasks().size());
		assertEquals("[Story] WEB-1 · Login page v2", task(s2, "WEB-1").name());
		assertEquals(1, task(s2, "WEB-2").predecessors().size());

		// the whole import, both times, goes away with undo and comes back with redo
		Dto.Snapshot undone = ops.undo(id);
		assertEquals(s.tasks().size(), undone.tasks().size());
		assertEquals("[Story] WEB-1 · Login page", task(undone, "WEB-1").name());
		Dto.Snapshot empty = ops.undo(id);
		assertEquals(base.tasks().size(), empty.tasks().size());
		assertEquals("new people go with the import", base.resources().size(), empty.resources().size());
		assertEquals(s.tasks().size(), ops.redo(id).tasks().size());
		assertEquals("and again", base.tasks().size(), ops.undo(id).tasks().size());
		assertEquals(s.tasks().size(), ops.redo(id).tasks().size());
		assertEquals("[Story] WEB-1 · Login page v2", task(ops.redo(id), "WEB-1").name());

		// Cadence Plan only reads from Jira
		assertTrue(requests.toString(), requests.stream().allMatch(r -> r.startsWith("GET ")));
		assertTrue(requests.stream().anyMatch(r -> r.contains("jql=project+%3D+WEB")));
	}

	@Test
	public void refreshesProgressAndWorkFromTheIssuesInThePlan() {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		ops.addResource(id, "Juan Pérez");
		sync.apply(id, new Dto.JiraImport(new JiraClient(settings).search("project = WEB", 50), "Jira", true, null, null, null, null, null, null));
		assertEquals(List.of("WEB-1", "WEB-2", "WEB-3"), sync.keys(id));
		requests.clear();

		// WEB-1 done, WEB-2 half a day logged of 16 h (12 h left), WEB-3 gone from Jira
		issuesJson = issues(progress("WEB-1", "Juan Pérez", "Done", "done", 18 * 3600, 0),
				progress("WEB-2", "Pérez, Ana", "In Progress", "indeterminate", 4 * 3600, 12 * 3600));
		List<Dto.JiraIssue> found = new JiraClient(settings).byKeys(sync.keys(id));
		assertEquals(2, found.size());
		assertEquals(4.0, found.get(1).spentHours(), 0.001);
		assertEquals("indeterminate", found.get(1).statusCategory());
		assertTrue(requests.toString(), requests.get(0).contains("validateQuery=false"));
		assertTrue(requests.get(0).contains("key+in+%28WEB-1%2CWEB-2%2CWEB-3%29"));

		List<Dto.JiraProgressItem> preview = sync.progressPreview(id, found);
		assertEquals(3, preview.size());
		Dto.JiraProgressItem p1 = preview.get(0), p2 = preview.get(1), p3 = preview.get(2);
		assertEquals("update", p1.action());
		assertEquals(1.0, p1.percentAfter(), 1e-9);
		assertEquals("logged 4 of 4 + 12", 0.25, p2.percentAfter(), 1e-9);
		assertEquals(16.0, p2.workAfter(), 1e-9);
		assertTrue(p2.changes().toString(), p2.changes().contains("progress 0 % → 25 %"));
		assertEquals("missing", p3.action());

		long statusDate = ops.snapshot(id).project().start() + 10 * 86_400_000L;
		Dto.Snapshot s = sync.applyProgress(id, new Dto.JiraProgressRequest(found, true, statusDate));
		Dto.Task t1 = task(s, "WEB-1"), t2 = task(s, "WEB-2"), t3 = task(s, "WEB-3");
		assertEquals(1.0, t1.percentComplete(), 1e-6);
		assertEquals("work follows Jira: 18 h logged, nothing left", 18.0, t1.workHours(), 0.01);
		assertEquals(0.25, t2.percentComplete(), 1e-6);
		assertEquals(16.0, t2.workHours(), 0.01);
		assertEquals("untouched", 0.0, t3.percentComplete(), 1e-9);
		assertTrue("status date set (the engine keeps the end of that day)", Math.abs(s.project().statusDate() - statusDate) < 86_400_000L);
		assertEquals("one undo step", "Update from Jira (2)", s.project().undoLabel());

		// without updating work only the % changes; undo restores everything
		Dto.Snapshot undone = ops.undo(id);
		assertEquals(0.0, task(undone, "WEB-2").percentComplete(), 1e-9);
		assertEquals(8.0, task(undone, "WEB-2").workHours(), 0.01);
		Dto.Snapshot s2 = sync.applyProgress(id, new Dto.JiraProgressRequest(found, false, null));
		assertEquals(0.25, task(s2, "WEB-2").percentComplete(), 1e-6);
		assertEquals(8.0, task(s2, "WEB-2").workHours(), 0.01);

		// To Do with nothing logged is 0 %; in progress with nothing logged leaves the % alone
		assertEquals(0.0, JiraSync.percentFrom(jira("new", null, null, 8.0)), 1e-9);
		assertNull(JiraSync.percentFrom(jira("indeterminate", null, null, 8.0)));
		assertEquals("remaining from the original estimate", 0.75, JiraSync.percentFrom(jira("indeterminate", 6.0, null, 8.0)), 1e-9);
		assertEquals("over the estimate but not done", 0.99, JiraSync.percentFrom(jira("indeterminate", 10.0, 0.0, 8.0)), 1e-9);
		assertNull("logged, no estimate at all", JiraSync.percentFrom(jira("indeterminate", 3.0, null, null)));

		assertTrue(requests.toString(), requests.stream().allMatch(r -> r.startsWith("GET ")));
	}

	private static Dto.JiraIssue jira(String category, Double spent, Double remaining, Double estimate) {
		return new Dto.JiraIssue("X-1", "x", null, null, null, estimate, null, List.of(), null, category, spent, remaining, null, null, null, null);
	}

	private static String progress(String key, String assignee, String status, String category, int spent, int remaining) {
		return "{\"key\":\"" + key + "\",\"fields\":{\"summary\":\"s\",\"status\":{\"name\":\"" + status
				+ "\",\"statusCategory\":{\"key\":\"" + category + "\"}},\"assignee\":{\"displayName\":\"" + assignee
				+ "\"},\"timeoriginalestimate\":28800,\"timespent\":" + spent + ",\"timeestimate\":" + remaining + ",\"issuelinks\":[]}}";
	}

	private static Dto.Task task(Dto.Snapshot s, String prefix) {
		return s.tasks().stream().filter(t -> t.name().equals(prefix) || prefix.equals(JiraSync.keyOf(t.name()))).findFirst()
				.orElseThrow(() -> new AssertionError("no task " + prefix));
	}

	private static String issues(String... issues) {
		return "{\"startAt\":0,\"maxResults\":50,\"total\":" + issues.length + ",\"issues\":[" + String.join(",", issues) + "]}";
	}

	private static String issue(String key, String summary, String assignee, Integer estimate, String due, String blockedBy) {
		String links = blockedBy == null ? "[]"
				: "[{\"type\":{\"name\":\"Blocks\",\"inward\":\"is blocked by\",\"outward\":\"blocks\"},\"inwardIssue\":{\"key\":\""
						+ blockedBy + "\"}}]";
		return "{\"key\":\"" + key + "\",\"fields\":{\"summary\":\"" + summary + "\",\"issuetype\":{\"name\":\"Story\"},"
				+ "\"status\":{\"name\":\"To Do\"},\"assignee\":" + (assignee == null ? "null" : "{\"displayName\":\"" + assignee + "\"}")
				+ ",\"timeoriginalestimate\":" + estimate + ",\"duedate\":" + (due == null ? "null" : "\"" + due + "\"")
				+ ",\"issuelinks\":" + links + "}}";
	}

	/** An epic and its issues into the plan, as Data Center links them ("Epic Link", no Rank), D-42. */
	@Test
	public void importsAnEpicWithItsIssues() {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		searchByJql = jql -> {
			if (jql.startsWith("key in (WEB-100)")) return issues(issue("WEB-100", "Checkout", null, null, null, null));
			if (jql.startsWith("parent = ")) return issues(); // Data Center: an epic is nobody's parent
			if (jql.equals("\"Epic Link\" = WEB-100"))
				return issues(issue("WEB-101", "Cart", "Juan Pérez", 16 * 3600, null, null),
						issue("WEB-102", "Payment", "Juan Pérez", 8 * 3600, null, "WEB-101"));
			return null; // ORDER BY Rank: no Rank field in this Jira
		};
		ops.addResource(id, "Juan Pérez");
		JiraClient.Epic e = new JiraClient(settings).epic("https://jira-01.example.com/browse/web-100");
		assertEquals("the key from a link, not the host", "WEB-100", e.epic().key());
		assertEquals(List.of("WEB-101", "WEB-102"), e.children().stream().map(Dto.JiraIssue::key).toList());

		// 1. nothing in the plan for it: a new phase named after the epic
		Dto.JiraEpic preview = sync.epicPreview(id, e.epic(), e.children());
		assertNull(preview.taskUid());
		assertEquals("WEB-100 · Checkout", preview.group());
		long day = 86_400_000L;
		long from = Math.floorDiv(ops.snapshot(id).project().start(), day) * day + 21 * day;
		List<Dto.JiraIssue> issues = preview.items().stream().map(Dto.JiraPreviewItem::issue).toList();
		Dto.Snapshot s = sync.apply(id, new Dto.JiraImport(issues, preview.group(), true, from, null, null, null, null, null));
		Dto.Task epic = task(s, "WEB-100"), cart = task(s, "WEB-101"), pay = task(s, "WEB-102");
		assertTrue(epic.summary());
		assertEquals(Long.valueOf(epic.uid()), cart.parentUid());
		assertEquals(Long.valueOf(epic.uid()), pay.parentUid());
		assertTrue("new tasks start no earlier than the day chosen", cart.start() >= from);
		assertTrue("blocked by WEB-101", pay.start() >= cart.finish());
		ops.undo(id);
		assertTrue("one undo step", ops.snapshot(id).tasks().stream().noneMatch(t -> String.valueOf(JiraSync.keyOf(t.name())).startsWith("WEB-10")));

		// 2. a placeholder in the roadmap, named like the epic but without its key, with an estimate and a person
		long uid = ops.addTask(id, "Checkout", null, null).tasks().stream().filter(t -> t.name().equals("Checkout")).findFirst().orElseThrow().uid();
		ops.updateTask(id, uid, java.util.Map.of("start", from + 7 * day, "duration", "5d", "resourceNames", "Juan Pérez"));
		long placeholderStart = Math.floorDiv(task(ops.snapshot(id), "Checkout").start(), day) * day;
		long promised = task(ops.snapshot(id), "Checkout").finish();
		Dto.JiraEpic byName = sync.epicPreview(id, e.epic(), e.children());
		assertEquals("suggested by its name", Long.valueOf(uid), byName.taskUid());
		assertEquals("name", byName.matchedBy());
		s = sync.apply(id, new Dto.JiraImport(issues, null, true, placeholderStart, uid, "WEB-100", true, null, null));
		Dto.Task holder = s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow();
		assertEquals("linked to the epic", "WEB-100 · Checkout", holder.name());
		assertTrue(holder.summary());
		assertEquals(Long.valueOf(uid), task(s, "WEB-101").parentUid());
		assertTrue("from where the placeholder was", task(s, "WEB-101").start() >= placeholderStart);
		assertTrue("the placeholder's own estimate does not count on top of its tasks",
				holder.resourceNames() == null || holder.resourceNames().isBlank());
		assertEquals(24.0, s.resources().stream().filter(r -> r.name().equals("Juan Pérez")).findFirst().orElseThrow().workHours(), 0.01);
		assertEquals("no second phase", 1, s.tasks().stream().filter(t -> t.name().startsWith("WEB-100")).count());
		assertEquals("the placeholder's finish stays as the phase's deadline (D-43)", Long.valueOf(promised), holder.deadline());
		assertTrue("the phase now ends with its tasks", holder.finish() != promised);
		ops.undo(id);
		Dto.Task back = task(ops.snapshot(id), "Checkout");
		assertNull("undone with the rest", back.deadline());
		assertEquals(promised, back.finish());
		s = sync.apply(id, new Dto.JiraImport(issues, null, true, placeholderStart, uid, "WEB-100", true, null, null));
		long later = promised + 3 * day;
		s = ops.updateTask(id, uid, java.util.Map.of("deadline", later));
		assertEquals("a phase's deadline can be edited", Long.valueOf(later), s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow().deadline());
		java.util.Map<String, Object> clear = new java.util.HashMap<>();
		clear.put("deadline", null);
		s = ops.updateTask(id, uid, clear);
		assertNull("and removed", s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow().deadline());

		// 3. now the phase carries the key: found by it
		Dto.JiraEpic byKey = sync.epicPreview(id, e.epic(), e.children());
		assertEquals(Long.valueOf(uid), byKey.taskUid());
		assertEquals("key", byKey.matchedBy());
		assertTrue("already imported", byKey.items().stream().allMatch(i -> i.action().equals("same")));

		// 4. the epic changes in Jira (D-44): WEB-101 closed, WEB-102 moved to another epic, WEB-103 added
		String done = issue("WEB-101", "Cart", "Juan Pérez", 16 * 3600, null, null).replace("\"status\":{\"name\":\"To Do\"}",
				"\"status\":{\"name\":\"Done\",\"statusCategory\":{\"key\":\"done\"}}");
		searchByJql = jql -> {
			if (jql.startsWith("key in (WEB-100)")) return issues(issue("WEB-100", "Checkout", null, null, null, null));
			if (jql.startsWith("parent = ")) return issues();
			if (jql.equals("\"Epic Link\" = WEB-100")) return issues(done, issue("WEB-103", "Receipt", null, 4 * 3600, null, "WEB-101"));
			return null;
		};
		ops.updateTask(id, task(ops.snapshot(id), "WEB-102").uid(), java.util.Map.of("notes", "kept by hand"));
		JiraClient.Epic changed = new JiraClient(settings).epic("WEB-100");
		Dto.JiraEpic sync2 = sync.epicPreview(id, changed.epic(), changed.children());
		assertEquals("key", sync2.matchedBy());
		java.util.Map<String, Dto.JiraPreviewItem> byIssue = new java.util.HashMap<>();
		for (Dto.JiraPreviewItem i : sync2.items()) byIssue.put(i.issue().key(), i);
		assertEquals("new", byIssue.get("WEB-103").action());
		assertEquals("update", byIssue.get("WEB-101").action());
		assertTrue(byIssue.get("WEB-101").changes().toString(), byIssue.get("WEB-101").changes().contains("closed in Jira: progress 0 % → 100 %"));
		assertEquals("no longer in the epic", List.of("WEB-102"), sync2.gone().stream().map(Dto.JiraEpicGone::key).toList());
		long goneUid = sync2.gone().get(0).taskUid();
		s = sync.apply(id, new Dto.JiraImport(sync2.items().stream().map(Dto.JiraPreviewItem::issue).toList(), null, true, null, uid, "WEB-100",
				false, true, List.of(goneUid)));
		assertEquals(1.0, task(s, "WEB-101").percentComplete(), 0.001);
		assertEquals("added inside the phase", Long.valueOf(uid), task(s, "WEB-103").parentUid());
		assertTrue("gone", s.tasks().stream().noneMatch(t -> "WEB-102".equals(JiraSync.keyOf(t.name()))));
		assertEquals("the kept deadline is not touched", s.tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow().deadline(),
				ops.snapshot(id).tasks().stream().filter(t -> t.uid() == uid).findFirst().orElseThrow().deadline());
		ops.undo(id);
		Dto.Snapshot before = ops.snapshot(id);
		assertEquals("one undo step", "kept by hand", task(before, "WEB-102").notes());
		assertEquals(0.0, task(before, "WEB-101").percentComplete(), 0.001);
		assertTrue(before.tasks().stream().noneMatch(t -> "WEB-103".equals(JiraSync.keyOf(t.name()))));
		assertTrue("Jira is only read", requests.stream().allMatch(r -> r.startsWith("GET ")));
	}

	/** D-56: any link type counts by its words, seen from either issue; «relates to» does not. */
	@Test
	public void readsDependsOnAndNeededByLinks() throws IOException {
		assertEquals(-1, JiraClient.order("depends on"));
		assertEquals(-1, JiraClient.order("is blocked by"));
		assertEquals(-1, JiraClient.order("Requires"));
		assertEquals(-1, JiraClient.order("está bloqueada por"));
		assertEquals(1, JiraClient.order("is needed by"));
		assertEquals(1, JiraClient.order("is depended on by"));
		assertEquals(1, JiraClient.order("blocks"));
		assertEquals(1, JiraClient.order("is required by"));
		assertEquals(0, JiraClient.order("relates to"));
		assertEquals(0, JiraClient.order("duplicates"));
		assertEquals(0, JiraClient.order("is cloned by"));

		String json = "{\"key\":\"WEB-20\",\"fields\":{\"summary\":\"s\",\"issuetype\":{\"name\":\"Bug\"},\"issuelinks\":["
				+ link("Dependency", "is needed by", "depends on", "outwardIssue", "WEB-21") // WEB-20 depends on WEB-21
				+ "," + link("Dependency", "is needed by", "depends on", "inwardIssue", "WEB-22") // WEB-20 is needed by WEB-22
				+ "," + link("Blocks", "is blocked by", "blocks", "outwardIssue", "WEB-23") // WEB-20 blocks WEB-23
				+ "," + link("Relates", "relates to", "relates to", "outwardIssue", "WEB-24") + "]}}";
		Dto.JiraIssue i = JiraClient.issue("http://jira", new com.fasterxml.jackson.databind.ObjectMapper().readTree(json), null, null);
		assertEquals(List.of("WEB-21"), i.blockedBy());
		assertEquals(List.of("WEB-22", "WEB-23"), i.blocks());
		assertEquals("Bug", i.type());
	}

	private static String link(String name, String inward, String outward, String side, String key) {
		return "{\"type\":{\"name\":\"" + name + "\",\"inward\":\"" + inward + "\",\"outward\":\"" + outward + "\"},\"" + side
				+ "\":{\"key\":\"" + key + "\"}}";
	}

	private static String linked(String key, String type, String assignee, String... links) {
		return "{\"key\":\"" + key + "\",\"fields\":{\"summary\":\"Item " + key + "\",\"issuetype\":{\"name\":\"" + type + "\"},"
				+ "\"status\":{\"name\":\"To Do\"},\"assignee\":" + (assignee == null ? "null" : "{\"displayName\":\"" + assignee + "\"}")
				+ ",\"timeoriginalestimate\":28800,\"issuelinks\":[" + String.join(",", links) + "]}}";
	}

	/**
	 * D-56: «depends on» and «is needed by» become predecessors like «is blocked by», also when the
	 * task that waits is already in the plan and not imported again, and a loop in Jira does not stop
	 * the import. Names start with the issue type.
	 */
	@Test
	public void importsDependsOnAndNeededByAsPredecessors() {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		issuesJson = issues(linked("WEB-5", "Story", null));
		sync.apply(id, new Dto.JiraImport(new JiraClient(settings).search("key = WEB-5", 50), "Jira", true, null, null, null, null, null, null));

		issuesJson = issues(linked("WEB-6", "Bug", null, link("Dependency", "is needed by", "depends on", "inwardIssue", "WEB-5")),
				linked("WEB-7", "Task", null, link("Dependency", "is needed by", "depends on", "outwardIssue", "WEB-6")),
				linked("WEB-8", "Task", null, link("Dependency", "is needed by", "depends on", "outwardIssue", "WEB-9")),
				linked("WEB-9", "Sub-task", null, link("Dependency", "is needed by", "depends on", "outwardIssue", "WEB-8")));
		List<Dto.JiraIssue> found = new JiraClient(settings).search("project = WEB", 50);
		List<Dto.JiraPreviewItem> preview = sync.preview(id, found);
		assertTrue(preview.get(0).changes().toString(), preview.get(0).changes().contains("before WEB-5"));
		assertTrue(preview.get(1).changes().toString(), preview.get(1).changes().contains("after WEB-6"));

		Dto.Snapshot s = sync.apply(id, new Dto.JiraImport(found, "Jira", true, null, null, null, null, null, null));
		Dto.Task w5 = task(s, "WEB-5"), w6 = task(s, "WEB-6"), w7 = task(s, "WEB-7"), w8 = task(s, "WEB-8"), w9 = task(s, "WEB-9");
		assertEquals("[Bug] WEB-6 · Item WEB-6", w6.name());
		assertEquals("[Sub-task] WEB-9 · Item WEB-9", w9.name());
		assertEquals("is needed by: the task already in the plan waits", List.of(w6.uid()), w5.predecessors().stream().map(Dto.Link::predecessorUid).toList());
		assertEquals("depends on", List.of(w6.uid()), w7.predecessors().stream().map(Dto.Link::predecessorUid).toList());
		assertEquals("a loop in Jira gives one link, not an error", 1, w8.predecessors().size() + w9.predecessors().size());
		assertTrue(w5.start() >= w6.finish());

		// importing again adds nothing: the links are there
		assertTrue(sync.preview(id, found).stream().noneMatch(i -> i.changes().stream().anyMatch(c -> c.startsWith("after") || c.startsWith("before"))));
		assertTrue(requests.stream().allMatch(r -> r.startsWith("GET ")));
	}

	/**
	 * D-56: a person changed in the plan stays when the epic or query is imported again; a change
	 * made in Jira since the last import is still brought. Kept in the .pod across save and reopen.
	 */
	@Test
	public void aPersonChangedInThePlanIsNotPutBack() throws IOException {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		ops.addResource(id, "Juan Pérez");
		ops.addResource(id, "Luis");
		Dto.Snapshot s = sync.apply(id, new Dto.JiraImport(new JiraClient(settings).search("project = WEB", 50), "Jira", true, null, null, null, null, null, null));
		assertEquals("Juan Pérez", task(s, "WEB-1").resourceNames());
		s = ops.updateTask(id, task(s, "WEB-1").uid(), Map.of("resourceNames", "Luis"));

		List<Dto.JiraIssue> again = new JiraClient(settings).search("project = WEB", 50);
		Dto.JiraPreviewItem p1 = sync.preview(id, again).get(0);
		assertEquals(p1.changes().toString(), "same", p1.action());
		assertTrue(p1.changes().toString(), p1.changes().contains("Jira: Juan Pérez, the plan keeps Luis"));
		s = sync.apply(id, new Dto.JiraImport(again, "Jira", true, null, null, null, null, null, null));
		assertEquals("imported again, the plan's person stays", "Luis", task(s, "WEB-1").resourceNames());

		// saved and reopened, the plan still knows who Jira had
		Path file = Files.createTempFile("cadence-jira", ".pod");
		try {
			OpenProject open = engine.find(id);
			engine.save(open, file);
			engine.close(open);
			id = engine.open(file).id();
			assertEquals("same", sync.preview(id, again).get(0).action());

			// Jira reassigns it: that change is brought
			issuesJson = issues(issue("WEB-1", "Login page", "Pérez, Ana", 16 * 3600, "2026-12-15", null));
			List<Dto.JiraIssue> moved = new JiraClient(settings).search("project = WEB", 50);
			Dto.JiraPreviewItem p2 = sync.preview(id, moved).get(0);
			assertEquals("update", p2.action());
			assertTrue(p2.changes().toString(), p2.changes().contains("reassigned to Ana Pérez (changed in Jira)"));
			s = sync.apply(id, new Dto.JiraImport(moved, "Jira", true, null, null, null, null, null, null));
			assertEquals("Ana Pérez", task(s, "WEB-1").resourceNames());
		} finally {
			for (OpenProject o : engine.list()) engine.close(o);
			Files.deleteIfExists(file);
		}
	}

	/**
	 * D-56: tasks imported before the assignee was kept (no record): the plan's person stays, an
	 * unassigned task gets Jira's, and the type is offered for the name.
	 */
	@Test
	public void tasksImportedBeforeKeepTheirPerson() {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		ops.addResource(id, "Juan Pérez");
		ops.addResource(id, "Luis");
		Dto.Snapshot s = ops.addTask(id, "WEB-1 · Login page", null, null);
		s = ops.updateTask(id, task(s, "WEB-1").uid(), Map.of("resourceNames", "Luis"));
		s = ops.addTask(id, "WEB-2 · Session API", null, task(s, "WEB-1").uid());
		List<Dto.JiraIssue> found = new JiraClient(settings).search("project = WEB", 50);
		List<Dto.JiraPreviewItem> preview = sync.preview(id, found);
		assertFalse(preview.get(0).changes().toString(), preview.get(0).changes().stream().anyMatch(c -> c.contains("reassigned")));
		assertTrue(preview.get(0).changes().contains("type «Story» at the start of the name"));
		assertTrue(preview.get(1).changes().toString(), preview.get(1).changes().contains("assigned to Ana Pérez (new person)"));
		s = sync.apply(id, new Dto.JiraImport(found, "Jira", true, null, null, null, null, null, null));
		assertEquals("Luis", task(s, "WEB-1").resourceNames());
		assertEquals("[Story] WEB-1 · Login page", task(s, "WEB-1").name());
		assertEquals("Ana Pérez", task(s, "WEB-2").resourceNames());

		assertEquals("WEB-12", JiraSync.keyOf("[Bug] WEB-12 · Crash"));
		assertEquals("WEB-12", JiraSync.keyOf("[WEB-12] Crash"));
		assertEquals("WEB-3", JiraSync.keyOf("[Sub-task] WEB-3 · x"));
		assertNull(JiraSync.keyOf("[API] Login"));
	}
}
