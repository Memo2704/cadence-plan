/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.projity.grouping.core.Node;
import com.projity.pm.assignment.Assignment;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;

/**
 * "What if" copies of a plan. A scenario is a second open project, written and read back
 * through the engine's own .pod importer, so it schedules exactly like the original. Each
 * copied task and resource remembers its counterpart in the base plan (the importer
 * renumbers unique ids), which lets the web compare both plans and, if the user likes the
 * scenario, adopt it as the plan (it takes the base's name and file; the base is closed).
 */
public final class Scenarios {

	/** baseUid*: scenario uid -> base uid, for the tasks and resources that came from the base */
	record Link(String baseId, String baseName, Map<Long, Long> baseUidOfTask, Map<Long, Long> baseUidOfResource) {
	}

	private final Engine engine;
	private final Ops ops;
	private final Leveling leveling;

	public Scenarios(Engine engine, Ops ops, Leveling leveling) {
		this.engine = engine;
		this.ops = ops;
		this.leveling = leveling;
	}

	/**
	 * Copies {@code baseId} into a new scenario, applies resource changes (capacity, reassigning
	 * or removing a resource) as one undoable step and optionally levels it. Answers with the
	 * scenario's snapshot.
	 */
	public Dto.Snapshot create(String baseId, String name, List<Dto.ResourceChange> changes, boolean level) {
		String id = copy(baseId, name);
		if (changes != null && !changes.isEmpty()) applyResourceChanges(id, changes);
		Dto.Snapshot s = level ? leveling.level(id, null) : ops.snapshot(id);
		return s;
	}

	/** Copies a plan as a scenario and returns the new project's id (no changes applied). */
	public String copy(String baseId, String name) {
		return engine.call(() -> {
			OpenProject base = engine.find(baseId);
			String baseName = base.project().getName();
			String wanted = name == null || name.isBlank() ? baseName + " · escenario" : name.trim();
			String scenarioName = engine.uniqueName(wanted);
			Path tmp = Files.createTempFile("cadence-scenario-", ".pod");
			try {
				// the engine identifies open projects by name, so the copy is written under its new name
				base.project().setName(scenarioName);
				try {
					engine.write(base, tmp);
				} finally {
					base.project().setName(baseName);
				}
				OpenProject copy = engine.openDetached(tmp);
				copy.setScenario(new Link(baseId, baseName, pair(taskOrder(base), taskOrder(copy)),
						pair(resourceOrder(base), resourceOrder(copy))));
				copy.touch(); // a scenario exists only in memory until the user saves it
				return copy.id();
			} finally {
				Files.deleteIfExists(tmp);
			}
		});
	}

	private void applyResourceChanges(String id, List<Dto.ResourceChange> changes) {
		ops.mutate(id, "Scenario changes", p -> {
			Link link = link(p);
			Map<Long, Long> scenarioUidOfBase = invert(link.baseUidOfResource());
			for (Dto.ResourceChange c : changes) {
				ResourceImpl r = resource(p, scenarioUidOfBase, c.resourceUid());
				if (c.maxUnits() != null && !c.maxUnits().isBlank())
					setResourceField(p, r, "Field.maximumUnits", c.maxUnits());
				ResourceImpl target = c.reassignTo() == null ? null : resource(p, scenarioUidOfBase, c.reassignTo());
				if (target == r) throw new EngineException("A person's tasks cannot be handed to that same person");
				if (target != null || c.remove()) reassign(p, r, target);
			}
			for (Dto.ResourceChange c : changes)
				if (c.remove()) {
					ResourceImpl r = resource(p, scenarioUidOfBase, c.resourceUid());
					var model = p.project().getResourcePool().getResourceOutline();
					model.remove(Ops.resourceNode(p.project(), r.getUniqueId()), com.projity.grouping.core.model.NodeModel.NORMAL);
				}
			p.project().setGroupDirty(true);
		});
	}

