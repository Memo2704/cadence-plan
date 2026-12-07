/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.List;

import com.projity.pm.task.Project;

/**
 * Figures for the tracking dashboard, all from the engine's time-distributed data: planned,
 * baseline and actual work over time (the S curve) and earned value at the status date. The
 * engine's earned value is cost based, so it is only reported when the plan has costs and a
 * baseline; the work curves work for any plan with resources.
 */
public final class Tracking {
	private static final long HOUR = 3_600_000L;
	private static final long DAY = 24 * HOUR;
	private static final int MAX_POINTS = 90;

	private final Engine engine;

	public Tracking(Engine engine) {
		this.engine = engine;
	}

	public Dto.Tracking compute(String id) {
		return engine.call(() -> {
			Project p = engine.find(id).project();
			long start = p.getStart(), finish = p.getEnd(), status = p.getStatusDate();
			long first = Math.floorDiv(start, DAY) * DAY;
			List<Dto.Task> tasks = Mapper.snapshot(engine.find(id)).tasks();
			// the curve covers the plan and its baseline
			long baselineEnd = first;
			for (Dto.Task t : tasks) if (t.baselineFinish() != null) baselineEnd = Math.max(baselineEnd, t.baselineFinish());
			// a baseline with dates but no work per period (common in files from MS Project): spread each
			// task's work evenly between its baseline dates instead, and say it is an estimate
			boolean estimated = p.baselineWork(first, Math.max(finish, baselineEnd)) == 0 && baselineEnd > first;
			java.util.function.LongUnaryOperator baselineUpTo = estimated ? at -> estimate(tasks, at) : at -> p.baselineWork(first, at);
			long last = Math.max(finish, baselineEnd);
			long step = 7 * DAY;
			while ((last - first) / step > MAX_POINTS) step += 7 * DAY;

			List<Dto.TrackingPoint> curve = new ArrayList<>();
			for (long e = first + step; ; e += step) {
				long end = Math.min(e, last);
				curve.add(new Dto.TrackingPoint(end, hours(p.work(first, end)), hours(baselineUpTo.applyAsLong(end)),
						end <= status ? hours(p.actualWork(first, end)) : null));
				if (end >= last) break;
			}
			double total = hours(p.work(first, last));
			double baseline = hours(baselineUpTo.applyAsLong(last));
			long upTo = Math.min(Math.max(status, first), last);
			double plannedToDate = hours(p.work(first, upTo));
			double baselineToDate = hours(baselineUpTo.applyAsLong(upTo));
			double actual = hours(p.actualWork(first, last));

			Double spi = null, cpi = null;
			double bcws = finite(p.bcws(first, status)), bcwp = finite(p.bcwp(first, status)), acwp = finite(p.acwp(first, status));
			if (bcws > 0) spi = bcwp / bcws;
			if (acwp > 0) cpi = bcwp / acwp;
			return new Dto.Tracking(status, total, baseline, actual, plannedToDate, baselineToDate, bcws, bcwp, acwp, spi, cpi, estimated, curve);
		});
	}

	/** Baseline work done by {@code at}: each leaf task's work, linear in time between its baseline dates. */
	private static long estimate(List<Dto.Task> tasks, long at) {
		double ms = 0;
		for (Dto.Task t : tasks) {
			if (t.summary() || t.baselineStart() == null || t.baselineFinish() == null || t.workHours() <= 0) continue;
			long s = t.baselineStart(), f = t.baselineFinish();
			double share = at >= f ? 1 : at <= s ? 0 : (double) (at - s) / (f - s);
			ms += share * t.workHours() * HOUR;
		}
		return Math.round(ms);
	}

	private static double hours(long ms) {
		return Math.round(ms * 100.0 / HOUR) / 100.0;
	}

	private static double finite(double v) {
		return Double.isFinite(v) && v > 0 ? v : 0;
	}
}
