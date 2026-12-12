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

	@Before
	public void fakeJira() throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", ex -> {
			requests.add(ex.getRequestMethod() + " " + ex.getRequestURI());
			String auth = ex.getRequestHeaders().getFirst("Authorization");
			String path = ex.getRequestURI().getPath();
			String body;
			int status = 200;
			if (!("Bearer " + TOKEN).equals(auth)) {
				status = 401;
				body = "{}";
			} else if (path.equals("/rest/api/2/myself")) {
				body = "{\"name\":\"jperez\",\"displayName\":\"Juan Pérez\"}";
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
		assertTrue(preview.get(1).changes().toString(), preview.get(1).changes().contains("asignada a Ana Pérez (recurso nuevo)"));
		assertTrue(preview.get(1).changes().contains("después de WEB-1"));

		Dto.Snapshot s = sync.apply(id, new Dto.JiraImport(found, "Jira", true));
		Dto.Task t1 = task(s, "WEB-1"), t2 = task(s, "WEB-2"), t3 = task(s, "WEB-3");
		assertEquals("WEB-1 · Login page", t1.name());
		assertEquals("Juan Pérez", t1.resourceNames());
		assertEquals("16 h estimate, one person full time", 16.0, t1.workHours(), 0.001);
		assertEquals("Ana Pérez", t2.resourceNames());
		assertEquals("blocked by -> finish to start", t1.uid(), (long) t2.predecessors().get(0).predecessorUid());
		assertTrue("starts after its blocker", t2.start() >= t1.finish());
		assertEquals("grouped under the summary task", task(s, "Jira").uid(), (long) t1.parentUid());
		assertNull(t3.resourceNames() == null || t3.resourceNames().isBlank() ? null : t3.resourceNames());
		assertEquals("Ana Pérez is new, Juan Pérez existed", base.resources().size() + 1, s.resources().size());
		assertTrue(t1.notes().contains("/browse/WEB-1"));
		assertEquals("one undo step", "Importar de Jira (3)", s.project().undoLabel());

		// Jira changed: new summary and estimate. Importing again updates, never duplicates.
		issuesJson = issues(issue("WEB-1", "Login page v2", "Juan Pérez", 24 * 3600, "2026-12-15", null),
				issue("WEB-2", "Session API", "Pérez, Ana", 8 * 3600, null, "WEB-1"));
		List<Dto.JiraIssue> again = new JiraClient(settings).search("project = WEB", 50);
		List<Dto.JiraPreviewItem> p2 = sync.preview(id, again);
		assertEquals("update", p2.get(0).action());
		assertEquals("same", p2.get(1).action());
		Dto.Snapshot s2 = sync.apply(id, new Dto.JiraImport(again, "Jira", true));
		assertEquals(s.tasks().size(), s2.tasks().size());
		assertEquals("WEB-1 · Login page v2", task(s2, "WEB-1").name());
		assertEquals(1, task(s2, "WEB-2").predecessors().size());

		// the whole import, both times, goes away with undo and comes back with redo
		Dto.Snapshot undone = ops.undo(id);
		assertEquals(s.tasks().size(), undone.tasks().size());
		assertEquals("WEB-1 · Login page", task(undone, "WEB-1").name());
		Dto.Snapshot empty = ops.undo(id);
		assertEquals(base.tasks().size(), empty.tasks().size());
		assertEquals("new people go with the import", base.resources().size(), empty.resources().size());
		assertEquals(s.tasks().size(), ops.redo(id).tasks().size());
		assertEquals("and again", base.tasks().size(), ops.undo(id).tasks().size());
		assertEquals(s.tasks().size(), ops.redo(id).tasks().size());
		assertEquals("WEB-1 · Login page v2", task(ops.redo(id), "WEB-1").name());

		// Cadence Plan only reads from Jira
		assertTrue(requests.toString(), requests.stream().allMatch(r -> r.startsWith("GET ")));
		assertTrue(requests.stream().anyMatch(r -> r.contains("jql=project+%3D+WEB")));
	}

	@Test
	public void refreshesProgressAndWorkFromTheIssuesInThePlan() {
		String id = engine.open(java.nio.file.Paths.get(System.getProperty("cadence.root", ".."))
				.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath()).id();
		ops.addResource(id, "Juan Pérez");
		sync.apply(id, new Dto.JiraImport(new JiraClient(settings).search("project = WEB", 50), "Jira", true));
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
		assertTrue(p2.changes().toString(), p2.changes().contains("avance 0 % → 25 %"));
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
		assertEquals("one undo step", "Actualizar desde Jira (2)", s.project().undoLabel());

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
		return new Dto.JiraIssue("X-1", "x", null, null, null, estimate, null, List.of(), null, category, spent, remaining);
	}

	private static String progress(String key, String assignee, String status, String category, int spent, int remaining) {
		return "{\"key\":\"" + key + "\",\"fields\":{\"summary\":\"s\",\"status\":{\"name\":\"" + status
				+ "\",\"statusCategory\":{\"key\":\"" + category + "\"}},\"assignee\":{\"displayName\":\"" + assignee
				+ "\"},\"timeoriginalestimate\":28800,\"timespent\":" + spent + ",\"timeestimate\":" + remaining + ",\"issuelinks\":[]}}";
	}

	private static Dto.Task task(Dto.Snapshot s, String prefix) {
		return s.tasks().stream().filter(t -> t.name().equals(prefix) || t.name().startsWith(prefix + JiraSync.SEP)).findFirst()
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
}