	/**
	 * Gives every task of {@code from} to {@code to} (or just drops it when {@code to} is null) by
	 * rewriting the task's "Resource Names" text, the same column a user would edit.
	 */
	private void reassign(OpenProject p, ResourceImpl from, ResourceImpl to) throws Exception {
		List<NormalTask> tasks = new ArrayList<>();
		for (Object o : from.getAssignments())
			if (o instanceof Assignment a && a.getTask() instanceof NormalTask t && !tasks.contains(t)) tasks.add(t);
		for (NormalTask t : tasks) {
			Map<String, Double> names = new LinkedHashMap<>();
			for (Object o : t.getAssignments())
				if (o instanceof Assignment a && !a.isDefault() && a.getResource() instanceof ResourceImpl r) {
					ResourceImpl who = r == from ? to : r;
					if (who != null) names.merge(who.getName(), a.getUnits(), Math::max);
				}
			StringBuilder text = new StringBuilder();
			for (Map.Entry<String, Double> e : names.entrySet()) {
				if (text.length() > 0) text.append(';');
				text.append(e.getKey());
				long pct = Math.round(e.getValue() * 100);
				if (pct != 100) text.append('[').append(pct).append("%]");
			}
			Node n = Ops.taskNode(p.project(), t.getUniqueId());
			ops.setField(p.project().getTaskOutline(), n, "Field.resourceNames", text.toString());
		}
	}

	private void setResourceField(OpenProject p, ResourceImpl r, String fieldId, String value) throws Exception {
		Node n = Ops.resourceNode(p.project(), r.getUniqueId());
		ops.setField(p.project().getResourcePool().getResourceOutline(), n, fieldId, value);
	}

	/** Compares a scenario with the plan it was copied from. */
	public Dto.Comparison compare(String scenarioId) {
		return engine.call(() -> {
			OpenProject sc = engine.find(scenarioId);
			Link link = link(sc);
			OpenProject base;
			try {
				base = engine.find(link.baseId());
			} catch (EngineException.NotFound e) {
				throw new EngineException("The base plan («" + link.baseName() + "») is no longer open");
			}
			Dto.Snapshot b = Mapper.snapshot(base), s = Mapper.snapshot(sc);
			Map<Long, Dto.Task> baseTasks = new HashMap<>();
			for (Dto.Task t : b.tasks()) baseTasks.put(t.uid(), t);
			Set<Long> matched = new HashSet<>();
			List<Dto.TaskDelta> deltas = new ArrayList<>();
			for (Dto.Task t : s.tasks()) {
				Long buid = link.baseUidOfTask().get(t.uid());
				Dto.Task bt = buid == null ? null : baseTasks.get(buid);
				if (bt == null) {
					deltas.add(new Dto.TaskDelta(t.uid(), null, t.id(), t.name(), t.summary(), null, null, t.start(), t.finish(),
							null, t.resourceNames(), "added", null, t.percentComplete()));
					continue;
				}
				matched.add(bt.uid());
				boolean same = bt.start() == t.start() && bt.finish() == t.finish() && bt.name().equals(t.name())
						&& java.util.Objects.equals(bt.resourceNames(), t.resourceNames());
				deltas.add(new Dto.TaskDelta(t.uid(), bt.uid(), t.id(), t.name(), t.summary(), bt.start(), bt.finish(), t.start(),
						t.finish(), bt.resourceNames(), t.resourceNames(), same ? "same" : "changed", bt.percentComplete(), t.percentComplete()));
			}
			for (Dto.Task bt : b.tasks())
				if (!matched.contains(bt.uid()))
					deltas.add(new Dto.TaskDelta(null, bt.uid(), bt.id(), bt.name(), bt.summary(), bt.start(), bt.finish(), null, null,
							bt.resourceNames(), null, "removed", bt.percentComplete(), null));

			Set<String> overBase = overallocatedNames(base.id()), overSc = overallocatedNames(sc.id());
			Map<String, double[]> work = new LinkedHashMap<>();
			Set<String> inBase = new HashSet<>(), inSc = new HashSet<>();
			for (Dto.Resource r : b.resources()) {
				work.computeIfAbsent(r.name(), k -> new double[2])[0] = r.workHours();
				inBase.add(r.name());
			}
			for (Dto.Resource r : s.resources()) {
				work.computeIfAbsent(r.name(), k -> new double[2])[1] = r.workHours();
				inSc.add(r.name());
			}
			List<Dto.ResourceDelta> res = new ArrayList<>();
			for (Map.Entry<String, double[]> e : work.entrySet())
				res.add(new Dto.ResourceDelta(e.getKey(), e.getValue()[0], e.getValue()[1], overBase.contains(e.getKey()),
						overSc.contains(e.getKey()), inBase.contains(e.getKey()), inSc.contains(e.getKey())));
			return new Dto.Comparison(base.id(), base.project().getName(), sc.id(), sc.project().getName(), totals(b), totals(s),
					deltas, res, "scenario", null);
		});
	}

