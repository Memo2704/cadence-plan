/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;

/**
 * The plan side of the planning assistant (DECISIONS D-27). The model can only use the app's
 * own actions (the tools below); it types what a user would type and the engine schedules
 * everything. Its changes are made on a scenario copy first, so the user sees the comparison
 * and the Gantt before deciding; accepting replays the same calls on the plan as one undo step.
 *
 * Tasks and resources are named by stable references: T&lt;uid&gt; / R&lt;uid&gt; for what is in the
 * plan (the plan's unique ids, which the scenario maps to its own), N1, N2… / RN1… for what the
 * assistant creates. Row numbers would shift with every insertion.
 */
public final class Assistant {
	static final int LISTED_TASKS = 400;
	private static final ObjectMapper JSON = new ObjectMapper();
	private static final Set<String> CHANGES = Set.of("add_task", "update_task", "delete_task", "add_resource", "update_resource",
			"level_resources");

	/** One conversation about one plan: a scenario with the proposal and the calls that made it. */
	public static final class Session {
		private final String id = UUID.randomUUID().toString();
		private final String baseId;
		private final String scenarioId;
		private final List<Call> calls = new ArrayList<>();
		private final List<String> changes = new ArrayList<>();
		private final List<JsonNode> conversation = new ArrayList<>();
		private final Map<String, Long> created = new HashMap<>(); // N1 / RN1 -> uid in the scenario
		private int newTasks;
		private int newResources;
		private long baseChanges;
		private long scenarioChanges;

		private Session(String baseId, String scenarioId) {
			this.baseId = baseId;
			this.scenarioId = scenarioId;
		}

		public String id() {
			return id;
		}

		public String baseId() {
			return baseId;
		}

		public String scenarioId() {
			return scenarioId;
		}

		/** what the proposal does so far, in words, oldest first */
		public synchronized List<String> changes() {
			return List.copyOf(changes);
		}

		/** the chat history, kept here between messages and owned by the chat loop */
		public List<JsonNode> conversation() {
			return conversation;
		}
	}

	private record Call(String tool, JsonNode args, String ref) {
	}

	private record Result(String text, Long taskUid) {
	}

	private final Engine engine;
	private final Ops ops;
	private final Leveling leveling;
	private final Scenarios scenarios;
	private final Map<String, Session> sessions = new ConcurrentHashMap<>();

	public Assistant(Engine engine, Ops ops, Leveling leveling, Scenarios scenarios) {
		this.engine = engine;
		this.ops = ops;
		this.leveling = leveling;
		this.scenarios = scenarios;
	}

	/** Copies the plan into a scenario for a new proposal. */
	public Session start(String baseId) {
		String name = engine.call(() -> engine.find(baseId).project().getName() + " · asistente");
		Session s = new Session(baseId, scenarios.copy(baseId, name));
		engine.call(() -> {
			s.baseChanges = engine.find(baseId).changes();
			s.scenarioChanges = engine.find(s.scenarioId).changes();
			return null;
		});
		sessions.put(s.id, s);
		return s;
	}

	public Session session(String id) {
		Session s = sessions.get(id);
		if (s == null) throw new EngineException.NotFound("La propuesta del asistente ya no existe");
		return s;
	}

	/**
	 * Runs one tool call from the model on the proposal and answers what the model reads back.
	 * A call that fails changes nothing (the action is rolled back) and the model is told why.
	 */
	public String call(Session s, String tool, String arguments) {
		JsonNode args;
		try {
			args = arguments == null || arguments.isBlank() ? JSON.createObjectNode() : JSON.readTree(arguments);
		} catch (IOException e) {
			return "Error: los argumentos no son JSON válido.";
		}
		synchronized (s) {
			try {
				if ("get_plan".equals(tool)) return describe(s, args.path("from").asInt(0));
				if (!CHANGES.contains(tool)) return "Error: no existe la herramienta " + tool + ".";
				String ref = "add_task".equals(tool) ? "N" + (s.newTasks + 1) : "add_resource".equals(tool) ? "RN" + (s.newResources + 1) : null;
				Result[] result = new Result[1];
				Dto.Snapshot after = ops.mutate(s.scenarioId, "Asistente", p -> result[0] = run(p, scenarioRefs(p, s), tool, args, ref));
				if ("add_task".equals(tool)) s.newTasks++;
				if ("add_resource".equals(tool)) s.newResources++;
				s.calls.add(new Call(tool, args, ref));
				s.changes.add(result[0].text());
				s.scenarioChanges = engine.call(() -> engine.find(s.scenarioId).changes());
				StringBuilder out = new StringBuilder("Hecho: ").append(result[0].text());
				if (ref != null) out.append(" [ref ").append(ref).append(']');
				if (result[0].taskUid() != null)
					for (Dto.Task t : after.tasks())
						if (t.uid() == result[0].taskUid())
							out.append(". Según el motor: ").append(day(t.start())).append(" → ").append(day(t.finish()));
				return out.append('.').toString();
			} catch (EngineException e) {
				return "Error: " + e.getMessage() + " (no se cambió nada).";
			}
		}
	}

