/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * The plan's dates against its Jira tickets' (DECISIONS D-38), read only: it never changes a
 * date in the plan nor anything in Jira. A task belongs to a ticket when its name starts with the
 * ticket's key ({@link JiraSync#keyOf}). Everything is compared by calendar day: the engine keeps
 * wall-clock times as UTC (the web formats them in UTC too), Jira's dates are plain days, and
 * "today" is the day it is where the server runs.
 */
public final class JiraDates {
	private final Engine engine;

	public JiraDates(Engine engine) {
		this.engine = engine;
	}

	/** The Jira keys the plan's task names start with, sorted. */
	public List<String> keys(String id) {
		return engine.call(() -> {
			Set<String> out = new TreeSet<>();
			for (Dto.Task t : Mapper.snapshot(engine.find(id)).tasks()) {
				String k = JiraSync.keyOf(t.name());
				if (k != null) out.add(k);
			}
			return new ArrayList<>(out);
		});
	}

	/**
	 * issues: the tickets of the plan's tasks, as Jira has them now; roadmap: the tickets of the
	 * roadmap query (may be empty), of which those no task carries are listed apart.
	 */
	public Dto.JiraDates compare(String id, List<Dto.JiraIssue> issues, List<Dto.JiraIssue> roadmap, String startField, String endField,
			long now) {
		return engine.call(() -> {
			LocalDate today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate();
			Map<String, Dto.JiraIssue> byKey = new HashMap<>();
			for (Dto.JiraIssue i : issues) byKey.put(i.key(), i);
			List<Dto.JiraDateItem> items = new ArrayList<>();
			Set<String> inPlan = new HashSet<>();
			for (Dto.Task t : Mapper.snapshot(engine.find(id)).tasks()) {
				String key = JiraSync.keyOf(t.name());
				if (key == null) continue;
				inPlan.add(key);
				items.add(item(t, key, byKey.get(key), today));
			}
			List<Dto.JiraIssue> only = new ArrayList<>();
			Set<String> seen = new HashSet<>();
			for (Dto.JiraIssue i : roadmap)
				if (!inPlan.contains(i.key()) && seen.add(i.key())) only.add(i);
			return new Dto.JiraDates(today.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(), startField, endField, items, only);
		});
	}

	static Dto.JiraDateItem item(Dto.Task t, String key, Dto.JiraIssue issue, LocalDate today) {
		ZoneId zone = ZoneOffset.UTC;
		// a finish at midnight (24-hour calendars) belongs to the day before
		LocalDate planStart = day(t.start(), zone), planFinish = day(t.finish() - 1, zone);
		Long jiraStart = issue == null ? null : issue.startDate();
		Long jiraEnd = issue == null ? null : issue.endDate();
		Integer startDiff = jiraStart == null ? null : (int) ChronoUnit.DAYS.between(planStart, day(jiraStart, zone));
		Integer endDiff = jiraEnd == null ? null : (int) ChronoUnit.DAYS.between(planFinish, day(jiraEnd, zone));
		boolean done = t.percentComplete() >= 0.9999 || (issue != null && "done".equals(issue.statusCategory()));
		Integer planLate = !done && planFinish.isBefore(today) ? (int) ChronoUnit.DAYS.between(planFinish, today) : null;
		Integer jiraLate = !done && jiraEnd != null && day(jiraEnd, zone).isBefore(today)
				? (int) ChronoUnit.DAYS.between(day(jiraEnd, zone), today) : null;
		String state;
		if (issue == null) state = "missing";
		else if (done) state = "done";
		else if ((endDiff != null && endDiff != 0) || (startDiff != null && startDiff != 0)) state = "differs";
		else if (planLate != null || jiraLate != null) state = "late";
		else if (jiraEnd == null && jiraStart == null) state = "noDate";
		else state = "ok";
		return new Dto.JiraDateItem(key, t.uid(), (int) t.id(), t.name(), t.start(), t.finish(), t.baselineFinish(), t.percentComplete(),
				issue, jiraStart, jiraEnd, startDiff, endDiff, planLate, jiraLate, state);
	}

	private static LocalDate day(long millis, ZoneId zone) {
		return Instant.ofEpochMilli(millis).atZone(zone).toLocalDate();
	}
}
