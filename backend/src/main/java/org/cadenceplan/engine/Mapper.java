package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import com.projity.configuration.Configuration;
import com.projity.datatype.Duration;
import com.projity.field.Field;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.options.CalendarOption;
import com.projity.pm.assignment.Assignment;
import com.projity.pm.calendar.WorkCalendar;
import com.projity.pm.dependency.Dependency;
import com.projity.pm.dependency.DependencyType;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.resource.ResourceType;
import com.projity.pm.task.NormalTask;
import com.projity.pm.task.Project;

/** Read-only projection of the engine model into {@link Dto} records. Callers hold the engine lock. */
final class Mapper {
	private static final double HOUR = 3_600_000d;

	private Mapper() {
	}

	static Dto.Snapshot snapshot(OpenProject op) {
		Project p = op.project();
		List<Dto.Task> tasks = new ArrayList<>();
		List<Dto.Assignment> assignments = new ArrayList<>();
		NodeModel model = p.getTaskOutline();
		walk(model, (Node) model.getRoot(), null, 0, tasks, assignments);
		List<Dto.Resource> resources = new ArrayList<>();
		for (ResourceImpl r : resources(p)) resources.add(resource(r));
		List<Dto.Message> messages = new ArrayList<>(op.takeNotes());
		messages.addAll(Engine.get().drainMessages());
		return new Dto.Snapshot(info(op), tasks, resources, assignments, messages, op.takeFocus());
	}

	static Dto.ProjectInfo info(OpenProject op) {
		Project p = op.project();
		return new Dto.ProjectInfo(op.id(), p.getName(), op.file() == null ? null : op.file().getFileName().toString(),
				p.getStart(), p.getEnd(), op.dirty(), CalendarOption.getInstance().getHoursPerDay(),
				p.getManager(), p.getNotes(), op.journal().undoLabel(), op.journal().redoLabel(), date(p.getStatusDate()),
				op.scenario() == null ? null : op.scenario().baseId(), op.scenario() == null ? null : op.scenario().baseName());
	}

	private static void walk(NodeModel model, Node parent, Long parentUid, int level, List<Dto.Task> out,
			List<Dto.Assignment> assignments) {
		Collection<?> children = model.getChildren(parent);
		if (children == null) return;
		for (Object o : children) {
			Node n = (Node) o;
			if (!(n.getImpl() instanceof NormalTask t)) continue; // void rows, subproject placeholders
			Dto.Task dto = task(t, parentUid, level);
			if (dto.summary()) // rolled up like the desktop grid does (Field.getValue on the node)
				dto = withRollup(dto, number("Field.cost", n, model), hours("Field.work", n, model));
			out.add(dto);
			for (Object a : t.getAssignments()) {
				Assignment as = (Assignment) a;
				if (as.getResource() instanceof ResourceImpl r && !as.isDefault())
					assignments.add(new Dto.Assignment(t.getUniqueId(), r.getUniqueId(), as.getUnits(),
							as.getWork(null) / HOUR, as.getCost()));
			}
			walk(model, n, t.getUniqueId(), level + 1, out, assignments);
		}
	}

	static Dto.Task task(NormalTask t, Long parentUid, int level) {
		List<Dto.Link> preds = new ArrayList<>();
		for (Object o : t.getPredecessorList()) {
			Dependency d = (Dependency) o;
			if (d.getPredecessor() instanceof NormalTask pt)
				preds.add(new Dto.Link(pt.getUniqueId(), linkType(d.getDependencyType()), d.getLag(),
						Duration.millis(d.getLag()) == 0 ? null : com.projity.datatype.DurationFormat.format(d.getLag())));
		}
		return new Dto.Task(t.getUniqueId(), t.getId(), parentUid, level, t.getWbs(), t.getName(),
				t.getStart(), t.getEnd(), t.getDuration(), text("Field.duration", t), t.getPercentComplete(),
				t.isMilestone(), t.isWbsParent(), t.isCritical(), text("Field.predecessors", t), preds,
				t.getResourceNames(), t.getCost(), t.getWork() / HOUR, date(t.getBaselineStart()),
				date(t.getBaselineFinish()), date(t.getActualStart()), date(t.getActualFinish()),
				text("Field.constraintType", t), t.getNotes(), taskCalendar(t), Duration.millis(t.getLevelingDelay()),
				text("Field.levelingDelay", t), t.getSchedulingType(), t.isEffortDriven(),
				t.getDeadline() == 0 ? null : t.getDeadline(), Duration.millis(t.getTotalSlack()), t.getConstraintType());
	}

