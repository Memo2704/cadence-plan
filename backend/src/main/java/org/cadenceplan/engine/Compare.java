package org.cadenceplan.engine;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import com.projity.pm.task.NormalTask;

/**
 * Compare (D-50): the open plan against what it was. Against its saved file ("what changed since
 * I last saved"), its baseline, another plan file (an earlier copy) or, for a scenario, the plan it
 * was copied from (Scenarios). The engine renumbers task ids when it reads a file, so tasks are
 * matched by name (the nth task with a name matches the nth one): a renamed task shows as removed
 * and added. Nothing is changed in the open plan.
 */
public final class Compare {
	private static final double HOUR = 3_600_000d;

	private final Engine engine;
	private final Scenarios scenarios;
	private final Leveling leveling;

	public Compare(Engine engine, Scenarios scenarios, Leveling leveling) {
		this.engine = engine;
		this.scenarios = scenarios;
		this.leveling = leveling;
	}

	/** against: scenario | saved | baseline | file (with {@code file}, a plan in the projects folder) */
	public Dto.Comparison compare(String id, String against, Path file) {
		return switch (against == null ? "scenario" : against) {
			case "scenario" -> scenarios.compare(id);
			case "saved" -> engine.call(() -> {
				Path saved = engine.find(id).file();
				if (saved == null || !Files.isRegularFile(saved))
					throw new EngineException("This plan has not been saved yet: there is no saved version to compare with");
				return withFile(id, saved, "saved");
			});
			case "file" -> {
				if (file == null || !Files.isRegularFile(file)) throw new EngineException("Choose a plan file to compare with");
				yield engine.call(() -> withFile(id, file, "file"));
			}
			case "baseline" -> baseline(id);
			default -> throw new EngineException("Unknown comparison: " + against);
		};
	}

	private Dto.Comparison withFile(String id, Path file, String kind) throws Exception {
		OpenProject current = engine.find(id);
		Dto.Snapshot now = Mapper.snapshot(current);
		Set<String> overNow = overallocated(id);
		long savedAt = Files.getLastModifiedTime(file).toMillis();
		OpenProject before = engine.openAside(file);
		try {
			Dto.Snapshot then = Mapper.snapshot(before);
			Set<String> overThen = overallocated(before.id());
			String label = "saved".equals(kind) ? "Last saved version" : file.getFileName().toString();
			return diff(kind, label, savedAt, current, then, now, overThen, overNow);
		} finally {
			engine.close(before);
		}
	}

	/** Tasks matched by name: the nth task called X then is the nth task called X now. */
	private static Dto.Comparison diff(String kind, String baseName, Long baseTime, OpenProject current, Dto.Snapshot then,
			Dto.Snapshot now, Set<String> overThen, Set<String> overNow) {
		Map<String, Dto.Task> before = new HashMap<>();
		Map<String, Integer> seen = new HashMap<>();
		for (Dto.Task t : then.tasks()) before.put(key(t, seen), t);
		seen.clear();
		Set<Long> matched = new HashSet<>();
		List<Dto.TaskDelta> deltas = new ArrayList<>();
		for (Dto.Task t : now.tasks()) {
			Dto.Task b = before.get(key(t, seen));
			if (b == null) {
				deltas.add(new Dto.TaskDelta(t.uid(), null, t.id(), t.name(), t.summary(), null, null, t.start(), t.finish(), null,
						t.resourceNames(), "added", null, t.percentComplete()));
				continue;
			}
			matched.add(b.uid());
			boolean same = b.start() == t.start() && b.finish() == t.finish()
					&& Objects.equals(blank(b.resourceNames()), blank(t.resourceNames()))
					&& Math.abs(b.percentComplete() - t.percentComplete()) < 0.005;
			deltas.add(new Dto.TaskDelta(t.uid(), b.uid(), t.id(), t.name(), t.summary(), b.start(), b.finish(), t.start(), t.finish(),
					b.resourceNames(), t.resourceNames(), same ? "same" : "changed", b.percentComplete(), t.percentComplete()));
		}
		for (Dto.Task b : then.tasks())
			if (!matched.contains(b.uid()))
				deltas.add(new Dto.TaskDelta(null, b.uid(), b.id(), b.name(), b.summary(), b.start(), b.finish(), null, null,
						b.resourceNames(), null, "removed", b.percentComplete(), null));
		return new Dto.Comparison(null, baseName, current.id(), current.project().getName(), Scenarios.totals(then),
				Scenarios.totals(now), deltas, people(then, now, overThen, overNow), kind, baseTime);
	}

