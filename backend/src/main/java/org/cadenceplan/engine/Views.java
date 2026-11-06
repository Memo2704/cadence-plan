package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;

import com.projity.configuration.FieldDictionary;
import com.projity.datatype.Duration;
import com.projity.datatype.DurationFormat;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.grouping.core.transform.CommonTransformFactory;
import com.projity.grouping.core.transform.TransformList;
import com.projity.grouping.core.transform.filtering.NodeFilterFactory;
import com.projity.grouping.core.transform.grouping.NodeGroup;
import com.projity.grouping.core.transform.grouping.NodeGrouper;
import com.projity.pm.task.NormalTask;

/**
 * Task filters and groupings as the desktop Gantt offers them (view.xml: "Filters.user",
 * "Groupers.user"). The engine compiles those formulas with the Groovy 1.0 / ASM 2.2 it
 * bundles, which cannot generate classes on Java 8+ (VerifyError), so each formula is
 * transcribed here 1:1, calling the same engine methods. Names and options
 * (showEmptySummaries, showSummary) still come from the engine's definitions.
 * The web applies the result to its own rows; the model is never changed.
 */
public final class Views {
	/** view.xml formula → Java, same methods the Groovy text calls. */
	private static final Map<String, Predicate<NormalTask>> FILTERS = new LinkedHashMap<>();
	static {
		FILTERS.put("Filter.CompletedTasks", t -> t.getPercentComplete() == 1);
		FILTERS.put("Filter.CostOverbudgetTasks", t -> !t.isAssignment() && t.getCost() > t.getBaselineCost());
		FILTERS.put("Filter.CriticalTasks", NormalTask::isCritical);
		FILTERS.put("Filter.InProgressTasks", t -> t.getPercentComplete() > 0 && t.getPercentComplete() < 1);
		FILTERS.put("Filter.IncompleteTasks", t -> t.getPercentComplete() != 1);
		FILTERS.put("Filter.LateOrOverbudgetTasks",
				t -> !t.isAssignment() && (t.getEnd() > t.getBaselineFinish(0) || t.getCost() > t.getBaselineCost()));
		FILTERS.put("Filter.NormalTasks", NormalTask::isNormal);
		FILTERS.put("Filter.Milestones", NormalTask::isMilestone);
		FILTERS.put("Filter.SlippedTasks", t -> !t.isAssignment() && t.isSlipped());
		FILTERS.put("Filter.LateStarting", t -> !t.isAssignment() && t.isLateStarting());
		FILTERS.put("Filter.StartingWithinWeek", t -> !t.isAssignment() && t.isStartingWithinOneWeek());
		FILTERS.put("Filter.StartingWithinTwoWeeks", t -> !t.isAssignment() && t.isStartingWithinTwoWeeks());
		FILTERS.put("Filter.SummaryTasks", NormalTask::isSummary);
		FILTERS.put("Filter.Flag1", t -> t.getCustomFlag(0));
		FILTERS.put("Filter.Flag2", t -> t.getCustomFlag(1));
		FILTERS.put("Filter.Flag3", t -> t.getCustomFlag(2));
		FILTERS.put("Filter.TasksWithEstimatedDurations", t -> Duration.isEstimated(t.getDuration()));
		FILTERS.put("Filter.UnstartedTasks", t -> t.getPercentComplete() == 0);
	}

	/** One grouping level: the sorter's compare and groupNameFormula. */
	private record Level(Comparator<NormalTask> order, Function<NormalTask, String> name) {
	}

	private static final Map<String, Level> SORTERS = Map.of(
			// complete2 && !complete1 → -1: incomplete first
			"Sorter.CompleteIncomplete", new Level(Comparator.comparing((NormalTask t) -> t.getPercentComplete() == 1),
					t -> t.getPercentComplete() == 1 ? "Completas" : "Incompletas"),
			"Sorter.Critical", new Level(Comparator.comparing((NormalTask t) -> !t.isCritical()),
					t -> t.isCritical() ? "Críticas" : "No críticas"),
			// longest first; name: getGroupName("Field.duration", DurationFormat.format(duration))
			"Sorter.Duration", new Level(Comparator.comparingLong((NormalTask t) -> Duration.millis(t.getDuration())).reversed(),
					t -> fieldName("Field.duration") + ": " + DurationFormat.format(t.getDuration())),
			"Sorter.ResourceNames", new Level(Comparator.comparing((NormalTask t) -> nz(t.getResourceNames())),
					t -> nz(t.getResourceNames()).isEmpty() ? "Sin recursos" : t.getResourceNames()));