	/**
	 * Applies the proposal to the plan: the same calls, in order, as one undoable step ("Asistente").
	 * Refused when the plan or the proposal were changed by hand since, because then the replay
	 * would not give what the user saw.
	 */
	public Dto.Snapshot accept(String sessionId) {
		Session s = session(sessionId);
		synchronized (s) {
			if (s.calls.isEmpty()) throw new EngineException("La propuesta no tiene cambios que aplicar");
			engine.call(() -> {
				if (engine.find(s.baseId).changes() != s.baseChanges)
					throw new EngineException("El plan cambió después de la propuesta. Descártala y vuelve a pedirla.");
				if (engine.find(s.scenarioId).changes() != s.scenarioChanges)
					throw new EngineException("La propuesta se editó a mano y esos cambios no se aplicarían. "
							+ "Usa «Adoptar como plan» o descártala.");
				return null;
			});
			Map<String, Long> created = new HashMap<>();
			Dto.Snapshot out = ops.mutate(s.baseId, "Asistente (" + s.calls.size() + " cambio" + (s.calls.size() > 1 ? "s" : "") + ")", p -> {
				Refs refs = new Refs(p, null, null, created);
				List<Long> touched = new ArrayList<>();
				for (Call c : s.calls) {
					Result r = run(p, refs, c.tool(), c.args(), c.ref());
					if (r.taskUid() != null && !touched.contains(r.taskUid())) touched.add(r.taskUid());
				}
				p.setFocus(touched);
				p.project().setGroupDirty(true);
			});
			close(s);
			return out;
		}
	}

	/** Drops the proposal; answers with the plan, unchanged. */
	public Dto.Snapshot discard(String sessionId) {
		Session s = session(sessionId);
		synchronized (s) {
			close(s);
			return ops.snapshot(s.baseId);
		}
	}

	private void close(Session s) {
		sessions.remove(s.id);
		OpenProject sc;
		try {
			sc = engine.call(() -> engine.find(s.scenarioId));
		} catch (EngineException.NotFound e) {
			return; // the user closed it already
		}
		engine.close(sc);
	}

	// ---------------------------------------------------------------- the tools

