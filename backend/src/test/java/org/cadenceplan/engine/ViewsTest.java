package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import org.junit.After;
import org.junit.Test;

/** Engine-defined filters and groupings (view.xml) evaluated against a real project. */
public class ViewsTest {
	private static final Path SAMPLES = Paths.get(System.getProperty("cadence.root", "..")).resolve("openproj_build/resources/samples");
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Views views = new Views(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void optionsComeFromTheEngineDefinitions() {
		Dto.ViewOptions o = views.options();
		assertTrue(o.filters().size() >= 15);
		assertTrue(o.filters().stream().anyMatch(f -> f.id().equals("Filter.CriticalTasks") && !f.name().equals(f.id())));
		assertTrue(o.groupers().stream().anyMatch(g -> g.id().equals("Grouper.CriticalThenDuration")));
		assertFalse("needs a server login", o.filters().stream().anyMatch(f -> f.id().equals("Filter.MyTasks")));
	}

	@Test
	public void filtersAgreeWithTheScheduledFlags() {
		String id = engine.open(SAMPLES.resolve("New Product.pod")).id();
		Dto.Snapshot s = ops.snapshot(id);
		assertEquals(uids(s, t -> t.critical()), matches(id, "Filter.CriticalTasks"));
		assertEquals(uids(s, t -> t.milestone()), matches(id, "Filter.Milestones"));
		assertEquals(uids(s, t -> t.summary()), matches(id, "Filter.SummaryTasks"));
		assertEquals(uids(s, t -> t.percentComplete() < 1), matches(id, "Filter.IncompleteTasks"));
		assertFalse(matches(id, "Filter.Milestones").isEmpty());
		assertTrue(views.evaluate(id, "Filter.SummaryTasks", null).filter().showEmptySummaries());
		assertFalse(views.evaluate(id, "Filter.CriticalTasks", null).filter().showEmptySummaries());
	}

	@Test
	public void groupingsPartitionTheWorkTasks() {
		String id = engine.open(SAMPLES.resolve("Commercial construction project plan.pod")).id();
		Dto.Snapshot s = ops.snapshot(id);
		Set<Long> work = uids(s, t -> !t.summary());
		for (String g : List.of("Grouper.Critical", "Grouper.Duration", "Grouper.CriticalThenDuration", "Grouper.ResourceNames",
				"Grouper.CompleteIncomplete")) {
			List<Dto.Group> groups = views.evaluate(id, null, g).groups();
			Set<Long> seen = new HashSet<>();
			for (Dto.Group gr : groups) for (Long u : gr.taskUids()) assertTrue(g + " lists a task twice", seen.add(u));
			assertEquals(g, work, seen);
		}
		List<Dto.Group> critical = views.evaluate(id, null, "Grouper.Critical").groups();
		assertEquals("critical first", "Críticas", critical.get(0).path().get(0));
		Set<Long> crit = uids(s, t -> t.critical() && !t.summary());
		assertEquals(crit, new HashSet<>(critical.get(0).taskUids()));
		assertEquals(2, views.evaluate(id, null, "Grouper.CriticalThenDuration").groups().get(0).path().size());
	}

	private Set<Long> matches(String id, String filter) {
		return new HashSet<>(views.evaluate(id, filter, null).filter().matches());
	}

	private static Set<Long> uids(Dto.Snapshot s, java.util.function.Predicate<Dto.Task> p) {
		return s.tasks().stream().filter(p).map(Dto.Task::uid).collect(Collectors.toSet());
	}
}
