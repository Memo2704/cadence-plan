package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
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
 * Manual resource leveling with what the engine provides: it schedules each task's
 * "leveling delay" (TaskSchedule adds it to the early start) and distributes work over
 * time per assignment. The original application has no automatic leveling (its dialog is
 * commented out in DocumentFrame.doLevelResourcesDialog), so none is invented here.
 *
 * Overallocation is reported per day, like the desktop resource usage view: a resource's
 * scheduled work (ResourceImpl.work) above its calendar capacity × max units.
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
				List<Dto.OverloadPeriod> periods = new ArrayList<>();
				Set<Long> rTasks = new LinkedHashSet<>();
				Dto.OverloadPeriod open = null;
				for (long d = start; d < end; d += DAY) {
					double work = r.work(d, d + DAY) / HOUR;
					double cap = cal == null ? 0 : cal.compare(d + DAY, d, false) * r.getMaximumUnits() / HOUR;
					if (work > cap + EPS) {
						open = open == null ? new Dto.OverloadPeriod(d, d, work, cap)
								: new Dto.OverloadPeriod(open.start(), d, Math.max(open.peakHours(), work), Math.min(open.capacityHours(), cap));
						for (Object o : r.getAssignments())
							if (o instanceof Assignment a && a.getTask() instanceof NormalTask t && a.work(d, d + DAY) > 0) rTasks.add(t.getUniqueId());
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
}
