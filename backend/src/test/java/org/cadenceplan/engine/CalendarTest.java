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
import com.projity.pm.calendar.WorkDay;
import com.projity.pm.calendar.WorkingCalendar;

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
		assertEquals("Edit working week", s.project().undoLabel());
		assertFalse(byKey(calendars.list(id), key).week().get(5).working());

		ops.undo(id);
		assertEquals(finish, ops.snapshot(id).project().finish());
		assertEquals(before, keyOf(calendars.list(id), key));
		calendars.setWeekDays(id, key, List.of(6), "default", null);
	}

	/** D-52: holidays from an .ics file become non-working days of the calendar, in one undo step */
	@Test
	public void importedHolidaysMoveTheScheduleInOneUndoStep() {
		String id = engine.create("Feriados " + System.nanoTime()).id();
		long uid = ops.addTask(id, "A", null, null).tasks().get(0).uid();
		ops.updateTask(id, uid, java.util.Map.of("duration", "10d"));
		String key = calendars.list(id).projectCalendarKey();
		String before = keyOf(calendars.list(id), key);
		Dto.Snapshot s0 = ops.snapshot(id);
		long finish = s0.project().finish();
		long day = 24L * 3_600_000;
		long monday = Math.floorDiv(s0.project().start(), day) * day + day;
		while (java.time.Instant.ofEpochMilli(monday).atZone(java.time.ZoneOffset.UTC).getDayOfWeek() != java.time.DayOfWeek.MONDAY) monday += day;
		long wednesday = monday + 2 * day;

		Dto.Snapshot s = calendars.addHolidays(id, key, List.of(monday + 9 * 3_600_000L, wednesday)); // any hour of the day
		assertEquals("Import 2 holidays", s.project().undoLabel());
		Dto.Calendar cal = byKey(calendars.list(id), key);
		for (long d : new long[] { monday, wednesday })
			assertTrue("non-working " + d + " in " + cal.exceptions(), cal.exceptions().stream().anyMatch(x -> !x.working() && x.start() <= d && x.end() >= d));
		assertTrue("finish moves later", s.project().finish() > finish);

		ops.undo(id);
		assertEquals(finish, ops.snapshot(id).project().finish());
		assertEquals(before, keyOf(calendars.list(id), key));
		try {
			calendars.addHolidays(id, key, List.of());
			fail("nothing to add");
		} catch (EngineException expected) {
		}
	}

	/** Holidays added to the project calendar reach the people based on it, not only tasks without people. */
	@Test
	public void holidaysReachPeopleBasedOnTheCalendar() {
		String id = engine.create("Feriados personas " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		long uid = ops.addTask(id, "A", null, null).tasks().get(0).uid();
		ops.updateTask(id, uid, java.util.Map.of("duration", "10d", "resourceNames", "Ana"));
		String key = calendars.list(id).projectCalendarKey();
		Dto.CalendarList l = calendars.list(id);
		Dto.Calendar ana = l.calendars().stream().filter(c -> "resource".equals(c.kind())).findFirst().orElseThrow();
		assertEquals("Ana follows the project calendar", byKey(l, key).name(), ana.baseName());
		Dto.Snapshot s0 = ops.snapshot(id);
		long finish = s0.tasks().get(0).finish();
		long day = 24L * 3_600_000;
		long d = Math.floorDiv(s0.tasks().get(0).start(), day) * day + day;
		while (java.time.Instant.ofEpochMilli(d).atZone(java.time.ZoneOffset.UTC).getDayOfWeek().getValue() > 5) d += day;

		Dto.Snapshot s = calendars.addHolidays(id, key, List.of(d));
		assertTrue("a holiday inside the task moves its finish", s.tasks().get(0).finish() > finish);
		assertTrue("Ana's calendar sees it", calendars.days(id, ana.key(), d, d).stream().noneMatch(Dto.CalendarDay::working));
		ops.undo(id);
		assertEquals(finish, ops.snapshot(id).tasks().get(0).finish());
		s = calendars.setDays(id, key, d, d, "nonworking", null);
		assertTrue("also when the day is set by hand", s.tasks().get(0).finish() > finish);
		ops.undo(id);
	}

	/** The same once the plan is saved and opened again: people must follow the listed calendar, not a copy of it. */
	@Test
	public void holidaysReachPeopleAfterSaveAndReopen() throws Exception {
		String id = engine.create("Feriados reabierto " + System.nanoTime()).id();
		ops.addResource(id, "Ana");
		long uid = ops.addTask(id, "A", null, null).tasks().get(0).uid();
		ops.updateTask(id, uid, java.util.Map.of("duration", "10d", "resourceNames", "Ana"));
		Path file = Files.createTempDirectory("cadence-cal").resolve("reabierto.pod");
		engine.save(engine.find(id), file);
		engine.close(engine.find(id));
		id = engine.open(file).id();

		Dto.CalendarList l = calendars.list(id);
		String key = l.projectCalendarKey();
		assertEquals("the project and Ana use the project calendar", 2, byKey(l, key).usedBy());
		Dto.Snapshot s0 = ops.snapshot(id);
		long finish = s0.tasks().get(0).finish();
		long d = Math.floorDiv(s0.tasks().get(0).start(), DAY) * DAY + DAY;
		while (java.time.Instant.ofEpochMilli(d).atZone(java.time.ZoneOffset.UTC).getDayOfWeek().getValue() > 5) d += DAY;
		Dto.Snapshot s = calendars.addHolidays(id, key, List.of(d));
		assertTrue("a holiday inside the task moves its finish", s.tasks().get(0).finish() > finish);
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
	public void holidaysStoredAtAnotherHourCountOnceTheFileIsOpened() throws Exception {
		long friday = java.time.Instant.parse("2027-11-19T00:00:00Z").toEpochMilli();
		long monday = friday + 3 * DAY;
		Path file = Files.createTempFile("cadence-stray-holiday", ".pod");
		OpenProject p = engine.open(SAMPLE);
		// the holiday as some files carry it: at 06:00 UTC instead of midnight
		WorkDay stray = new WorkDay(monday + 6 * 3_600_000L, monday + 6 * 3_600_000L);
		WorkingCalendar cal = (WorkingCalendar) p.project().getWorkCalendar();
		try {
			long uid = task(ops.addTask(p.id(), "Sobre el feriado", null, null), "Sobre el feriado").uid();
			ops.updateTask(p.id(), uid, java.util.Map.of("start", friday + 8 * 3_600_000L, "duration", "3d"));
			cal.addOrReplaceException(stray);
			Calendars.refresh(p);
			Dto.Snapshot before = ops.snapshot(p.id());
			assertEquals("the engine does not see it: Friday, Monday, Tuesday", monday + DAY,
					Math.floorDiv(task(before, "Sobre el feriado").finish(), DAY) * DAY);
			engine.save(p, file);
			engine.close(p);

			p = engine.open(file);
			Dto.Snapshot after = ops.snapshot(p.id());
			assertEquals("Monday is a holiday now: Friday, Tuesday, Wednesday", monday + 2 * DAY,
					Math.floorDiv(task(after, "Sobre el feriado").finish(), DAY) * DAY);
			assertTrue("the user is told which day now counts",
					after.messages().stream().anyMatch(m -> m.level().equals("warning") && m.text().contains("22/11/2027")));
			assertTrue("the repair is an unsaved change", after.project().dirty());
			List<Dto.CalendarDay> days = calendars.days(p.id(), calendars.list(p.id()).projectCalendarKey(), monday, monday);
			assertTrue(days.get(0).exception());
			assertFalse(days.get(0).working());
			assertTrue("told once", ops.snapshot(p.id()).messages().isEmpty());
		} finally {
			cal.removeException(stray); // base calendars are process-wide: leave the sample's as it was
			cal.notifyChanged();
			for (OpenProject o : engine.list()) calendars.setDays(o.id(), calendars.list(o.id()).projectCalendarKey(), monday, monday, "default", null);
			Files.deleteIfExists(file);
		}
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

	/**
	 * The report: after importing a .pod, editing its calendar changed nothing. Its resources
	 * follow the engine's hidden "default base" week; once based on the project calendar, an edit
	 * to it must reach their tasks (a derived calendar used to keep its base's old week cached).
	 */
	@Test
	public void projectCalendarEditsReachResourcesBasedOnIt() {
		String id = engine.open(SAMPLE).id();
		Dto.CalendarList l = calendars.list(id);
		String projectKey = l.projectCalendarKey();
		List<Dto.Calendar> res = l.calendars().stream().filter(c -> c.kind().equals("resource")).toList();
		assertTrue(res.size() > 1);
		assertTrue(res.stream().allMatch(c -> "default base".equals(c.baseName())));
		assertEquals("only the project uses it", 1, byKey(l, projectKey).usedBy());
		Dto.Task plan = task(ops.snapshot(id), "Create business plan"); // John Melville, 15 days

		Dto.Snapshot rebased = calendars.setResourcesBase(id, res.stream().map(Dto.Calendar::resourceUid).toList(), projectKey);
		assertEquals("Base " + res.size() + " people on another calendar", rebased.project().undoLabel());
		assertEquals("nothing moves while the weeks are the same", plan.finish(), task(rebased, "Create business plan").finish());
		l = calendars.list(id);
		assertEquals(1 + res.size(), byKey(l, projectKey).usedBy());
		assertTrue(l.calendars().stream().filter(c -> c.kind().equals("resource")).allMatch(c -> byKey(calendars.list(id), projectKey).name().equals(c.baseName())));

		Dto.Snapshot edited = calendars.setWeekDays(id, projectKey, List.of(2, 3), "nonworking", List.of());
		Dto.Task moved = task(edited, "Create business plan");
		assertEquals("15 days at 3 a week end two weeks later", plan.finish() + 14 * DAY, moved.finish());
		for (Dto.CalendarDay d : calendars.days(id, res.get(0).key(), plan.start(), plan.start() + 6 * DAY))
			assertEquals(java.time.Instant.ofEpochMilli(d.date()).toString(), !isMonOrTue(d.date()) && !isWeekend(d.date()), d.working());

		// undo restores the week and the resources' base
		Dto.Snapshot u1 = ops.undo(id);
		assertEquals("undo the week: " + u1.project().undoLabel(), plan.finish(), task(u1, "Create business plan").finish());
		Dto.Snapshot u2 = ops.undo(id);
		assertEquals("undo the rebase: " + u2.project().undoLabel(), plan.finish(), task(u2, "Create business plan").finish());
		List<String> after = calendars.list(id).calendars().stream().filter(c -> c.kind().equals("resource")).map(Dto.Calendar::baseName).toList();
		assertTrue(after.toString(), after.stream().allMatch("default base"::equals));
	}

	@Test
	public void resourceCalendarsOfOtherProjectsAreNotBaseCalendars() {
		OpenProject first = engine.open(SAMPLE);
		engine.close(first);
		String id = engine.open(SAMPLE).id();
		String second = engine.open(SAMPLE).id();
		for (String p : List.of(id, second)) {
			Dto.CalendarList l = calendars.list(p);
			List<String> resourceNames = l.calendars().stream().filter(c -> c.kind().equals("resource")).map(Dto.Calendar::resourceName).toList();
			List<String> bases = l.calendars().stream().filter(c -> c.kind().equals("base")).map(Dto.Calendar::name).toList();
			assertFalse(bases.toString(), bases.stream().anyMatch(resourceNames::contains));
		}
		try {
			calendars.setResourcesBase(id, List.of(calendars.list(id).calendars().stream().filter(c -> c.kind().equals("resource")).findFirst().get().resourceUid()), "r1");
			fail("a resource calendar is not a base");
		} catch (EngineException expected) {
		}
	}

	private static boolean isMonOrTue(long day) {
		java.time.DayOfWeek d = java.time.Instant.ofEpochMilli(day).atZone(java.time.ZoneOffset.UTC).getDayOfWeek();
		return d == java.time.DayOfWeek.MONDAY || d == java.time.DayOfWeek.TUESDAY;
	}

	private static boolean isWeekend(long day) {
		java.time.DayOfWeek d = java.time.Instant.ofEpochMilli(day).atZone(java.time.ZoneOffset.UTC).getDayOfWeek();
		return d == java.time.DayOfWeek.SATURDAY || d == java.time.DayOfWeek.SUNDAY;
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow(() -> new AssertionError("no task " + name));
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

	/** The table's Calendar column: a task takes a base calendar by name, and "" goes back to none. */
	@Test
	public void taskCalendarIsSetByNameAndCleared() {
		String id = engine.create("Calendario de tarea " + System.nanoTime()).id();
		Dto.Snapshot s = ops.addTask(id, "A", null, null);
		long uid = s.tasks().get(s.tasks().size() - 1).uid();
		Dto.CalendarList list = new Calendars(engine, ops).list(id);
		Dto.Calendar other = list.calendars().stream().filter(c -> "base".equals(c.kind()) && !c.projectCalendar()).findFirst().orElseThrow();
		Dto.Task t = ops.updateTask(id, uid, java.util.Map.of("calendar", other.name())).tasks().stream().filter(x -> x.uid() == uid).findFirst().orElseThrow();
		assertEquals(other.name(), t.calendarName());
		t = ops.updateTask(id, uid, java.util.Map.of("calendar", "")).tasks().stream().filter(x -> x.uid() == uid).findFirst().orElseThrow();
		assertEquals("back to the project's calendar", null, t.calendarName());
	}
}
