/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.projity.datatype.Duration;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;

/**
 * Inserts another plan file into the open plan (D-58): its tasks, phases, links and people, as a
 * copy. The file is read aside (like Compare, D-50) and its tasks are built again here with the same
 * edits the table makes, in one undo step, so nothing points back to the other file's people or
 * calendars. The engine's own copy and paste between plans clones tasks that still refer to the
 * other plan's people and calendars.
 */
public final class PlanInsert {
	private static final long DAY = 86_400_000L;
	private static final double HOUR = 3_600_000d;
	private static final int ASAP = 0, ALAP = 1;
	private static final Pattern LINK = Pattern.compile("^\\s*(\\d+)(.*)$");
	private static final Pattern PERSON = Pattern.compile("^(.*?)\\s*(\\[[^\\]]*\\])?\\s*$");

	private final Engine engine;
	private final Ops ops;

	public PlanInsert(Engine engine, Ops ops) {
		this.engine = engine;
		this.ops = ops;
	}

	/** One task of the file, as the engine had it. parentUid: null for the file's top level. */
	record Task(long uid, long id, Long parentUid, String name, boolean summary, double hours, boolean estimated, int constraintType,
			long constraintDate, long deadline, String notes, double percent, String predecessors, String people, int taskType,
			boolean effortDriven) {
	}

	/** One person of the file: how much they work and their own days off. */
	record Person(String name, String maxUnits, List<Dto.CalendarException> timeOff) {
	}

	record Source(String name, long start, long finish, List<Task> tasks, Map<String, Person> people) {
	}

	/** Reads a plan file without opening it as a plan. name: what the user calls it (the file's name). */
	Source read(Path file, String name) {
		return engine.call(() -> {
			OpenProject o = engine.openAside(file);
			try {
				Dto.ProjectInfo info = Mapper.snapshot(o).project();
				NodeModel model = o.project().getTaskOutline();
				List<Task> tasks = new ArrayList<>();
				for (Iterator<?> it = model.iterator(); it.hasNext();) {
					Node n = (Node) it.next();
					if (!(n.getImpl() instanceof NormalTask t) || t.isExternal()) continue; // blank rows, subprojects, links to other files
					Node parent = model.getParent(n);
					Long parentUid = parent != null && parent.getImpl() instanceof NormalTask pt ? pt.getUniqueId() : null;
					tasks.add(new Task(t.getUniqueId(), t.getId(), parentUid, t.getName() == null ? "" : t.getName(), t.isWbsParent(),
							Duration.millis(t.getDuration()) / HOUR, t.isEstimated(), t.getConstraintType(), t.getConstraintDate(), t.getDeadline(),
							t.getNotes(), t.getPercentComplete(), blank(Mapper.text("Field.predecessors", t)), blank(Mapper.text("Field.resourceNames", t)),
							t.getSchedulingType(), t.isEffortDriven()));
				}
				Map<String, Person> people = new LinkedHashMap<>();
				for (ResourceImpl r : Mapper.resources(o.project())) {
					if (r.getName() == null || r.getName().isBlank()) continue;
					List<Dto.CalendarException> off = r.getWorkCalendar() instanceof com.projity.pm.calendar.WorkingCalendar wc
							? Calendars.exceptionsOf(wc) : List.of();
					people.put(key(r.getName()), new Person(r.getName().strip(), Mapper.text("Field.maximumUnits", r), off));
				}
				return new Source(name, info.start(), info.finish(), tasks, people);
			} finally {
				engine.close(o);
			}
		});
	}

	/** What inserting the file would bring, and who of its people this plan already has. Changes nothing. */
	public Dto.PlanInsertPreview preview(String id, Path file, String name) {
		Source src = read(file, name);
		return engine.call(() -> {
			Map<String, ResourceImpl> here = people(engine.find(id));
			Map<String, Integer> load = new LinkedHashMap<>();
			int tasks = 0, phases = 0, milestones = 0, links = 0;
			for (Task t : src.tasks()) {
				if (t.summary()) phases++;
				else tasks++;
				if (!t.summary() && t.hours() == 0) milestones++;
				links += remapped(t.predecessors(), Map.of(), true).size();
				for (String person : names(t.people())) load.merge(key(person), 1, Integer::sum);
			}
			List<Dto.PlanInsertPerson> people = new ArrayList<>();
			for (Map.Entry<String, Integer> e : load.entrySet()) {
				Person p = src.people().get(e.getKey());
				String shown = p != null ? p.name() : e.getKey();
				int daysOff = 0;
				if (p != null) for (Dto.CalendarException x : p.timeOff()) if (!x.working()) daysOff += (int) ((x.end() - x.start()) / DAY) + 1;
				people.add(new Dto.PlanInsertPerson(shown, here.containsKey(e.getKey()), e.getValue(), daysOff));
			}
			List<String> notes = new ArrayList<>();
			notes.add("Copied: tasks and phases, durations, links, people and their share of each task, constraints, deadlines, notes and % complete.");
			notes.add("Not copied: baselines, actual work, costs and custom fields. Work is the duration times each person's share.");
			if (people.stream().anyMatch(Dto.PlanInsertPerson::inPlan))
				notes.add("People with the same name as someone in this plan become that person, with this plan's calendar.");
			return new Dto.PlanInsertPreview(src.name(), src.start(), src.finish(), tasks, phases, milestones, links, people, notes);
		});
	}