	/**
	 * Makes the scenario the plan: it takes the base's name and file and the base is closed
	 * (its unsaved changes are dropped: the scenario already contains everything it had when
	 * copied, plus the scenario's own changes). The result counts as unsaved.
	 */
	public Dto.Snapshot adopt(String scenarioId) {
		return engine.call(() -> {
			OpenProject sc = engine.find(scenarioId);
			Link link = link(sc);
			OpenProject base = engine.find(link.baseId());
			Path file = base.file();
			String name = base.project().getName();
			for (OpenProject o : engine.list()) // other scenarios of the same base now compare against this one
				if (o != sc && o.scenario() != null && o.scenario().baseId().equals(base.id())) o.setScenario(null);
			engine.close(base);
			sc.project().setName(name);
			sc.setFile(file);
			sc.setScenario(null);
			sc.touch();
			return Mapper.snapshot(sc);
		});
	}

	private Set<String> overallocatedNames(String id) {
		Set<String> out = new HashSet<>();
		for (Dto.ResourceOverload r : leveling.overallocations(id).resources()) out.add(r.name());
		return out;
	}

	static Dto.Totals totals(Dto.Snapshot s) {
		double cost = 0, work = 0;
		int n = 0;
		for (Dto.Task t : s.tasks())
			if (t.parentUid() == null) { // roll-ups already include children
				cost += t.cost();
				work += t.workHours();
			}
		for (Dto.Task t : s.tasks()) if (!t.summary()) n++;
		return new Dto.Totals(s.project().start(), s.project().finish(), cost, work, n);
	}

	private static Link link(OpenProject p) {
		if (p.scenario() == null) throw new EngineException("«" + p.project().getName() + "» is not a scenario");
		return p.scenario();
	}

	private static ResourceImpl resource(OpenProject p, Map<Long, Long> scenarioUidOfBase, long baseUid) {
		Long uid = scenarioUidOfBase.get(baseUid);
		if (uid == null) throw new EngineException.NotFound("Person not found: " + baseUid);
		return (ResourceImpl) Ops.resourceNode(p.project(), uid).getImpl();
	}

	private static List<Long> taskOrder(OpenProject p) {
		List<Long> out = new ArrayList<>();
		for (Iterator<?> i = p.project().getTaskOutline().iterator(); i.hasNext();)
			if (((Node) i.next()).getImpl() instanceof NormalTask t) out.add(t.getUniqueId());
		return out;
	}

	private static List<Long> resourceOrder(OpenProject p) {
		List<Long> out = new ArrayList<>();
		for (ResourceImpl r : Mapper.resources(p.project())) out.add(r.getUniqueId());
		return out;
	}

	/** The importer keeps the outline order, so the n-th task of the copy is the n-th of the base. */
	private static Map<Long, Long> pair(List<Long> base, List<Long> copy) {
		if (base.size() != copy.size())
			throw new EngineException("The scenario copy does not match the plan (" + base.size() + " / " + copy.size() + ")");
		Map<Long, Long> out = new HashMap<>();
		for (int i = 0; i < base.size(); i++) out.put(copy.get(i), base.get(i));
		return out;
	}

	private static Map<Long, Long> invert(Map<Long, Long> m) {
		Map<Long, Long> out = new HashMap<>();
		for (Map.Entry<Long, Long> e : m.entrySet()) out.put(e.getValue(), e.getKey());
		return out;
	}

}
