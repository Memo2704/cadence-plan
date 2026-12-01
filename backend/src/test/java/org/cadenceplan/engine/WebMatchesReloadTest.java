package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * What the web shows must be what anyone sees after opening the saved .pod (the desktop app
 * included, which loads through the same LocalFileImporter and recalculates from scratch).
 * Builds a project the way the web does (links with lags, effort-driven assignments, rates,
 * a new project calendar, a resource vacation, a leveling delay), saves it, reopens it in a
 * new JVM and compares every date and cost. Regression for two bugs found against the desktop:
 * stale lags after a calendar change, and rates typed as a bare number losing their time unit.
 */
public class WebMatchesReloadTest {
	private static final long DAY = 86_400_000L;
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Calendars calendars = new Calendars(engine, ops);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void liveScheduleEqualsTheReopenedFile() throws Exception {
		OpenProject p = engine.create("Ida y vuelta web " + System.nanoTime());
		String id = p.id();
		ops.addResource(id, "Ana");
		Dto.Snapshot s = ops.addResource(id, "Luis");
		long ana = uidOf(s, "Ana"), luis = uidOf(s, "Luis");
		ops.updateResource(id, ana, Map.of("standardRate", "30"));
		ops.updateResource(id, luis, Map.of("standardRate", "25", "maxUnits", "50%"));

		s = ops.addTask(id, "Fase", null, null);
		long prev = task(s, "Fase").uid();
		for (String n : List.of("A", "B", "Hito", "C", "D")) {
			s = ops.addTask(id, n, null, prev);
			prev = task(s, n).uid();
		}
		for (String n : List.of("A", "B", "Hito", "C", "D")) s = ops.indentTasks(id, List.of(task(s, n).uid()), 1);
		ops.updateTask(id, task(s, "A").uid(), Map.of("duration", "5d", "resourceNames", "Ana", "percentComplete", 0.4));
		ops.updateTask(id, task(s, "B").uid(), Map.of("duration", "8d", "resourceNames", "Ana[50%];Luis", "predecessors", "" + task(s, "A").id()));
		ops.updateTask(id, task(s, "Hito").uid(), Map.of("duration", "0d", "predecessors", "" + task(s, "B").id()));
		ops.updateTask(id, task(s, "C").uid(), Map.of("duration", "15d", "resourceNames", "Luis", "predecessors", task(s, "Hito").id() + "FS+2d"));
		s = ops.updateTask(id, task(s, "D").uid(),
				Map.of("duration", "6d", "resourceNames", "Ana", "predecessors", task(s, "C").id() + "SS+5d", "levelingDelay", "2ed"));

		// calendar changes after the links exist: the lags must follow the new calendar
		String name = "Jornada " + System.nanoTime();
		calendars.create(id, name, calendars.list(id).projectCalendarKey());
		String key = calendars.list(id).calendars().stream().filter(c -> c.name().equals(name)).findFirst().orElseThrow().key();
		calendars.setWeekDays(id, key, List.of(6), "hours", List.of(new Dto.TimeRange("08:00", "14:00")));
		calendars.setProjectCalendar(id, key);
		long vacation = Math.floorDiv(task(ops.snapshot(id), "C").start(), DAY) * DAY + 7 * DAY;
		Dto.Snapshot live = calendars.setDays(id, "r" + luis, vacation, vacation + 2 * DAY, "nonworking", null);

		assertTrue("a bare rate gets the hour unit", live.resources().stream().allMatch(r -> r.standardRateText().contains("/")));
		assertTrue("sane costs", live.resources().stream().allMatch(r -> r.cost() < 100_000));

		Path file = Files.createTempFile("web-reload-", ".pod");
		try {
			engine.save(p, file);
			JsonNode reopened = reopenInNewJvm(file).get("snapshot");
			assertEquals(live.project().finish(), reopened.get("project").get("finish").asLong());
			JsonNode tasks = reopened.get("tasks");
			assertEquals(live.tasks().size(), tasks.size());
			for (int i = 0; i < tasks.size(); i++) {
				Dto.Task t = live.tasks().get(i);
				JsonNode r = tasks.get(i);
				assertEquals(t.name(), r.get("name").asText());
				assertEquals(t.name() + " start", t.start(), r.get("start").asLong());
				assertEquals(t.name() + " finish", t.finish(), r.get("finish").asLong());
				assertEquals(t.name() + " duration", t.duration(), r.get("duration").asLong());
				assertEquals(t.name() + " cost", t.cost(), r.get("cost").asDouble(), 0.005);
				assertEquals(t.name() + " work", t.workHours(), r.get("workHours").asDouble(), 0.005);
			}
			for (Dto.Resource res : live.resources()) {
				JsonNode r = null;
				for (JsonNode x : reopened.get("resources")) if (x.get("name").asText().equals(res.name())) r = x;
				assertNotNull(r);
				assertEquals(res.name() + " cost", res.cost(), r.get("cost").asDouble(), 0.005);
				assertEquals(res.standardRateText(), r.get("standardRateText").asText());
			}
		} finally {
			Files.deleteIfExists(file);
		}
	}

	static JsonNode reopenInNewJvm(Path file) throws Exception {
		String java = Paths.get(System.getProperty("java.home"), "bin", "java").toString();
		Process proc = new ProcessBuilder(java, "-Djava.awt.headless=true", "-cp", System.getProperty("java.class.path"),
				CalendarProbe.class.getName(), file.toString()).redirectErrorStream(true).start();
		String json = null;
		StringBuilder log = new StringBuilder();
		try (BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
			for (String line; (line = r.readLine()) != null;) {
				if (line.startsWith("PROBE-JSON ")) json = line.substring(11);
				else log.append(line).append('\n');
			}
		}
		proc.waitFor();
		assertNotNull("probe output:\n" + log, json);
		return new ObjectMapper().readTree(json);
	}

	private static long uidOf(Dto.Snapshot s, String resource) {
		return s.resources().stream().filter(r -> r.name().equals(resource)).findFirst().orElseThrow().uid();
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}
}
