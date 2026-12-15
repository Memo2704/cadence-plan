package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.projity.configuration.Configuration;
import com.projity.datatype.Duration;
import com.projity.field.Field;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.assignment.Assignment;
import com.projity.pm.calendar.WorkCalendar;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;
import com.projity.undo.ModelFieldEdit;

/**
 * Resource leveling on top of what the engine provides: it schedules each task's
 * "leveling delay" (TaskSchedule adds it to the early start) and distributes work over
 * time per assignment. The original application has no automatic leveling (its dialog is
 * commented out in DocumentFrame.doLevelResourcesDialog); {@link #level} is Cadence Plan's
 * own heuristic (see DECISIONS D-24) and only ever writes leveling delays: dates are still
 * computed by the engine.
 *
 * Overallocation is reported per day, like the desktop resource usage view: a resource's
 * scheduled work (ResourceImpl.work) above its calendar capacity × max units. Finished tasks
 * (100 %) do not count: their work is done, so it is no longer a risk and nothing can move it
 * (D-39). The report and the automatic leveling use the same load, {@link #pendingHours}.
 */
public final class Leveling {
	private static final long DAY = 86_400_000L;
	private static final double HOUR = 3_600_000d;
	private static final double EPS = 1e-6;

	private final Engine engine;
	private final Ops ops;

	public Leveling(Engine engine, Ops ops) {
		this.engine = engine;
		this.ops = ops;
	}

