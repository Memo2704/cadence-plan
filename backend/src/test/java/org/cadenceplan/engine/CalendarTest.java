package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;

import org.junit.After;
import org.junit.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/** Calendar editing through CalendarService: rescheduling, undo and .pod persistence. */
public class CalendarTest {
	private static final long DAY = 86_400_000L;
	private static final Path SAMPLE = Paths.get(System.getProperty("cadence.root", ".."))
			.resolve("openproj_build/resources/samples/New Product.pod").toAbsolutePath();
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Calendars calendars = new Calendars(engine, ops);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void listsBaseAndResourceCalendars() {
		String id = engine.open(SAMPLE).id();
		Dto.CalendarList list = calendars.list(id);
		assertNotNull("project calendar", list.projectCalendarKey());
		assertTrue(list.calendars().stream().anyMatch(c -> c.key().equals(list.projectCalendarKey()) && c.projectCalendar()));
		long resources = ops.snapshot(id).resources().stream().filter(r -> r.type().equals("work")).count();
		assertTrue("one calendar per work resource", list.calendars().stream().filter(c -> c.kind().equals("resource")).count() >= resources);
		Dto.Calendar project = byKey(list, list.projectCalendarKey());
		assertEquals(7, project.week().size());
		assertTrue("weekdays work", project.week().get(1).working());
	}

	@Test
	public void nonWorkingWeekdayPushesTheScheduleAndUndoRestoresIt() {
		String id = engine.open(SAMPLE).id();
		String key = calendars.list(id).projectCalendarKey();
		String before = keyOf(calendars.list(id), key);
		long finish = ops.snapshot(id).project().finish();

		Dto.Snapshot s = calendars.setWeekDays(id, key, List.of(6), "nonworking", null); // Friday
		assertTrue("finish moves later", s.project().finish() > finish);
		assertEquals("Editar semana laboral", s.project().undoLabel());
		assertFalse(byKey(calendars.list(id), key).week().get(5).working());

		ops.undo(id);
		assertEquals(finish, ops.snapshot(id).project().finish());
		assertEquals(before, keyOf(calendars.list(id), key));
		calendars.setWeekDays(id, key, List.of(6), "default", null);
	}

	@Test
	public void resourceVacationDelaysItsWork() {
		String id = engine.open(SAMPLE).id();
		Dto.Snapshot s = ops.snapshot(id);
		Dto.Assignment a = s.assignments().stream().filter(x -> x.workHours() > 0).findFirst().orElseThrow();
		Dto.Task task = s.tasks().stream().filter(t -> t.uid() == a.taskUid()).findFirst().orElseThrow();
		long day0 = Math.floorDiv(task.start(), DAY) * DAY;

		Dto.Snapshot after = calendars.setDays(id, "r" + a.resourceUid(), day0, day0 + 13 * DAY, "nonworking", null);
		Dto.Task moved = after.tasks().stream().filter(t -> t.uid() == task.uid()).findFirst().orElseThrow();
		assertTrue("task finishes later", moved.finish() > task.finish());

		Dto.Calendar cal = byKey(calendars.list(id), "r" + a.resourceUid());
		assertEquals("consecutive days grouped", 1, cal.exceptions().stream().filter(x -> x.start() == day0).count());
		Dto.CalendarException ex = cal.exceptions().stream().filter(x -> x.start() == day0).findFirst().orElseThrow();
		assertEquals(day0 + 13 * DAY, ex.end());
		List<Dto.CalendarDay> days = calendars.days(id, "r" + a.resourceUid(), day0, day0 + 2 * DAY);
		assertTrue(days.get(0).exception());
		assertFalse(days.get(0).working());

		calendars.setDays(id, "r" + a.resourceUid(), day0, day0, "default", null); // remove the first day only
		Dto.Calendar partly = byKey(calendars.list(id), "r" + a.resourceUid());
		assertTrue("removed day no longer listed", partly.exceptions().stream().noneMatch(x -> x.start() <= day0 && x.end() >= day0));
		calendars.setDays(id, "r" + a.resourceUid(), day0, day0 + 13 * DAY, "default", null);
		assertTrue(byKey(calendars.list(id), "r" + a.resourceUid()).exceptions().stream().noneMatch(x -> x.start() >= day0 && x.start() <= day0 + 13 * DAY));
		assertEquals(task.finish(), ops.snapshot(id).tasks().stream().filter(t -> t.uid() == task.uid()).findFirst().orElseThrow().finish());
	}