	/** Inserts the file's tasks into the plan, in one undo step. */
	public Dto.Snapshot apply(String id, Path file, String name, Dto.PlanInsertRequest req) {
		Source src = read(file, name);
		if (src.tasks().isEmpty()) throw new EngineException("«" + name + "» has no tasks");
		boolean into = "into".equals(req.where());
		if (into && req.intoUid() == null) throw new EngineException("Choose the task the plan goes into");
		long sourceDay = Math.floorDiv(src.start(), DAY) * DAY;
		long startDay = req.start() == null ? sourceDay : Math.floorDiv(req.start(), DAY) * DAY;
		long shift = startDay - sourceDay; // whole days: constraint dates and deadlines move with the start
		String label = "Insert «" + name + "» (" + src.tasks().size() + (src.tasks().size() == 1 ? " task)" : " tasks)");
		return ops.mutate(id, label, p -> {
			NodeModel model = p.project().getTaskOutline();
			// 0. the people: the plan's own, by name, or new ones with their share and days off
			Map<String, ResourceImpl> here = people(p);
			for (Task t : src.tasks())
				for (String person : names(t.people())) {
					String k = key(person);
					if (here.containsKey(k) || !req.createPeople()) continue;
					Person from = src.people().get(k);
					Node rn = ops.newResource(p, from != null ? from.name() : person.strip());
					ResourceImpl r = (ResourceImpl) rn.getImpl();
					if (from != null) {
						if (from.maxUnits() != null && !from.maxUnits().isBlank() && !from.maxUnits().equals(Mapper.text("Field.maximumUnits", r)))
							ops.setField(p.project().getResourcePool().getResourceOutline(), rn, "Field.maximumUnits", from.maxUnits());
						Calendars.copyExceptions(p, r, from.timeOff());
					}
					here.put(k, r);
				}
			// 1. where it goes
			Node phase;
			if (into) {
				phase = Ops.taskNode(p.project(), req.intoUid());
				NormalTask t = (NormalTask) phase.getImpl();
				if (!t.isWbsParent()) {
					// the date promised for the placeholder: once a phase, its finish comes from its tasks (D-43)
					if (!Boolean.FALSE.equals(req.keepFinish()) && t.getDeadline() == 0) ops.setField(model, phase, "Field.deadline", t.getEnd());
					// a phase with people would count their work twice (D-42)
					if (t.getResourceNames() != null && !t.getResourceNames().isBlank()) ops.setField(model, phase, "Field.resourceNames", "");
				}
			} else {
				String phaseName = req.phaseName() == null || req.phaseName().isBlank() ? name : req.phaseName().strip();
				phase = ops.newTask(p, (Node) model.getRoot(), -1, phaseName);
			}
			// 2. the tasks, in the file's order and outline
			Map<Long, Node> made = new HashMap<>();
			Map<Long, Long> uidById = new HashMap<>();
			List<Long> focus = new ArrayList<>();
			if (!into) focus.add(((NormalTask) phase.getImpl()).getUniqueId());
			for (Task t : src.tasks()) {
				Node parent = t.parentUid() == null ? phase : made.getOrDefault(t.parentUid(), phase);
				Node n = ops.newTask(p, parent, -1, t.name().isBlank() ? "Task" : t.name());
				made.put(t.uid(), n);
				uidById.put(t.id(), t.uid());
				focus.add(((NormalTask) n.getImpl()).getUniqueId());
			}
			// 3. links, once every task exists (the text uses row numbers)
			Map<Long, Long> newIds = new HashMap<>();
			for (Map.Entry<Long, Long> e : uidById.entrySet()) newIds.put(e.getKey(), ((NormalTask) made.get(e.getValue()).getImpl()).getId());
			for (Task t : src.tasks()) {
				List<String> links = remapped(t.predecessors(), newIds, false);
				if (links.isEmpty()) continue;
				try {
					ops.setField(model, made.get(t.uid()), "Field.predecessors", String.join(";", links));
				} catch (EngineException refused) {
					// a link the engine refuses here (a loop through the phase): the task keeps the others' order
				}
			}
			// 4. who, how long, until when
			for (Task t : src.tasks()) {
				Node n = made.get(t.uid());
				NormalTask nt = (NormalTask) n.getImpl();
				if (t.notes() != null && !t.notes().isBlank()) ops.setField(model, n, "Field.notes", t.notes());
				if (!t.summary()) {
					String who = mapped(t.people(), here);
					// people first, then the duration: the task keeps its length whatever adding them did
					if (!who.isEmpty()) ops.setField(model, n, "Field.resourceNames", who);
					ops.setField(model, n, "Field.duration", hoursText(t.hours()) + "h" + (t.estimated() ? "?" : ""));
				}
				if (t.constraintType() != ASAP) constrain(model, n, t.constraintType(), t.constraintType() == ALAP ? 0 : t.constraintDate() + shift);
				else if (!t.summary() && t.predecessors().isEmpty()) constrain(model, n, 4, startDay); // starts no earlier than the chosen day
				if (t.deadline() > 0) ops.setField(model, n, "Field.deadline", t.deadline() + shift);
				if (!t.summary()) {
					if (t.taskType() != nt.getSchedulingType()) ops.setField(model, n, "Field.taskType", t.taskType());
					if (t.effortDriven() != nt.isEffortDriven()) ops.setField(model, n, "Field.effortDriven", t.effortDriven());
				}
			}
			for (Task t : src.tasks()) // progress last: it applies to the final duration
				if (!t.summary() && t.percent() > 0) ops.setField(model, made.get(t.uid()), "Field.percentComplete", t.percent());
			p.setFocus(focus);
			p.project().setGroupDirty(true);
		});
	}