	public Dto.Overallocation overallocations(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			long start = Math.floorDiv(p.project().getStart(), DAY) * DAY;
			long end = Math.floorDiv(p.project().getEnd(), DAY) * DAY + DAY;
			if ((end - start) / DAY > 3700) throw new EngineException("Proyecto demasiado largo para revisar día a día");
			List<Dto.ResourceOverload> resources = new ArrayList<>();
			Set<Long> tasks = new LinkedHashSet<>();
			for (ResourceImpl r : Mapper.resources(p.project())) {
				if (!r.isLabor()) continue; // material resources have no capacity
				WorkCalendar cal = r.getEffectiveWorkCalendar();
				List<Assignment> finished = finishedAssignments(r);
				List<Dto.OverloadPeriod> periods = new ArrayList<>();
				Set<Long> rTasks = new LinkedHashSet<>();
				Dto.OverloadPeriod open = null;
				for (long d = start; d < end; d += DAY) {
					double work = pendingHours(r, finished, d);
					double cap = capacity(r, cal, d);
					if (work > cap + EPS) {
						open = open == null ? new Dto.OverloadPeriod(d, d, work, cap)
								: new Dto.OverloadPeriod(open.start(), d, Math.max(open.peakHours(), work), Math.min(open.capacityHours(), cap));
						for (Object o : r.getAssignments())
							if (o instanceof Assignment a && a.getTask() instanceof NormalTask t && !t.isComplete() && a.work(d, d + DAY) > 0)
								rTasks.add(t.getUniqueId());
					} else if (open != null) {
						periods.add(open);
						open = null;
					}
				}
				if (open != null) periods.add(open);
				if (!periods.isEmpty()) {
					resources.add(new Dto.ResourceOverload(r.getUniqueId(), r.getName(), periods, new ArrayList<>(rTasks)));
					tasks.addAll(rTasks);
				}
			}
			return new Dto.Overallocation(resources, new ArrayList<>(tasks));
		});
	}

	/** The resource's assignments on finished tasks, whose work no longer counts (D-39). */
	private static List<Assignment> finishedAssignments(ResourceImpl r) {
		List<Assignment> out = new ArrayList<>();
		for (Object o : r.getAssignments())
			if (o instanceof Assignment a && a.getTask() != null && a.getTask().isComplete()) out.add(a);
		return out;
	}

	/** Hours the resource still has to work that day: its scheduled work minus that of finished tasks. */
	private static double pendingHours(ResourceImpl r, List<Assignment> finished, long day) {
		long work = r.work(day, day + DAY);
		for (Assignment a : finished) work -= a.work(day, day + DAY);
		return Math.max(0, work) / HOUR;
	}

	private static double capacity(ResourceImpl r, WorkCalendar cal, long day) {
		return cal == null ? 0 : cal.compare(day + DAY, day, false) * r.getMaximumUnits() / HOUR;
	}

	/** Sets every task's leveling delay back to zero (one undoable step), like MS Project's "Clear leveling". */
	public Dto.Snapshot clear(String id) {
		return ops.mutate(id, "Quitar redistribución", p -> {
			NodeModel model = p.project().getTaskOutline();
			Field field = Configuration.getFieldFromId("Field.levelingDelay");
			for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
				Node n = (Node) i.next();
				if (!(n.getImpl() instanceof NormalTask t) || Duration.millis(t.getLevelingDelay()) == 0) continue;
				Object old = field.getValue(n, model, null);
				field.setText(n, model, "0", null);
				if (model.getUndoableEditSupport() != null)
					model.getUndoableEditSupport().postEdit(new ModelFieldEdit(model, field, n, this, field.getValue(n, model, null), old, null));
			}
		});
	}

	// ---------- automatic leveling ----------

	private static final double TOLERANCE_HOURS = 0.01; // rounding in the engine's time distribution
	private static final int MAX_STEPS = 5000;
	private static final long TIME_LIMIT_MS = 60_000;
	private static final boolean TRACE = Boolean.getBoolean("cadence.traceLeveling");

	/**
	 * Delays tasks until no labor resource (or only {@code resourceUid}) has more scheduled work
	 * than capacity on any day, in the spirit of MS Project's "Level Now" with the standard order:
	 * <ol>
	 * <li>clear previous leveling delays;</li>
	 * <li>find the first overloaded (resource, day);</li>
	 * <li>among the tasks with work that day for that resource, keep the one with precedence
	 * (already started, higher priority, earlier start, less total slack, lower ID) and push the
	 * last movable one to the next day by raising its leveling delay (elapsed days);</li>
	 * <li>let the engine reschedule, and repeat from that day (delays never move work earlier, so
	 * earlier days stay resolved).</li>
	 * </ol>
	 * A day where a single task alone exceeds the capacity cannot be fixed by delaying; it is
	 * reported, not forced. Everything is one undoable step.
	 */
	public Dto.Snapshot level(String id, Long resourceUid) {
		List<String> report = new ArrayList<>();
		Dto.Snapshot result = ops.mutate(id, "Redistribuir recursos", p -> levelIn(p, resourceUid, report));
		List<Dto.Message> messages = new ArrayList<>(result.messages());
		for (String r : report) messages.add(new Dto.Message("info", r));
		return new Dto.Snapshot(result.project(), result.tasks(), result.resources(), result.assignments(), messages, result.focus());
	}

	/** The leveling itself, inside an action that is already being recorded (see {@link #level}). */
	void levelIn(OpenProject p, Long resourceUid, List<String> report) throws Exception {
		NodeModel model = p.project().getTaskOutline();
		Field field = Configuration.getFieldFromId("Field.levelingDelay");
		long finishBefore = p.project().getEnd();

		Map<Long, Node> nodes = new HashMap<>();
		for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (n.getImpl() instanceof NormalTask t) nodes.put(t.getUniqueId(), n);
		}
		// 1. start from a clean schedule
		for (Node n : nodes.values())
			if (Duration.millis(((NormalTask) n.getImpl()).getLevelingDelay()) != 0) setDelay(model, field, n, 0);

		List<ResourceImpl> resources = new ArrayList<>();
		for (ResourceImpl r : Mapper.resources(p.project()))
			if (r.isLabor() && (resourceUid == null || r.getUniqueId() == resourceUid)) resources.add(r);
		if (resourceUid != null && resources.isEmpty()) throw new EngineException("Recurso no encontrado o no es de trabajo");

		Map<Long, Integer> delayDays = new HashMap<>();
		Set<Long> immovable = new HashSet<>();
		Set<String> unresolved = new LinkedHashSet<>();
		long day = Math.floorDiv(p.project().getStart(), DAY) * DAY;
		int maxDelay = (int) ((p.project().getEnd() - p.project().getStart()) / DAY) + 365;
		long started = System.currentTimeMillis();
		int steps = 0;
		while (true) {
			Conflict c = firstConflict(resources, day, Math.floorDiv(p.project().getEnd(), DAY) * DAY + DAY, unresolved);
			if (c == null) break;
			day = c.day();
			if (++steps > MAX_STEPS || System.currentTimeMillis() - started > TIME_LIMIT_MS) {
				report.add("Se alcanzó el límite de pasos; la redistribución quedó a medias. Revisa los conflictos restantes.");
				break;
			}
			// tasks with work for this resource on this day, best precedence first
			List<NormalTask> involved = new ArrayList<>();
			for (Object o : c.resource().getAssignments())
				if (o instanceof Assignment a && a.getTask() instanceof NormalTask t && !t.isWbsParent() && !t.isComplete()
						&& a.work(day, day + DAY) > 0 && !involved.contains(t))
					involved.add(t);
			involved.sort(PRECEDENCE);
			NormalTask victim = null;
			// lowest precedence first; even the "first" one may yield when every other task drives it
			for (int i = involved.size() - 1; i >= 0 && involved.size() > 1; i--) {
				NormalTask t = involved.get(i);
				// predecessors keep precedence: delaying one would drag the others along with it
				if (!fixed(t) && !immovable.contains(t.getUniqueId()) && !drivesAnyOf(t, involved)) {
					victim = t;
					break;
				}
			}
			if (TRACE)
				System.err.println("level " + Mapper.dateText(day) + " " + c.resource().getName() + " involved="
						+ involved.stream().map(t -> t.getId() + (fixed(t) ? "*" : "")).toList() + " victim=" + (victim == null ? "-" : victim.getId())
						+ " delays=" + delayDays);
			if (victim == null) {
				unresolved.add(c.resource().getUniqueId() + "@" + day);
				continue;
			}
			// push the victim so it starts the day after the conflict
			long before = victim.getStart();
			int extra = (int) Math.max(1, Math.ceil((double) (day + DAY - before) / DAY));
			int previous = delayDays.getOrDefault(victim.getUniqueId(), 0);
			// an elapsed delay that lands on a non-working day snaps back to the same start,
			// so keep adding days until the engine actually moves the task
			int total = previous + extra;
			if (total > maxDelay) { // safety net: never push a task beyond the plan plus a year
				immovable.add(victim.getUniqueId());
				continue;
			}
			setDelay(model, field, nodes.get(victim.getUniqueId()), total);
			while (victim.getStart() <= before && total < Math.min(previous + extra + 31, maxDelay))
				setDelay(model, field, nodes.get(victim.getUniqueId()), ++total);
			if (victim.getStart() <= before) { // a constraint holds it in place
				setDelay(model, field, nodes.get(victim.getUniqueId()), previous);
				immovable.add(victim.getUniqueId());
			} else {
				delayDays.put(victim.getUniqueId(), total);
			}
		}

		int moved = (int) delayDays.values().stream().filter(v -> v > 0).count();
		report.add(0, moved == 0 ? "No hacía falta retrasar ninguna tarea."
				: "Se retrasaron " + moved + " tarea" + (moved > 1 ? "s" : "") + "; el fin del proyecto pasa de "
						+ Mapper.dateText(finishBefore) + " a " + Mapper.dateText(p.project().getEnd()) + ".");
		if (!unresolved.isEmpty())
			report.add(unresolved.size() + " día" + (unresolved.size() > 1 ? "s" : "") + " con sobreasignación que retrasar no resuelve "
					+ "(una sola tarea supera la capacidad, o las tareas ya empezaron o tienen restricciones).");
	}

	private record Conflict(ResourceImpl resource, long day) {
	}

	private static Conflict firstConflict(List<ResourceImpl> resources, long from, long to, Set<String> skip) {
		Map<ResourceImpl, List<Assignment>> finished = new HashMap<>();
		for (ResourceImpl r : resources) finished.put(r, finishedAssignments(r));
		for (long d = from; d < to; d += DAY)
			for (ResourceImpl r : resources) {
				if (skip.contains(r.getUniqueId() + "@" + d)) continue;
				if (pendingHours(r, finished.get(r), d) > capacity(r, r.getEffectiveWorkCalendar(), d) + TOLERANCE_HOURS) return new Conflict(r, d);
			}
		return null;
	}

	/**
	 * True if moving {@code t} can move another involved task: one of them is reachable from
	 * {@code t} through dependency links, including links of its summary tasks and successors
	 * that are summaries (which carry their children).
	 */
	private static boolean drivesAnyOf(NormalTask t, List<NormalTask> involved) {
		Set<NormalTask> targets = new HashSet<>(involved);
		targets.remove(t);
		java.util.Deque<NormalTask> todo = new java.util.ArrayDeque<>();
		Set<NormalTask> seen = new HashSet<>();
		todo.push(t);
		while (!todo.isEmpty()) {
			NormalTask cur = todo.pop();
			if (!seen.add(cur)) continue;
			if (cur != t && targets.contains(cur)) return true;
			for (com.projity.pm.task.Task s = cur; s != null; s = s.getWbsParentTask()) // own links and its summaries'
				for (Object o : s.getSuccessorList())
					if (((com.projity.pm.dependency.Dependency) o).getSuccessor() instanceof NormalTask succ) todo.push(succ);
			if (cur.isWbsParent())
				for (Object o : cur.getWbsChildrenNodes()) // a moved summary carries its children
					if (o instanceof Node n && n.getImpl() instanceof NormalTask child) todo.push(child);
		}
		return false;
	}

	/** Started or in-progress work keeps its place. */
	private static boolean fixed(NormalTask t) {
		return t.getActualStart() != 0 || t.getPercentComplete() > 0;
	}

	/** Who keeps the resource: started first, then priority, earlier start, less slack, lower ID. */
	private static final Comparator<NormalTask> PRECEDENCE = Comparator.comparing((NormalTask t) -> !fixed(t))
			.thenComparingInt(t -> -t.getPriority())
			.thenComparingLong(NormalTask::getStart)
			.thenComparingLong(t -> Duration.millis(t.getTotalSlack()))
			.thenComparingLong(NormalTask::getId);

	private void setDelay(NodeModel model, Field field, Node n, int elapsedDays) throws Exception {
		Object old = field.getValue(n, model, null);
		field.setText(n, model, elapsedDays == 0 ? "0" : elapsedDays + "ed", null);
		if (model.getUndoableEditSupport() != null)
			model.getUndoableEditSupport().postEdit(new ModelFieldEdit(model, field, n, this, field.getValue(n, model, null), old, null));
	}
}
