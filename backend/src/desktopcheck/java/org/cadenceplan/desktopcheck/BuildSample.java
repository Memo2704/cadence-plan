package org.cadenceplan.desktopcheck;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

import org.cadenceplan.engine.Calendars;
import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.Engine;
import org.cadenceplan.engine.OpenProject;
import org.cadenceplan.engine.Ops;

/**
 * Builds a project with the same operations the web UI calls (summaries, links with lags,
 * milestones, effort-driven assignments, rates, % complete, notes, a leveling delay, a new
 * project calendar and a resource vacation) and saves it as a .pod for {@link DesktopCheck}.
 *
 * args: file.pod
 */
public final class BuildSample {
	private static final long DAY = 86_400_000L;

	public static void main(String[] args) throws Exception {
		Path file = Paths.get(args[0]).toAbsolutePath();
		Engine engine = Engine.get();
		Ops ops = new Ops(engine);
		Calendars calendars = new Calendars(engine, ops);
		OpenProject p = engine.create("Verificación escritorio");
		String id = p.id();

		ops.addResource(id, "Ana Pérez");
		Dto.Snapshot s = ops.addResource(id, "Luis Gómez");
		long ana = resource(s, "Ana Pérez"), luis = resource(s, "Luis Gómez");
		ops.updateResource(id, ana, Map.of("standardRate", "30", "initials", "AP", "group", "Diseño"));
		ops.updateResource(id, luis, Map.of("standardRate", "25", "maxUnits", "50%", "initials", "LG", "group", "Obra"));

		s = ops.addTask(id, "Fase 1 - Diseño", null, null);
		long prev = task(s, "Fase 1 - Diseño").uid();
		List<String> rest = List.of("Requisitos", "Diseño técnico", "Revisión de diseño", "Fase 2 - Construcción", "Desarrollo", "Pruebas", "Entrega");
		for (String n : rest) {
			s = ops.addTask(id, n, null, prev);
			prev = task(s, n).uid();
		}
		for (String n : List.of("Requisitos", "Diseño técnico", "Revisión de diseño", "Desarrollo", "Pruebas", "Entrega"))
			s = ops.indentTasks(id, List.of(task(s, n).uid()), 1);
		ops.updateTask(id, task(s, "Requisitos").uid(), Map.of("duration", "5d", "resourceNames", "Ana Pérez", "percentComplete", 0.4));
		ops.updateTask(id, task(s, "Diseño técnico").uid(),
				Map.of("duration", "8d", "resourceNames", "Ana Pérez[50%];Luis Gómez", "predecessors", "" + task(s, "Requisitos").id()));
		ops.updateTask(id, task(s, "Revisión de diseño").uid(), Map.of("duration", "0d", "predecessors", "" + task(s, "Diseño técnico").id()));
		ops.updateTask(id, task(s, "Desarrollo").uid(), Map.of("duration", "15d", "resourceNames", "Luis Gómez",
				"predecessors", task(s, "Revisión de diseño").id() + "FS+2d", "notes", "Nota escrita desde la web"));
		ops.updateTask(id, task(s, "Pruebas").uid(), Map.of("duration", "6d", "resourceNames", "Ana Pérez",
				"predecessors", task(s, "Desarrollo").id() + "SS+5d", "levelingDelay", "2ed"));
		ops.updateTask(id, task(s, "Entrega").uid(), Map.of("duration", "0d", "predecessors", "" + task(s, "Pruebas").id()));

		String name = "Jornada web";
		if (calendars.list(id).calendars().stream().noneMatch(c -> c.name().equals(name)))
			calendars.create(id, name, calendars.list(id).projectCalendarKey());
		String key = calendars.list(id).calendars().stream().filter(c -> c.name().equals(name)).findFirst().orElseThrow().key();
		calendars.setWeekDays(id, key, List.of(6), "hours", List.of(new Dto.TimeRange("08:00", "14:00")));
		calendars.setProjectCalendar(id, key);
		long vacation = Math.floorDiv(task(ops.snapshot(id), "Desarrollo").start(), DAY) * DAY + 7 * DAY;
		calendars.setDays(id, "r" + luis, vacation, vacation + 2 * DAY, "nonworking", null);

		engine.save(p, file);
		System.out.println("SAMPLE-OK " + file);
		System.exit(0);
	}

	private static long resource(Dto.Snapshot s, String name) {
		return s.resources().stream().filter(r -> r.name().equals(name)).findFirst().orElseThrow().uid();
	}

	private static Dto.Task task(Dto.Snapshot s, String name) {
		return s.tasks().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
	}
}