	private static Dto.Task withRollup(Dto.Task t, Double cost, Double work) {
		return new Dto.Task(t.uid(), t.id(), t.parentUid(), t.level(), t.wbs(), t.name(), t.start(), t.finish(),
				t.duration(), t.durationText(), t.percentComplete(), t.milestone(), t.summary(), t.critical(),
				t.predecessorsText(), t.predecessors(), t.resourceNames(), cost == null ? t.cost() : cost,
				work == null ? t.workHours() : work, t.baselineStart(), t.baselineFinish(), t.actualStart(),
				t.actualFinish(), t.constraintText(), t.notes(), t.calendarName(), t.levelingDelay(), t.levelingDelayText(),
				t.taskType(), t.effortDriven(), t.deadline(), t.totalSlack(), t.constraintType());
	}

	private static Double number(String fieldId, Node n, NodeModel model) {
		Object v = Configuration.getFieldFromId(fieldId).getValue(n, model, null);
		return v instanceof Number num ? num.doubleValue() : null;
	}

	private static Double hours(String fieldId, Node n, NodeModel model) {
		Object v = Configuration.getFieldFromId(fieldId).getValue(n, model, null);
		return v instanceof Duration d ? Duration.millis(d.getEncodedMillis()) / HOUR : null;
	}

	/** The task's own calendar, or null when it follows the project/resources (Field.taskCalendar). */
	private static String taskCalendar(NormalTask t) {
		String s = text("Field.taskCalendar", t);
		return s == null || s.isBlank() ? null : s;
	}

	static Dto.Resource resource(ResourceImpl r) {
		return new Dto.Resource(r.getUniqueId(), r.getId(), r.getName(), r.getInitials(),
				r.getResourceType() == ResourceType.MATERIAL ? "material" : "work", r.getGroup(), r.getEmailAddress(),
				r.getMaximumUnits(), text("Field.standardRate", r), text("Field.costPerUse", r),
				r.getWork(null) / HOUR, r.getCost(null));
	}

	/** Load per bucket from the engine's own time-distributed work; capacity from the resource calendar. */
	static Dto.Histogram histogram(ResourceImpl r, long start, long end, long step) {
		List<Dto.Bucket> buckets = new ArrayList<>();
		WorkCalendar cal = r.getEffectiveWorkCalendar();
		for (long s = start; s < end; s += step) {
			long e = Math.min(end, s + step);
			double capacity = cal == null ? 0 : cal.compare(e, s, false) * r.getMaximumUnits() / HOUR;
			buckets.add(new Dto.Bucket(s, e, r.work(s, e) / HOUR, capacity));
		}
		return new Dto.Histogram(r.getUniqueId(), r.getName(), buckets);
	}

	@SuppressWarnings("unchecked")
	static List<ResourceImpl> resources(Project p) {
		List<ResourceImpl> out = new ArrayList<>();
		NodeModel model = p.getResourcePool().getResourceOutline();
		collectResources(model, (Node) model.getRoot(), out);
		return out;
	}

	private static void collectResources(NodeModel model, Node n, List<ResourceImpl> out) {
		if (n.getImpl() instanceof ResourceImpl r && !r.isDefault()) out.add(r);
		Collection<?> children = model.getChildren(n);
		if (children != null) for (Object c : children) collectResources(model, (Node) c, out);
	}

	static String text(String fieldId, Object impl) {
		Field f = Configuration.getFieldFromId(fieldId);
		if (f == null) return null;
		try {
			return f.getText(impl, null);
		} catch (RuntimeException e) {
			return null;
		}
	}

	static String dateText(long t) {
		return java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneOffset.UTC).toLocalDate()
				.format(java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy"));
	}

	private static Long date(long v) {
		return v <= 0 || v == Long.MAX_VALUE ? null : v;
	}

	private static String linkType(int type) {
		switch (type) {
		case DependencyType.FF: return "FF";
		case DependencyType.SF: return "SF";
		case DependencyType.SS: return "SS";
		default: return "FS";
		}
	}
}