	private Result run(OpenProject p, Refs refs, String tool, JsonNode a, String ref) throws Exception {
		NodeModel tasks = p.project().getTaskOutline();
		switch (tool) {
		case "add_task": {
			String name = required(a, "name");
			Node parent = (Node) tasks.getRoot();
			int position = -1;
			if (text(a, "after") != null) {
				Node after = Ops.taskNode(p.project(), refs.task(text(a, "after")));
				parent = (Node) after.getParent();
				position = parent.getIndex(after) + 1;
			} else if (text(a, "parent") != null) {
				parent = Ops.taskNode(p.project(), refs.task(text(a, "parent")));
			}
			Node n = ops.newTask(p, parent, position, name);
			long uid = ((NormalTask) n.getImpl()).getUniqueId();
			refs.created.put(ref, uid);
			List<String> what = taskFields(p, refs, n, a);
			return new Result("nueva tarea «" + name + "»" + (what.isEmpty() ? "" : ": " + String.join(", ", what)), uid);
		}
		case "update_task": {
			Node n = Ops.taskNode(p.project(), refs.task(required(a, "task")));
			NormalTask t = (NormalTask) n.getImpl();
			String before = t.getName();
			List<String> what = new ArrayList<>();
			if (text(a, "name") != null && !text(a, "name").equals(before)) {
				ops.setField(tasks, n, "Field.name", text(a, "name"));
				what.add("se llama «" + text(a, "name") + "»");
			}
			what.addAll(taskFields(p, refs, n, a));
			if (what.isEmpty()) throw new EngineException("No hay nada que cambiar en la tarea");
			return new Result("«" + before + "»: " + String.join(", ", what), t.getUniqueId());
		}
		case "delete_task": {
			Node n = Ops.taskNode(p.project(), refs.task(required(a, "task")));
			String name = ((NormalTask) n.getImpl()).getName();
			int children = n.getChildCount();
			tasks.remove(new ArrayList<>(List.of(n)), NodeModel.NORMAL);
			return new Result("quita «" + name + "»" + (children > 0 ? " y sus subtareas" : ""), null);
		}
		case "add_resource": {
			String name = required(a, "name");
			if (refs.resourceByName(name) != null) throw new EngineException("Ya existe un recurso «" + name + "»");
			Node n = ops.newResource(p, name);
			refs.created.put(ref, ((ResourceImpl) n.getImpl()).getUniqueId());
			String units = "";
			if (a.hasNonNull("maxUnits")) {
				ops.setField(p.project().getResourcePool().getResourceOutline(), n, "Field.maximumUnits", percent(a.get("maxUnits")) + "%");
				units = " al " + percent(a.get("maxUnits")) + "%";
			}
			return new Result("nuevo recurso «" + name + "»" + units, null);
		}
		case "update_resource": {
			ResourceImpl r = refs.resource(required(a, "resource"));
			String before = r.getName();
			Node n = Ops.resourceNode(p.project(), r.getUniqueId());
			NodeModel model = p.project().getResourcePool().getResourceOutline();
			List<String> what = new ArrayList<>();
			if (a.hasNonNull("maxUnits")) {
				ops.setField(model, n, "Field.maximumUnits", percent(a.get("maxUnits")) + "%");
				what.add("capacidad " + percent(a.get("maxUnits")) + "%");
			}
			if (text(a, "name") != null && !text(a, "name").equals(before)) {
				ops.setField(model, n, "Field.name", text(a, "name"));
				what.add("se llama «" + text(a, "name") + "»");
			}
			if (what.isEmpty()) throw new EngineException("No hay nada que cambiar en el recurso");
			return new Result("recurso «" + before + "»: " + String.join(", ", what), null);
		}
		case "level_resources": {
			Long uid = text(a, "resource") == null ? null : refs.resource(text(a, "resource")).getUniqueId();
			List<String> report = new ArrayList<>();
			leveling.levelIn(p, uid, report);
			return new Result("redistribuye " + (uid == null ? "todos los recursos" : "«" + refs.resource(text(a, "resource")).getName() + "»")
					+ " (" + String.join(" ", report) + ")", null);
		}
		default:
			throw new EngineException("No existe la herramienta " + tool);
		}
	}

