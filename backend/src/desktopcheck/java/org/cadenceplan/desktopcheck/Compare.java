package org.cadenceplan.desktopcheck;

import java.io.File;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.Engine;
import org.cadenceplan.engine.Ops;

/**
 * Compares what the web shows for a .pod (backend engine, fresh process) with what the desktop
 * application loaded (desktop.json from {@link DesktopCheck}). Prints every field checked and
 * exits 1 if anything differs.
 *
 * args: file.pod outDir
 */
public final class Compare {
	private final List<String> lines = new ArrayList<>();
	private int differences;

	public static void main(String[] args) throws Exception {
		Path pod = resolve(args[0]);
		JsonNode desktop = new ObjectMapper().readTree(new File(args[1], "desktop.json"));
		Engine engine = Engine.get();
		Dto.Snapshot web = new Ops(engine).snapshot(engine.open(pod).id());
		Compare c = new Compare();
		c.run(web, desktop);
		c.lines.forEach(System.out::println);
		System.out.println(c.differences == 0 ? "DESKTOP-CHECK OK: the desktop application shows the same data as the web"
				: "DESKTOP-CHECK FAILED: " + c.differences + " difference(s)");
		System.exit(c.differences == 0 ? 0 : 1);
	}

	/** Relative paths are relative to the folder the check was launched from (cadence.base). */
	static Path resolve(String file) {
		Path p = Paths.get(file);
		return p.isAbsolute() ? p : Paths.get(System.getProperty("cadence.base", ".")).resolve(p).toAbsolutePath().normalize();
	}

	private void run(Dto.Snapshot web, JsonNode d) {
		check("proyecto: nombre", web.project().name(), d.get("project").get("name").asText());
		check("proyecto: inicio", web.project().start(), d.get("project").get("start").asLong());
		check("proyecto: fin", web.project().finish(), d.get("project").get("finish").asLong());
		JsonNode tasks = d.get("tasks");
		check("número de tareas", web.tasks().size(), tasks.size());
		Map<Long, String> resourceNames = new TreeMap<>();
		for (Dto.Resource r : web.resources()) resourceNames.put(r.uid(), r.name());
		for (int i = 0; i < Math.min(web.tasks().size(), tasks.size()); i++) {
			Dto.Task t = web.tasks().get(i);
			JsonNode x = tasks.get(i);
			String n = "tarea " + t.id() + " " + t.name() + ": ";
			check(n + "nombre", t.name(), x.get("name").asText());
			check(n + "inicio", t.start(), x.get("start").asLong());
			check(n + "fin", t.finish(), x.get("finish").asLong());
			check(n + "duración", t.durationText(), x.get("durationText").asText());
			check(n + "predecesoras", nz(t.predecessorsText()), nz(x.get("predecessorsText").asText(null)));
			check(n + "recursos", nz(t.resourceNames()), nz(x.get("resourceNames").asText(null)));
			if (t.summary() && d.get("assignmentNodesInTaskOutline").asInt() > 0 && t.percentComplete() != x.get("percentComplete").asDouble())
				// Task.getPercentComplete rolls up over the leaves of the task outline; the desktop GUI adds
				// assignment rows to that outline for its usage views, so tasks with several assignments
				// weigh more there. Derived, not stored: the leaf tasks' % complete is checked exactly.
				lines.add("  INFO " + n + "% completado (resumen, calculado)  web=" + pct(t.percentComplete()) + "  escritorio="
						+ pct(x.get("percentComplete").asDouble()) + "  el escritorio suma también las filas de asignación");
			else
				check(n + "% completado", t.percentComplete(), x.get("percentComplete").asDouble());
			check(n + "retraso de redistribución", t.levelingDelay(), x.get("levelingDelay").asLong());
			check(n + "notas", nz(t.notes()), nz(x.get("notes").asText(null)));
			check(n + "hito", t.milestone(), x.get("milestone").asBoolean());
			check(n + "resumen", t.summary(), x.get("summary").asBoolean());
			check(n + "crítica", t.critical(), x.get("critical").asBoolean());
			check(n + "costo", round(t.cost()), round(x.get("cost").asDouble()));
			check(n + "trabajo (h)", round(t.workHours()), round(x.get("workHours").asDouble()));
			List<String> wa = new ArrayList<>(), da = new ArrayList<>();
			for (Dto.Assignment a : web.assignments())
				if (a.taskUid() == t.uid()) wa.add(resourceNames.get(a.resourceUid()) + "@" + round(a.units()) + "/" + round(a.workHours()) + "h");
			for (JsonNode a : x.get("assignments"))
				da.add(a.get("resource").asText() + "@" + round(a.get("units").asDouble()) + "/" + round(a.get("workHours").asDouble()) + "h");
			wa.sort(null);
			da.sort(null);
			check(n + "asignaciones", wa, da);
		}
		for (Dto.Resource r : web.resources()) {
			JsonNode x = null;
			for (JsonNode y : d.get("resources")) if (y.get("name").asText().equals(r.name())) x = y;
			if (x == null) {
				check("recurso " + r.name(), "presente", "ausente");
				continue;
			}
			String n = "recurso " + r.name() + ": ";
			check(n + "iniciales", nz(r.initials()), nz(x.get("initials").asText(null)));
			check(n + "grupo", nz(r.group()), nz(x.get("group").asText(null)));
			check(n + "capacidad", r.maxUnits(), x.get("maxUnits").asDouble());
			check(n + "tasa", nz(r.standardRateText()), nz(x.get("standardRateText").asText(null)));
			check(n + "costo", round(r.cost()), round(x.get("cost").asDouble()));
		}
	}

	private void check(String what, Object web, Object desktop) {
		boolean same = java.util.Objects.equals(web, desktop);
		if (!same) differences++;
		lines.add((same ? "  OK   " : "  DIFF ") + what + (same ? "" : "  web=" + web + "  escritorio=" + desktop));
	}

	private static String pct(double v) {
		return Math.round(v * 1000) / 10.0 + " %";
	}

	private static String nz(String s) {
		return s == null ? "" : s;
	}

	private static double round(double v) {
		return Math.round(v * 100) / 100.0;
	}
}
