package org.cadenceplan.integrations;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;

import org.cadenceplan.engine.Assistant;
import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.Engine;
import org.cadenceplan.engine.EngineException;
import org.cadenceplan.engine.Leveling;
import org.cadenceplan.engine.OpenProject;
import org.cadenceplan.engine.Ops;
import org.cadenceplan.engine.Scenarios;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** The planning assistant against a scripted, local OpenAI-compatible endpoint. */
public class AssistantTest {
	private static final String TOKEN = "test-ai-token-not-real";
	private static final ObjectMapper JSON = new ObjectMapper();
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();

	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Leveling leveling = new Leveling(engine, ops);
	private final Assistant assistant = new Assistant(engine, ops, leveling, new Scenarios(engine, ops, leveling));
	private final List<JsonNode> requests = Collections.synchronizedList(new ArrayList<>());
	private final Deque<String> script = new ArrayDeque<>();
	private HttpServer server;
	private Path dir;
	private Settings settings;
	private AssistantChat chat;

	@Before
	public void fakeModel() throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", ex -> {
			String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
			int status = 200;
			String out;
			if (!("Bearer " + TOKEN).equals(ex.getRequestHeaders().getFirst("Authorization"))) {
				status = 401;
				out = "{}";
			} else if (!ex.getRequestURI().getPath().equals("/v1/chat/completions")) {
				status = 404;
				out = "{}";
			} else {
				requests.add(JSON.readTree(body));
				out = script.isEmpty() ? "{\"error\":{\"message\":\"script exhausted\"}}" : script.pop();
				if (out.startsWith("500")) {
					status = 500;
					out = out.substring(3);
				}
			}
			byte[] bytes = out.getBytes(StandardCharsets.UTF_8);
			ex.getResponseHeaders().add("Content-Type", "application/json");
			ex.sendResponseHeaders(status, bytes.length);
			try (OutputStream o = ex.getResponseBody()) {
				o.write(bytes);
			}
		});
		server.start();
		dir = Files.createTempDirectory("cadence-settings");
		settings = new Settings(dir.resolve("settings.json"));
		settings.setAi("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/", TOKEN, "gpt-test");
		chat = new AssistantChat(settings, assistant, ops);
	}

	@After
	public void stop() throws IOException {
		server.stop(0);
		for (OpenProject p : engine.list()) engine.close(p);
		Files.deleteIfExists(dir.resolve("settings.json"));
		Files.deleteIfExists(dir);
	}

	@Test
	public void testsTheConnectionWithoutLeakingTheToken() {
		script.add(text("ok"));
		assertEquals("gpt-test respondió «ok»", new AiClient(settings).test());
		assertFalse(settings.publicView().toString().contains(TOKEN));
		assertEquals("gpt-test", requests.get(0).path("model").asText());
	}

	@Test
	public void proposesOnACopyAndAppliesAsOneUndoStep() {
		String id = engine.open(SAMPLE).id();
		ops.addResource(id, "Juan Pérez");
		Dto.Snapshot base = ops.snapshot(id);
		String baseUndo = base.project().undoLabel();

		script.add(calls(
				call("add_task", "{\"name\":\"API de pedidos\",\"duration\":\"2d\",\"resources\":[{\"resource\":\"Juan Pérez\"}],\"start\":\"2004-08-02\"}"),
				call("add_task", "{\"name\":\"Pruebas\",\"duration\":\"1d\",\"resources\":[\"Juan Pérez\"],\"predecessors\":[{\"task\":\"N1\"}],\"deadline\":\"2004-08-20\"}"),
				call("update_task", "{\"task\":\"T99999\",\"duration\":\"1d\"}"),
				call("add_task", "{\"name\":\"Sin dueño\",\"resources\":[\"Nadie\"]}")));
		script.add(calls(call("get_plan", "{}")));
		script.add(text("Propongo dos tareas para Juan."));
		Dto.AssistantReply r = chat.start(id, "Añade la API de pedidos para Juan desde el 2 de agosto");

		assertEquals("Propongo dos tareas para Juan.", r.reply());
		assertEquals(r.changes().toString(), 2, r.changes().size());
		assertTrue(r.changes().get(1), r.changes().get(1).contains("después de N1"));
		assertEquals("the plan itself is untouched", base.tasks().size(), ops.snapshot(id).tasks().size());
		assertEquals(baseUndo, ops.snapshot(id).project().undoLabel());
		Dto.Task api = task(r.scenario(), "API de pedidos"), tests = task(r.scenario(), "Pruebas");
		assertEquals(id, r.scenario().project().scenarioOf());
		assertTrue("the engine schedules the chain", tests.start() >= api.finish());
		assertEquals("Juan Pérez", api.resourceNames());

		// what the model was sent and got back
		JsonNode first = requests.get(0);
		assertEquals(7, first.path("tools").size());
		String system = first.path("messages").path(0).path("content").asText();
		assertTrue(system, system.contains("Plan «") && system.contains("Juan Pérez") && system.matches("(?s).*\\nT\\d+ \\| Begin project.*"));
		List<String> results = new ArrayList<>();
		for (JsonNode m : requests.get(1).path("messages")) if (m.path("role").asText().equals("tool")) results.add(m.path("content").asText());
		assertEquals(4, results.size());
		assertTrue(results.get(0), results.get(0).startsWith("Hecho: nueva tarea «API de pedidos»") && results.get(0).contains("[ref N1]"));
		assertTrue(results.get(2), results.get(2).startsWith("Error: Tarea no encontrada: T99999"));
		assertTrue(results.get(3), results.get(3).contains("No existe el recurso «Nadie»"));
		assertFalse("a failed call leaves nothing behind", r.scenario().tasks().stream().anyMatch(t -> t.name().equals("Sin dueño")));
		String plan = requests.get(2).path("messages").path(requests.get(2).path("messages").size() - 1).path("content").asText();
		assertTrue(plan, plan.contains("N2 | Pruebas") && plan.contains("límite 2004-08-20"));

		// a follow-up in the same proposal
		script.add(calls(call("update_task", "{\"task\":\"N2\",\"duration\":\"3d\"}")));
		script.add(text("Ahora las pruebas duran 3 días."));
		Dto.AssistantReply r2 = chat.say(r.session(), "Las pruebas necesitan 3 días");
		assertEquals(3, r2.changes().size());
		assertEquals(List.of("«Pruebas»: duración 3d"), r2.latest());
		assertEquals(r.scenarioId(), r2.scenarioId());

		// accepted: the same calls on the plan, one undo step
		Dto.Snapshot applied = assistant.accept(r.session());
		assertEquals("Asistente (3 cambios)", applied.project().undoLabel());
		assertNull(applied.project().scenarioOf());
		assertEquals(base.tasks().size() + 2, applied.tasks().size());
		assertEquals(24.0, task(applied, "Pruebas").workHours(), 0.01);
		assertTrue(task(applied, "Pruebas").start() >= task(applied, "API de pedidos").finish());
		assertEquals("same schedule as the preview", task(r2.scenario(), "Pruebas").finish(), task(applied, "Pruebas").finish());
		assertEquals(2, applied.focus().size());
		assertFalse("the proposal is closed", engine.list().stream().anyMatch(p -> p.id().equals(r.scenarioId())));
		assertEquals(base.tasks().size(), ops.undo(id).tasks().size());
		assertEquals(base.tasks().size() + 2, ops.redo(id).tasks().size());
		assertEquals(base.tasks().size(), ops.undo(id).tasks().size());
		try {
			assistant.session(r.session());
			fail("session gone");
		} catch (EngineException.NotFound expected) {
		}
	}

	@Test
	public void refusesToApplyWhenThePlanChangedAndDiscardLeavesNothing() {
		String id = engine.open(SAMPLE).id();
		int tasks = ops.snapshot(id).tasks().size();
		script.add(calls(call("add_task", "{\"name\":\"Nueva\",\"duration\":\"1d\"}")));
		script.add(text("Listo."));
		Dto.AssistantReply r = chat.start(id, "Añade una tarea");
		ops.addTask(id, "Hecha a mano", null, null);
		try {
			assistant.accept(r.session());
			fail("the plan changed since the proposal");
		} catch (EngineException e) {
			assertTrue(e.getMessage(), e.getMessage().contains("El plan cambió"));
		}
		Dto.Snapshot after = assistant.discard(r.session());
		assertEquals(tasks + 1, after.tasks().size());
		assertEquals(1, engine.list().size());

		// a failed first exchange leaves no proposal behind
		script.add("500{\"error\":{\"message\":\"model overloaded\"}}");
		try {
			chat.start(id, "Otra cosa");
			fail("500 expected");
		} catch (EngineException e) {
			assertTrue(e.getMessage(), e.getMessage().contains("500") && e.getMessage().contains("model overloaded"));
			assertFalse(e.getMessage().contains(TOKEN));
		}
		assertEquals(1, engine.list().size());
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow(() -> new AssertionError("no task " + name));
	}

	private static String text(String content) {
		ObjectNode root = JSON.createObjectNode();
		root.putArray("choices").addObject().putObject("message").put("role", "assistant").put("content", content);
		return root.toString();
	}

	private static ObjectNode call(String name, String arguments) {
		ObjectNode c = JSON.createObjectNode().put("id", "call_" + name + "_" + System.nanoTime()).put("type", "function");
		c.putObject("function").put("name", name).put("arguments", arguments);
		return c;
	}

	private static String calls(ObjectNode... calls) {
		ObjectNode root = JSON.createObjectNode();
		ObjectNode m = root.putArray("choices").addObject().putObject("message").put("role", "assistant");
		m.putNull("content");
		ArrayNode list = m.putArray("tool_calls");
		for (ObjectNode c : calls) list.add(c);
		return root.toString();
	}

	/** GitHub addresses that cannot answer get a clear reason instead of an HTTP error. */
	@Test
	public void explainsWhyGitHubAddressesCannotWork() {
		org.junit.Assert.assertTrue(AiClient.retired("https://models.github.ai/inference").contains("30 de julio de 2026"));
		org.junit.Assert.assertNull("Copilot's own API works", AiClient.retired("https://api.githubcopilot.com"));
		org.junit.Assert.assertNull(AiClient.retired("https://empresa.openai.azure.com/openai/v1"));
		org.junit.Assert.assertNull(AiClient.retired("http://localhost:11434/v1"));
	}

	/** GitHub Copilot's API: same chat completions, plus the integration id header it requires. */
	@Test
	public void talksToCopilotWithItsIntegrationHeader() throws IOException {
		List<String> seen = Collections.synchronizedList(new ArrayList<>());
		HttpServer copilot = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		copilot.createContext("/", ex -> {
			String integration = ex.getRequestHeaders().getFirst("Copilot-Integration-Id");
			seen.add(ex.getRequestMethod() + " " + ex.getRequestURI().getPath() + " " + integration);
			int status = 200;
			String out;
			if (!("Bearer " + TOKEN).equals(ex.getRequestHeaders().getFirst("Authorization"))) {
				status = 401;
				out = "{\"message\":\"Bad credentials\"}";
			} else if (integration == null) {
				status = 400;
				out = "{\"error\":{\"message\":\"missing Copilot-Integration-Id\"}}";
			} else if (ex.getRequestURI().getPath().equals("/models")) {
				out = "{\"data\":[{\"id\":\"gpt-5\",\"name\":\"GPT-5\",\"capabilities\":{\"type\":\"chat\",\"supports\":{\"tool_calls\":true}},\"policy\":{\"state\":\"enabled\"}},"
						+ "{\"id\":\"claude-sonnet\",\"name\":\"Claude Sonnet\",\"capabilities\":{\"type\":\"chat\",\"supports\":{\"tool_calls\":true}},\"policy\":{\"state\":\"disabled\"}},"
						+ "{\"id\":\"text-embedding-3-small\",\"capabilities\":{\"type\":\"embeddings\"}}]}";
			} else if (ex.getRequestURI().getPath().equals("/chat/completions")) {
				out = "{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"ok\"}}]}";
			} else {
				status = 404;
				out = "{}";
			}
			byte[] bytes = out.getBytes(StandardCharsets.UTF_8);
			ex.getResponseHeaders().add("Content-Type", "application/json");
			ex.sendResponseHeaders(status, bytes.length);
			try (OutputStream o = ex.getResponseBody()) {
				o.write(bytes);
			}
		});
		copilot.start();
		try {
			String base = "http://127.0.0.1:" + copilot.getAddress().getPort();
			settings.setAi(base, TOKEN, "", Settings.Ai.COPILOT, null);
			List<java.util.Map<String, Object>> models = new AiClient(settings).models();
			assertEquals("chat models the policy allows", 1, models.size());
			assertEquals("gpt-5", models.get(0).get("id"));
			assertEquals(Boolean.TRUE, models.get(0).get("tools"));

			settings.setAi(base, null, "gpt-5", Settings.Ai.COPILOT, null);
			assertTrue(new AiClient(settings).test().contains("«ok»"));
			assertTrue(seen.toString(), seen.contains("POST /chat/completions " + AiClient.COPILOT_INTEGRATION_ID));
			assertEquals("copilot", settings.publicView().get("ai") instanceof java.util.Map<?, ?> m ? m.get("provider") : null);
			assertFalse("the token never reaches the browser", settings.publicView().toString().contains(TOKEN));

			// an integration id of the user's choice is sent instead; a wrong token gets a hint
			settings.setAi(base, null, "gpt-5", Settings.Ai.COPILOT, "agentic-workflows");
			new AiClient(settings).test();
			assertTrue(seen.contains("POST /chat/completions agentic-workflows"));
			settings.setAi(base, "wrong", "gpt-5", Settings.Ai.COPILOT, null);
			try {
				new AiClient(settings).test();
				fail("401 expected");
			} catch (EngineException e) {
				assertTrue(e.getMessage(), e.getMessage().contains("licencia de Copilot"));
				assertFalse(e.getMessage().contains("wrong"));
			}
			// the OpenAI-compatible provider sends no Copilot header
			settings.setAi(base, TOKEN, "gpt-5");
			try {
				new AiClient(settings).test();
				fail("400 expected without the header");
			} catch (EngineException e) {
				assertFalse("no Copilot hint for other providers", e.getMessage().contains("licencia de Copilot"));
			}
		} finally {
			copilot.stop(0);
		}
	}
}