	/** predecessors, resources, duration, start, deadline, notes: in the order a user would type them */
	private List<String> taskFields(OpenProject p, Refs refs, Node n, JsonNode a) throws Exception {
		NodeModel model = p.project().getTaskOutline();
		List<String> what = new ArrayList<>();
		if (a.has("predecessors")) {
			List<String> text = new ArrayList<>(), words = new ArrayList<>();
			for (JsonNode d : list(a.get("predecessors"))) {
				String ref = d.isObject() ? required(d, "task") : d.asText();
				NormalTask pred = (NormalTask) Ops.taskNode(p.project(), refs.task(ref)).getImpl();
				String type = d.isObject() && text(d, "type") != null ? text(d, "type").toUpperCase(Locale.ROOT) : "FS";
				if (!Set.of("FS", "SS", "FF", "SF").contains(type)) throw new EngineException("Tipo de vínculo no válido: " + type);
				String lag = d.isObject() && text(d, "lag") != null ? text(d, "lag").replace(" ", "") : null;
				if (lag != null && !lag.startsWith("+") && !lag.startsWith("-")) lag = "+" + lag;
				text.add(pred.getId() + (lag != null || !"FS".equals(type) ? type : "") + (lag == null ? "" : lag));
				words.add(ref + ("FS".equals(type) ? "" : " " + type) + (lag == null ? "" : " " + lag));
			}
			ops.setField(model, n, "Field.predecessors", String.join(";", text));
			what.add(words.isEmpty() ? "sin predecesoras" : "después de " + String.join(", ", words));
		}
		if (a.has("resources")) {
			List<String> text = new ArrayList<>(), names = new ArrayList<>();
			for (JsonNode r : list(a.get("resources"))) {
				ResourceImpl res = refs.resource(r.isObject() ? required(r, "resource") : r.asText());
				Integer units = r.isObject() && r.hasNonNull("units") ? percent(r.get("units")) : null;
				String name = res.getName() + (units == null || units == 100 ? "" : "[" + units + "%]");
				text.add(name);
				names.add(name);
			}
			ops.setField(model, n, "Field.resourceNames", String.join(";", text));
			what.add(names.isEmpty() ? "sin recursos" : "asignada a " + String.join(", ", names));
		}
		if (text(a, "duration") != null) {
			ops.setField(model, n, "Field.duration", text(a, "duration"));
			what.add("duración " + text(a, "duration"));
		}
		if (text(a, "start") != null) {
			ops.setField(model, n, "Field.start", date(text(a, "start")).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli());
			what.add("empieza no antes del " + Mapper.dateText(date(text(a, "start")).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()));
		}
		if (text(a, "deadline") != null) {
			long t = date(text(a, "deadline")).atTime(17, 0).toInstant(ZoneOffset.UTC).toEpochMilli();
			ops.setField(model, n, "Field.deadline", t);
			what.add("fecha límite " + Mapper.dateText(t));
		}
		if (text(a, "notes") != null) {
			ops.setField(model, n, "Field.notes", text(a, "notes"));
			what.add("con notas");
		}
		return what;
	}

	// ---------------------------------------------------------------- what the model reads

	/** The proposal as the model sees it: resources, overallocations and the task outline. */
	public String describe(Session s, int from) {
		String plan = engine.call(() -> {
			OpenProject p = engine.find(s.scenarioId);
			Refs refs = scenarioRefs(p, s);
			Dto.Snapshot snap = Mapper.snapshot(p);
			Map<Long, NormalTask> engineTasks = new HashMap<>();
			for (java.util.Iterator<?> i = p.project().getTaskOutline().iterator(); i.hasNext();)
				if (((Node) i.next()).getImpl() instanceof NormalTask nt) engineTasks.put(nt.getUniqueId(), nt);
			Map<Long, String> resourceRefs = new HashMap<>();
			for (Dto.Resource r : snap.resources()) resourceRefs.put(r.uid(), refs.resourceRef(r.uid()));
			StringBuilder b = new StringBuilder();
			b.append("Plan «").append(p.scenario().baseName()).append("»: inicio ").append(day(snap.project().start())).append(", fin ")
					.append(day(snap.project().finish())).append(", jornada ").append(fmt(snap.project().hoursPerDay()))
					.append(" h/día. Hoy es ").append(LocalDate.now()).append(".\n\n");
			b.append("Recursos (ref | nombre | tipo | capacidad | trabajo asignado):\n");
			for (Dto.Resource r : snap.resources())
				b.append(resourceRefs.get(r.uid())).append(" | ").append(r.name()).append(" | ").append(r.type()).append(" | ")
						.append(Math.round(r.maxUnits() * 100)).append("% | ").append(fmt(r.workHours())).append(" h\n");
			if (snap.resources().isEmpty()) b.append("(ninguno)\n");
			b.append("\nTareas (ref | nombre, con sangría por nivel | duración | inicio → fin | recursos | predecesoras | restricción y fecha límite):\n");
			int shown = 0, index = 0;
			for (Dto.Task t : snap.tasks()) {
				if (index++ < from) continue;
				if (shown++ >= LISTED_TASKS) {
					b.append("… y ").append(snap.tasks().size() - from - LISTED_TASKS).append(" tareas más: usa get_plan con from=")
							.append(from + LISTED_TASKS).append(".\n");
					break;
				}
				b.append(refs.taskRef(t.uid())).append(" | ").append("  ".repeat(Math.max(0, t.level() - 1))).append(t.name())
						.append(t.summary() ? " [resumen]" : t.milestone() ? " [hito]" : "").append(" | ").append(t.durationText())
						.append(" | ").append(day(t.start())).append(" → ").append(day(t.finish())).append(" | ")
						.append(t.resourceNames() == null || t.resourceNames().isBlank() ? "—" : t.resourceNames()).append(" | ");
				List<String> preds = new ArrayList<>();
				for (Dto.Link l : t.predecessors())
					preds.add(refs.taskRef(l.predecessorUid()) + ("FS".equals(l.type()) ? "" : " " + l.type())
							+ (l.lagText() == null ? "" : " +" + l.lagText()));
				NormalTask nt = engineTasks.get(t.uid());
				List<String> limits = new ArrayList<>();
				if (nt != null && nt.getConstraintType() != com.projity.pm.scheduling.ConstraintType.ASAP)
					limits.add(t.constraintText() + (nt.getConstraintDate() > 0 ? " " + day(nt.getConstraintDate()) : ""));
				if (nt != null && nt.getDeadline() > 0) limits.add("límite " + day(nt.getDeadline()));
				b.append(preds.isEmpty() ? "—" : String.join(", ", preds)).append(" | ").append(limits.isEmpty() ? "—" : String.join(", ", limits));
				if (t.percentComplete() > 0) b.append(" | ").append(Math.round(t.percentComplete() * 100)).append("% hecho");
				b.append('\n');
			}
			if (snap.tasks().isEmpty()) b.append("(el plan no tiene tareas)\n");
			return b.toString();
		});
		StringBuilder over = new StringBuilder();
		for (Dto.ResourceOverload r : leveling.overallocations(s.scenarioId).resources()) {
			if (over.length() == 0) over.append("\nSobreasignados (días en que el trabajo supera la capacidad):\n");
			List<String> periods = new ArrayList<>();
			for (Dto.OverloadPeriod o : r.periods())
				periods.add(o.start() == o.end() ? day(o.start()) : day(o.start()) + " a " + day(o.end()));
			over.append(r.name()).append(": ").append(String.join(", ", periods.subList(0, Math.min(8, periods.size()))))
					.append(periods.size() > 8 ? " y " + (periods.size() - 8) + " periodos más" : "").append('\n');
		}
		return plan + (over.length() == 0 ? "\nNingún recurso sobreasignado.\n" : over.toString());
	}