	/** A constraint as the table would set it: the type, then its date (a phase may refuse some types). */
	private void constrain(NodeModel model, Node n, int type, long date) throws Exception {
		try {
			model.setFieldValue(com.projity.configuration.Configuration.getFieldFromId("Field.constraintType"), n, ops, Integer.valueOf(type), null,
					NodeModel.NORMAL);
			if (date > 0) ops.setField(model, n, "Field.constraintDate", date);
		} catch (com.projity.field.FieldParseException refused) {
			// a phase cannot have every constraint: it goes without, like in the desktop
		}
	}

	/** The file's link text with its row numbers changed to the new tasks' ones; links to other files are left out. */
	static List<String> remapped(String text, Map<Long, Long> newIds, boolean countOnly) {
		List<String> out = new ArrayList<>();
		if (text == null || text.isBlank()) return out;
		for (String part : text.split(";")) {
			Matcher m = LINK.matcher(part);
			if (!m.matches()) continue;
			if (countOnly) {
				out.add(part);
				continue;
			}
			Long to = newIds.get(Long.parseLong(m.group(1)));
			if (to != null) out.add(to + m.group(2).strip());
		}
		return out;
	}

	/** The names in a «Ana;Luis[50%]» text. */
	static List<String> names(String people) {
		List<String> out = new ArrayList<>();
		if (people == null || people.isBlank()) return out;
		for (String part : people.split(";")) {
			Matcher m = PERSON.matcher(part);
			if (m.matches() && !m.group(1).isBlank()) out.add(m.group(1).strip());
		}
		return out;
	}

	/** The file's people text with this plan's names, keeping each share; people the plan does not have are left out. */
	static String mapped(String people, Map<String, ResourceImpl> here) {
		List<String> out = new ArrayList<>();
		if (people == null || people.isBlank()) return "";
		for (String part : people.split(";")) {
			Matcher m = PERSON.matcher(part);
			if (!m.matches() || m.group(1).isBlank()) continue;
			ResourceImpl r = here.get(key(m.group(1)));
			if (r != null) out.add(r.getName() + (m.group(2) == null ? "" : m.group(2)));
		}
		return String.join(";", out);
	}

	private static Map<String, ResourceImpl> people(OpenProject p) {
		Map<String, ResourceImpl> out = new HashMap<>();
		for (ResourceImpl r : Mapper.resources(p.project())) if (r.getName() != null && !r.getName().isBlank()) out.putIfAbsent(key(r.getName()), r);
		return out;
	}

	/** Names match without case, accents or extra spaces. */
	static String key(String name) {
		String n = Normalizer.normalize(name.strip(), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
		return n.replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
	}

	private static String hoursText(double hours) {
		return BigDecimal.valueOf(Math.round(hours * 100) / 100d).stripTrailingZeros().toPlainString();
	}

	private static String blank(String s) {
		return s == null ? "" : s.strip();
	}
}