	@Test
	public void invalidInputIsRejected() {
		String id = engine.open(SAMPLE).id();
		String key = calendars.list(id).projectCalendarKey();
		try {
			calendars.setWeekDays(id, key, List.of(2), "hours", List.of(new Dto.TimeRange("13:00", "09:00")));
			fail("overlapping/backwards ranges");
		} catch (EngineException expected) {
		}
		try {
			calendars.setWeekDays(id, key, List.of(1, 2, 3, 4, 5, 6, 7), "nonworking", null);
			fail("a calendar needs at least one working day");
		} catch (EngineException expected) {
		}
		assertTrue(byKey(calendars.list(id), key).week().get(1).working());
	}

	@Test
	public void calendarsSurviveSaveAndReopenInANewProcess() throws Exception {
		OpenProject p = engine.open(SAMPLE);
		String id = p.id();
		String name = "Turno prueba " + System.nanoTime();
		calendars.create(id, name, calendars.list(id).projectCalendarKey());
		String newKey = calendars.list(id).calendars().stream().filter(c -> c.name().equals(name)).findFirst().orElseThrow().key();
		calendars.setWeekDays(id, newKey, List.of(2, 3, 4, 5, 6), "hours",
				List.of(new Dto.TimeRange("07:00", "11:00"), new Dto.TimeRange("12:00", "15:00")));
		calendars.setProjectCalendar(id, newKey);
		Dto.Snapshot s = ops.snapshot(id);
		Dto.Assignment a = s.assignments().get(0);
		long day0 = Math.floorDiv(s.project().start(), DAY) * DAY + 7 * DAY;
		calendars.setDays(id, "r" + a.resourceUid(), day0, day0 + 2 * DAY, "nonworking", null);
		calendars.setDays(id, "r" + a.resourceUid(), day0 + 2 * DAY, day0 + 2 * DAY, "default", null); // removal must persist too
		Dto.Snapshot expected = ops.snapshot(id);
		String expectedResourceCal = keyOf(calendars.list(id), "r" + a.resourceUid());

		Path file = Files.createTempFile("calendars-", ".pod");
		try {
			engine.save(p, file);
			JsonNode probe = probe(file);
			JsonNode cals = probe.get("calendars");
			JsonNode projectCal = null;
			for (JsonNode c : cals.get("calendars")) if (c.get("projectCalendar").asBoolean()) projectCal = c;
			assertNotNull(projectCal);
			assertEquals(name, projectCal.get("name").asText());
			assertEquals("07:00", projectCal.get("week").get(1).get("hours").get(0).get("start").asText());
			assertEquals("15:00", projectCal.get("week").get(1).get("hours").get(1).get("end").asText());
			JsonNode resCal = null;
			String resName = s.resources().stream().filter(r -> r.uid() == a.resourceUid()).findFirst().orElseThrow().name();
			for (JsonNode c : cals.get("calendars"))
				if (c.get("kind").asText().equals("resource") && resName.equals(c.get("resourceName").asText())) resCal = c;
			assertNotNull("calendar of " + resName + " in " + cals, resCal);
			assertEquals(expectedResourceCal, normalize(resCal));
			assertEquals("schedule unchanged after reopening", expected.project().finish(), probe.get("snapshot").get("project").get("finish").asLong());
		} finally {
			Files.deleteIfExists(file);
		}
	}

	private static JsonNode probe(Path file) throws Exception {
		String java = Paths.get(System.getProperty("java.home"), "bin", "java").toString();
		Process proc = new ProcessBuilder(java, "-Djava.awt.headless=true", "-cp", System.getProperty("java.class.path"),
				CalendarProbe.class.getName(), file.toString()).redirectErrorStream(true).directory(new File(".")).start();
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

	private static Dto.Calendar byKey(Dto.CalendarList list, String key) {
		return list.calendars().stream().filter(c -> c.key().equals(key)).findFirst().orElseThrow();
	}

	private static String keyOf(Dto.CalendarList list, String key) {
		try {
			return normalize(new ObjectMapper().valueToTree(byKey(list, key)));
		} catch (Exception e) {
			throw new RuntimeException(e);
		}
	}

	/** week + exceptions only: ids and usage counts differ between processes */
	private static String normalize(JsonNode cal) {
		return cal.get("week").toString() + cal.get("exceptions").toString() + cal.get("baseName");
	}
}
