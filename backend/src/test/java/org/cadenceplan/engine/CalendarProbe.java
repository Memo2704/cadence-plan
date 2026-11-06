package org.cadenceplan.engine;

import java.nio.file.Paths;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Opens a .pod in a fresh JVM and prints its calendars and tasks as JSON. Base calendars live
 * in a process-wide CalendarService, so only a new process proves they were written to the file.
 */
public final class CalendarProbe {
	public static void main(String[] args) throws Exception {
		Engine engine = Engine.get();
		OpenProject p = engine.open(Paths.get(args[0]));
		Ops ops = new Ops(engine);
		Calendars calendars = new Calendars(engine, ops);
		Object out = java.util.Map.of("calendars", calendars.list(p.id()), "snapshot", ops.snapshot(p.id()));
		ObjectMapper json = new ObjectMapper();
		json.getFactory().configure(com.fasterxml.jackson.core.json.JsonWriteFeature.ESCAPE_NON_ASCII.mappedFeature(), true);
		System.out.println("PROBE-JSON " + json.writeValueAsString(out)); // ASCII: immune to the console encoding
		System.exit(0);
	}
}