	/** The tools, as OpenAI-compatible function definitions. */
	public static final List<Map<String, Object>> TOOLS = List.of(
			tool("get_plan", "Lee el plan tal como está ahora en la propuesta: recursos, tareas con fechas calculadas por el motor, "
					+ "dependencias y sobreasignaciones. Úsalo para comprobar el resultado antes de responder.",
					props("from", prop("integer", "Primera tarea a listar (para planes largos)")), List.of()),
			tool("add_task", "Crea una tarea. Recibe una ref nueva (N1, N2…) que sirve en las siguientes llamadas.",
					taskProps(props("name", prop("string", "Nombre de la tarea"),
							"parent", prop("string", "Ref de la tarea resumen bajo la que va (si no, al final del plan)"),
							"after", prop("string", "Ref de la tarea tras la que se inserta, en su mismo nivel"))),
					List.of("name")),
			tool("update_task", "Cambia una tarea existente. Solo se tocan los campos que se indiquen; predecessors y resources "
					+ "reemplazan la lista completa.",
					taskProps(props("task", prop("string", "Ref de la tarea (T12, N1…)"), "name", prop("string", "Nuevo nombre"))),
					List.of("task")),
			tool("delete_task", "Quita una tarea (y sus subtareas si es resumen).", props("task", prop("string", "Ref de la tarea")),
					List.of("task")),
			tool("add_resource", "Crea un recurso de trabajo (una persona). Solo si el usuario lo pide o nombra a alguien que no existe.",
					props("name", prop("string", "Nombre"), "maxUnits", prop("number", "Capacidad en %, 100 = jornada completa")),
					List.of("name")),
			tool("update_resource", "Cambia la capacidad o el nombre de un recurso.",
					props("resource", prop("string", "Ref (R3, RN1) o nombre del recurso"), "maxUnits",
							prop("number", "Capacidad en %, 100 = jornada completa"), "name", prop("string", "Nuevo nombre")),
					List.of("resource")),
			tool("level_resources", "Redistribuye: retrasa tareas para quitar sobreasignaciones, respetando dependencias y restricciones. "
					+ "Puede mover el fin del proyecto.",
					props("resource", prop("string", "Ref o nombre de un recurso; si falta, todos")), List.of()));