	/** The plan against its baseline: baseline dates, cost and work; tasks without one were added after it. */
	private Dto.Comparison baseline(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Dto.Snapshot now = Mapper.snapshot(p);
			// the snapshot shows a task's own dates as its baseline when it has none: ask the engine
			Set<Long> withBaseline = new HashSet<>();
			for (java.util.Iterator<?> it = p.project().getTaskOutlineIterator(); it.hasNext();)
				if (it.next() instanceof NormalTask t && t.getBaselineFinishOrZero() > 0) withBaseline.add(t.getUniqueId());
			long start = Long.MAX_VALUE, finish = Long.MIN_VALUE;
			int counted = 0;
			List<Dto.TaskDelta> deltas = new ArrayList<>();
			for (Dto.Task t : now.tasks()) {
				if (!withBaseline.contains(t.uid()) || t.baselineStart() == null || t.baselineFinish() == null) {
					deltas.add(new Dto.TaskDelta(t.uid(), null, t.id(), t.name(), t.summary(), null, null, t.start(), t.finish(), null,
							t.resourceNames(), "added", null, t.percentComplete()));
					continue;
				}
				start = Math.min(start, t.baselineStart());
				finish = Math.max(finish, t.baselineFinish());
				if (!t.summary()) counted++;
				boolean same = t.baselineStart().longValue() == t.start() && t.baselineFinish().longValue() == t.finish();
				deltas.add(new Dto.TaskDelta(t.uid(), t.uid(), t.id(), t.name(), t.summary(), t.baselineStart(), t.baselineFinish(),
						t.start(), t.finish(), t.resourceNames(), t.resourceNames(), same ? "same" : "changed", null, t.percentComplete()));
			}
			if (counted == 0) throw new EngineException("This plan has no baseline yet: save the plan as baseline to compare with it");
			double cost = 0, work = 0;
			for (java.util.Iterator<?> it = p.project().getTaskOutlineIterator(); it.hasNext();)
				if (it.next() instanceof NormalTask t && !t.isWbsParent()) {
					cost += t.getBaselineCost(0, 0, Long.MAX_VALUE);
					work += t.getBaselineWork(0, 0, Long.MAX_VALUE) / HOUR;
				}
			Dto.Totals base = new Dto.Totals(start, finish, cost, work, counted);
			List<Dto.ResourceDelta> res = new ArrayList<>();
			Set<String> over = overallocated(id);
			for (Dto.Resource r : now.resources())
				res.add(new Dto.ResourceDelta(r.name(), r.workHours(), r.workHours(), false, over.contains(r.name()), true, true));
			return new Dto.Comparison(null, "Baseline", p.id(), p.project().getName(), base, Scenarios.totals(now), deltas, res,
					"baseline", null);
		});
	}

	private static List<Dto.ResourceDelta> people(Dto.Snapshot then, Dto.Snapshot now, Set<String> overThen, Set<String> overNow) {
		Map<String, double[]> work = new LinkedHashMap<>();
		Set<String> inThen = new HashSet<>(), inNow = new HashSet<>();
		for (Dto.Resource r : then.resources()) {
			work.computeIfAbsent(r.name(), k -> new double[2])[0] = r.workHours();
			inThen.add(r.name());
		}
		for (Dto.Resource r : now.resources()) {
			work.computeIfAbsent(r.name(), k -> new double[2])[1] = r.workHours();
			inNow.add(r.name());
		}
		List<Dto.ResourceDelta> out = new ArrayList<>();
		for (Map.Entry<String, double[]> e : work.entrySet())
			out.add(new Dto.ResourceDelta(e.getKey(), e.getValue()[0], e.getValue()[1], overThen.contains(e.getKey()),
					overNow.contains(e.getKey()), inThen.contains(e.getKey()), inNow.contains(e.getKey())));
		return out;
	}

	private Set<String> overallocated(String id) {
		Set<String> out = new HashSet<>();
		for (Dto.ResourceOverload r : leveling.overallocations(id).resources()) out.add(r.name());
		return out;
	}

	private static String key(Dto.Task t, Map<String, Integer> seen) {
		int n = seen.merge(t.name(), 1, Integer::sum);
		return t.name() + "\u0000" + n;
	}

	private static String blank(String s) {
		return s == null ? "" : s;
	}
}
