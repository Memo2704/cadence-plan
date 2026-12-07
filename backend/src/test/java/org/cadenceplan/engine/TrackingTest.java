package org.cadenceplan.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Test;

/** The tracking dashboard's curves and earned value come from the engine's time-distributed data. */
public class TrackingTest {
	private static final long DAY = 86_400_000L;
	private static final Path SAMPLES = Paths.get(System.getProperty("cadence.root", "..")).resolve("openproj_build/resources/samples");
	private final Engine engine = Engine.get();
	private final Ops ops = new Ops(engine);
	private final Tracking tracking = new Tracking(engine);

	@After
	public void closeAll() {
		for (OpenProject p : engine.list()) engine.close(p);
	}

	@Test
	public void workCurvesFollowTheScheduleAndProgress() {
		String id = engine.open(SAMPLES.resolve("New Product.pod").toAbsolutePath()).id();
		Dto.Snapshot s = ops.snapshot(id);
		double leafWork = s.tasks().stream().filter(t -> !t.summary()).mapToDouble(Dto.Task::workHours).sum();
		// status date one month into the plan, nothing done yet
		long status = s.project().start() + 30 * DAY;
		ops.updateProject(id, Map.of("statusDate", status));

		Dto.Tracking t = tracking.compute(id);
		assertEquals(leafWork, t.totalWork(), 0.5);
		List<Dto.TrackingPoint> curve = t.curve();
		assertTrue(curve.size() > 10);
		assertEquals(t.totalWork(), curve.get(curve.size() - 1).planned(), 0.5);
		for (int i = 1; i < curve.size(); i++) assertTrue("cumulative", curve.get(i).planned() >= curve.get(i - 1).planned());
		assertTrue(t.plannedToDate() > 0 && t.plannedToDate() < t.totalWork());
		assertEquals(0, t.actualWork(), 0.01);
		assertNull("no actual after the status date", curve.get(curve.size() - 1).actual());

		// half of the first task with work done: actual work appears up to the status date
		Dto.Task first = s.tasks().stream().filter(x -> !x.summary() && x.workHours() > 0).findFirst().orElseThrow();
		ops.updateTask(id, first.uid(), Map.of("percentComplete", 0.5));
		t = tracking.compute(id);
		assertEquals(first.workHours() / 2, t.actualWork(), 1);
		Dto.TrackingPoint lastActual = curve.stream().filter(p -> p.actual() != null).reduce((a, b) -> b).orElseThrow();
		assertNotNull(lastActual);
	}

	@Test
	public void baselineAndEarnedValueWhenThePlanHasThem() {
		String id = engine.open(SAMPLES.resolve("Commercial construction project plan.pod").toAbsolutePath()).id();
		Dto.Snapshot s = ops.snapshot(id);
		assertTrue("the sample has a baseline", s.tasks().stream().anyMatch(x -> x.baselineFinish() != null));
		ops.updateProject(id, Map.of("statusDate", s.project().start() + 60 * DAY));
		Dto.Tracking t = tracking.compute(id);
		assertTrue("dates only in this sample's baseline", t.baselineEstimated());
		assertEquals("estimated from the same work", t.totalWork(), t.baselineWork(), 1);
		assertTrue(t.baselineWork() > 0);
		assertTrue(t.baselineToDate() > 0 && t.baselineToDate() < t.baselineWork());
		if (t.spi() != null) assertTrue(t.spi() >= 0);
	}
}