	private static Map<String, Object> taskProps(Map<String, Object> base) {
		Map<String, Object> link = props("task", prop("string", "Ref de la predecesora"),
				"type", Map.of("type", "string", "enum", List.of("FS", "SS", "FF", "SF"), "description", "Por defecto FS (fin a comienzo)"),
				"lag", prop("string", "Retraso, p. ej. 2d o 4h"));
		Map<String, Object> assignment = props("resource", prop("string", "Ref (R3, RN1) o nombre del recurso"),
				"units", prop("number", "Dedicación en %, por defecto 100"));
		Map<String, Object> out = new LinkedHashMap<>(base);
		out.put("duration", prop("string", "Duración laborable: 3d, 16h, 2w"));
		out.put("resources", Map.of("type", "array", "description", "Quién la hace; reemplaza las asignaciones",
				"items", Map.of("type", "object", "properties", assignment, "required", List.of("resource"))));
		out.put("predecessors", Map.of("type", "array", "description", "De qué tareas depende; reemplaza las predecesoras",
				"items", Map.of("type", "object", "properties", link, "required", List.of("task"))));
		out.put("start", prop("string", "AAAA-MM-DD: no empieza antes de esta fecha (restricción)"));
		out.put("deadline", prop("string", "AAAA-MM-DD: fecha límite (se marca si se pasa; no mueve la tarea)"));
		out.put("notes", prop("string", "Notas"));
		return out;
	}

	private static Map<String, Object> tool(String name, String description, Map<String, Object> properties, List<String> required) {
		return Map.of("type", "function", "function", Map.of("name", name, "description", description, "parameters",
				Map.of("type", "object", "properties", properties, "required", required)));
	}

	private static Map<String, Object> prop(String type, String description) {
		return Map.of("type", type, "description", description);
	}

	private static Map<String, Object> props(Object... kv) {
		Map<String, Object> out = new LinkedHashMap<>();
		for (int i = 0; i < kv.length; i += 2) out.put((String) kv[i], kv[i + 1]);
		return out;
	}

	// ---------------------------------------------------------------- references

	private static Refs scenarioRefs(OpenProject p, Session s) {
		Scenarios.Link link = p.scenario();
		if (link == null) throw new EngineException("La propuesta ya no es un escenario (¿se adoptó?)");
		return new Refs(p, invert(link.baseUidOfTask()), invert(link.baseUidOfResource()), s.created);
	}

	/**
	 * What a reference means in one project: the proposal (scenario uids, through the scenario's
	 * link to the plan) or the plan itself (taskHere / resourceHere null: plan uids as they are).
	 */
	private static final class Refs {
		final OpenProject p;
		final Map<Long, Long> taskHere;
		final Map<Long, Long> resourceHere;
		final Map<String, Long> created;

		Refs(OpenProject p, Map<Long, Long> taskHere, Map<Long, Long> resourceHere, Map<String, Long> created) {
			this.p = p;
			this.taskHere = taskHere;
			this.resourceHere = resourceHere;
			this.created = created;
		}

		long task(String ref) {
			String r = ref.trim().toUpperCase(Locale.ROOT);
			if (r.matches("N\\d+")) {
				Long uid = created.get(r);
				if (uid == null) throw new EngineException("La tarea " + r + " no existe (aún no se creó)");
				return uid;
			}
			if (!r.matches("T?\\d+")) throw new EngineException("Referencia de tarea no válida: " + ref + " (usa T12 o N1)");
			long base = Long.parseLong(r.startsWith("T") ? r.substring(1) : r);
			if (taskHere == null) return base;
			Long uid = taskHere.get(base);
			if (uid == null) throw new EngineException.NotFound("Tarea no encontrada: " + r);
			return uid;
		}