	private final Engine engine;

	public Views(Engine engine) {
		this.engine = engine;
	}

	public Dto.ViewOptions options() {
		return engine.call(() -> {
			List<Dto.Option> filters = new ArrayList<>();
			for (Object o : TransformList.getInstance("user_filters").getFactories())
				if (o instanceof NodeFilterFactory f && FILTERS.containsKey(f.getId())) filters.add(new Dto.Option(f.getId(), name(f)));
			List<Dto.Option> groupers = new ArrayList<>();
			for (Object o : TransformList.getInstance("user_groupers").getFactories())
				if (o instanceof NodeGrouper g && levels(g) != null) groupers.add(new Dto.Option(g.getId(), name(g)));
			return new Dto.ViewOptions(filters, groupers);
		});
	}

	public Dto.ViewResult evaluate(String id, String filterId, String grouperId) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getTaskOutline();
			List<NormalTask> tasks = new ArrayList<>();
			for (java.util.Iterator<?> i = model.iterator(); i.hasNext();)
				if (((Node) i.next()).getImpl() instanceof NormalTask t) tasks.add(t);

			Dto.FilterResult filter = null;
			if (filterId != null && !filterId.isBlank() && !"Filter.None".equals(filterId)) {
				Predicate<NormalTask> test = FILTERS.get(filterId);
				NodeFilterFactory f = factory("user_filters", filterId, NodeFilterFactory.class);
				if (test == null) throw new EngineException("Filtro no disponible en la web: " + filterId);
				List<Long> matches = new ArrayList<>();
				for (NormalTask t : tasks) if (safe(test, t)) matches.add(t.getUniqueId());
				filter = new Dto.FilterResult(filterId, matches, f.isShowEmptySummaries());
			}

			List<Dto.Group> groups = null;
			if (grouperId != null && !grouperId.isBlank() && !"Grouper.None".equals(grouperId)) {
				NodeGrouper g = factory("user_groupers", grouperId, NodeGrouper.class);
				List<Level> levels = levels(g);
				if (levels == null) throw new EngineException("Agrupación no disponible en la web: " + grouperId);
				// showSummary="false": grouped views list work items, not summaries
				List<NormalTask> items = new ArrayList<>();
				for (NormalTask t : tasks) if (g.isShowSummary() || !t.isWbsParent()) items.add(t);
				Comparator<NormalTask> order = (a, b) -> 0;
				for (Level l : levels) order = order.thenComparing(l.order());
				items.sort(order); // stable: WBS order inside each group
				Map<List<String>, List<Long>> byPath = new LinkedHashMap<>();
				for (NormalTask t : items) {
					List<String> path = new ArrayList<>();
					for (Level l : levels) path.add(l.name().apply(t));
					byPath.computeIfAbsent(path, k -> new ArrayList<>()).add(t.getUniqueId());
				}
				groups = new ArrayList<>();
				for (Map.Entry<List<String>, List<Long>> e : byPath.entrySet()) groups.add(new Dto.Group(e.getKey(), e.getValue()));
			}
			return new Dto.ViewResult(filter, groups);
		});
	}

	/** The grouper's levels, or null if one of its sorters is not a task sorter we transcribed. */
	private static List<Level> levels(NodeGrouper g) {
		List<Level> out = new ArrayList<>();
		for (Object o : g.getGroups()) {
			Level l = SORTERS.get(((NodeGroup) o).getSorterId());
			if (l == null) return null;
			out.add(l);
		}
		return out.isEmpty() ? null : out;
	}

	private static boolean safe(Predicate<NormalTask> test, NormalTask t) {
		try {
			return test.test(t);
		} catch (RuntimeException e) {
			return false;
		}
	}

	private static <T extends CommonTransformFactory> T factory(String list, String id, Class<T> type) {
		TransformList l = TransformList.getInstance(list);
		CommonTransformFactory f = l == null ? null : l.getFactory(id);
		if (!type.isInstance(f)) throw new EngineException.NotFound("No existe " + id);
		return type.cast(f);
	}

	private static String name(CommonTransformFactory f) {
		String n = f.getName();
		return n == null || n.isBlank() ? f.getId() : n;
	}

	private static String fieldName(String fieldId) {
		return FieldDictionary.getInstance().getFieldFromId(fieldId).getName();
	}

	private static String nz(String s) {
		return s == null ? "" : s;
	}
}