		/** a ref (R3, RN1) or a resource's name, case and accents as typed */
		ResourceImpl resource(String refOrName) {
			String r = refOrName.trim().toUpperCase(Locale.ROOT);
			Long uid = null;
			if (r.matches("RN\\d+")) {
				uid = created.get(r);
				if (uid == null) throw new EngineException("El recurso " + r + " no existe (aún no se creó)");
			} else if (r.matches("R\\d+")) {
				long base = Long.parseLong(r.substring(1));
				uid = resourceHere == null ? Long.valueOf(base) : resourceHere.get(base);
			}
			if (uid != null) {
				for (ResourceImpl res : Mapper.resources(p.project()))
					if (res.getUniqueId() == uid) return res;
				throw new EngineException.NotFound("Recurso no encontrado: " + r);
			}
			ResourceImpl byName = resourceByName(refOrName);
			if (byName != null) return byName;
			List<String> names = new ArrayList<>();
			for (ResourceImpl res : Mapper.resources(p.project())) names.add(res.getName());
			throw new EngineException("No existe el recurso «" + refOrName + "». Recursos: " + String.join(", ", names)
					+ ". Créalo con add_resource solo si el usuario lo quiere.");
		}

		ResourceImpl resourceByName(String name) {
			for (ResourceImpl res : Mapper.resources(p.project()))
				if (res.getName() != null && res.getName().trim().equalsIgnoreCase(name.trim())) return res;
			return null;
		}

		String taskRef(long uidHere) {
			for (Map.Entry<String, Long> e : created.entrySet())
				if (e.getValue() == uidHere && e.getKey().startsWith("N")) return e.getKey();
			if (taskHere == null) return "T" + uidHere;
			for (Map.Entry<Long, Long> e : taskHere.entrySet())
				if (e.getValue() == uidHere) return "T" + e.getKey();
			return "T?" + uidHere;
		}

		String resourceRef(long uidHere) {
			for (Map.Entry<String, Long> e : created.entrySet())
				if (e.getValue() == uidHere && e.getKey().startsWith("RN")) return e.getKey();
			if (resourceHere == null) return "R" + uidHere;
			for (Map.Entry<Long, Long> e : resourceHere.entrySet())
				if (e.getValue() == uidHere) return "R" + e.getKey();
			return "R?" + uidHere;
		}
	}

	// ---------------------------------------------------------------- small helpers

	private static Map<Long, Long> invert(Map<Long, Long> m) {
		Map<Long, Long> out = new HashMap<>();
		for (Map.Entry<Long, Long> e : m.entrySet()) out.put(e.getValue(), e.getKey());
		return out;
	}

	private static List<JsonNode> list(JsonNode n) {
		List<JsonNode> out = new ArrayList<>();
		if (n == null || n.isNull()) return out;
		if (n.isArray()) n.forEach(out::add);
		else if (n.isTextual() && !n.asText().isBlank()) for (String part : n.asText().split("[;,]")) out.add(JSON.getNodeFactory().textNode(part.trim()));
		else if (!n.isTextual()) out.add(n);
		return out;
	}

	private static String text(JsonNode n, String field) {
		JsonNode v = n.get(field);
		return v == null || v.isNull() || v.asText().isBlank() ? null : v.asText().trim();
	}

	private static String required(JsonNode n, String field) {
		String v = text(n, field);
		if (v == null) throw new EngineException("Falta «" + field + "»");
		return v;
	}

	private static int percent(JsonNode n) {
		double v = n.isNumber() ? n.asDouble() : Double.parseDouble(n.asText().replace("%", "").trim());
		if (v > 0 && v <= 1 && n.isNumber() && v != 1) v *= 100; // 0.5 means 50 %
		if (v <= 0) throw new EngineException("La capacidad o dedicación debe ser mayor que 0");
		return (int) Math.round(v);
	}

	private static LocalDate date(String s) {
		try {
			return LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s);
		} catch (DateTimeParseException e) {
			throw new EngineException("Fecha no válida: " + s + " (usa AAAA-MM-DD)");
		}
	}

	/** engine times are UTC-based days (see Mapper.dateText) */
	private static String day(long t) {
		return java.time.Instant.ofEpochMilli(t).atZone(ZoneOffset.UTC).toLocalDate().toString();
	}

	private static String fmt(double v) {
		return v == Math.rint(v) ? String.valueOf((long) v) : String.format(Locale.ROOT, "%.1f", v);
	}
}
