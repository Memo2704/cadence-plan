package org.cadenceplan.engine;

import java.util.List;

/**
 * JSON shapes exchanged with the web UI. Dates are epoch milliseconds as stored by the
 * engine (it keeps working times as GMT wall-clock, so the UI must render them in UTC).
 * Durations and work are milliseconds of working time; "*Text" fields are the engine's
 * own formatted strings, the same the desktop grid shows.
 */
public final class Dto {
	private Dto() {
	}

	public record Snapshot(ProjectInfo project, List<Task> tasks, List<Resource> resources,
			List<Assignment> assignments, List<Message> messages, List<Long> focus) {
	}

	/**
	 * A dialog the desktop app would have shown. level: warning | error | answered-ok |
	 * answered-no (a confirmation the engine answered with its headless default), or info
	 * (a Cadence Plan summary, e.g. after leveling).
	 */
	public record Message(String level, String text) {
	}

	/** scenarioOf / scenarioBaseName: set when this project is a scenario copy of another open project */
	public record ProjectInfo(String id, String name, String file, long start, long finish,
			boolean dirty, double hoursPerDay, String manager, String notes, String undoLabel, String redoLabel,
			Long statusDate, String scenarioOf, String scenarioBaseName) {
	}

	public record Task(long uid, long id, Long parentUid, int level, String wbs, String name,
			long start, long finish, long duration, String durationText, double percentComplete,
			boolean milestone, boolean summary, boolean critical, String predecessorsText,
			List<Link> predecessors, String resourceNames, double cost, double workHours,
			Long baselineStart, Long baselineFinish, Long actualStart, Long actualFinish,
			String constraintText, String notes, String calendarName, long levelingDelay, String levelingDelayText,
			int taskType, boolean effortDriven, Long deadline, long totalSlack, int constraintType) {
	}

	/** lag: the engine's encoded duration; lagText: its formatted value ("2 days"), null when 0 */
	public record Link(long predecessorUid, String type, long lag, String lagText) {
	}

	public record Resource(long uid, long id, String name, String initials, String type,
			String group, String email, double maxUnits, String standardRateText,
			String costPerUseText, double workHours, double cost) {
	}

	public record Assignment(long taskUid, long resourceUid, double units, double workHours,
			double cost) {
	}

	public record Bucket(long start, long end, double workHours, double capacityHours) {
	}

	public record Histogram(long resourceUid, String name, List<Bucket> buckets) {
	}

	/**
	 * Mi equipo (D-36): work per period of each person across the open plans (scenarios left
	 * out), people matched by name. dataStart/dataFinish span those plans (null when none).
	 */
	public record TeamLoad(List<Long> starts, List<Long> ends, List<TeamMember> members, Long dataStart, Long dataFinish) {
	}

	/** capacity: the largest of the person's capacities in each plan, so it is not counted twice */
	public record TeamMember(String name, List<Double> work, List<Double> capacity, List<TeamShare> projects) {
	}

	public record TeamShare(String projectId, String projectName, long resourceUid, List<Double> work) {
	}

	/** Cumulative work in hours at {@code date}; actual is null after the status date. */
	public record TrackingPoint(long date, double planned, double baseline, Double actual) {
	}

	/**
	 * Tracking dashboard figures. Work in hours (planned = current schedule). bcws/bcwp/acwp are the
	 * engine's cost-based earned value at the status date; spi/cpi are null when it has no data.
	 */
	public record Tracking(long statusDate, double totalWork, double baselineWork, double actualWork,
			double plannedToDate, double baselineToDate, double bcws, double bcwp, double acwp, Double spi, Double cpi,
			boolean baselineEstimated, List<TrackingPoint> curve) {
	}

	/** key: "c<n>" base calendar (shared by all open projects) or "r<resourceUid>" resource calendar. */
	public record Calendar(String key, String name, String kind, Long resourceUid, String resourceName, String baseName,
			boolean projectCalendar, int usedBy, List<WeekDay> week, List<CalendarException> exceptions) {
	}

	/** dayNum: 1 = Sunday … 7 = Saturday (java.util.Calendar); inherited: taken from the base calendar. */
	public record WeekDay(int dayNum, String name, boolean working, boolean inherited, List<TimeRange> hours) {
	}

	/** Inclusive day range (UTC midnights). */
	public record CalendarException(long start, long end, boolean working, List<TimeRange> hours) {
	}

	/**
	 * Another plan file read to be inserted into the open one (D-58): what it holds and which of its
	 * people the open plan already has. start: the file's start, the default date for its tasks.
	 */
	public record PlanInsertPreview(String name, long start, long finish, int tasks, int phases, int milestones, int links,
			List<PlanInsertPerson> people, List<String> notes) {
	}

	/** inPlan: matched by name to someone in the open plan; daysOff: their own days off in the file */
	public record PlanInsertPerson(String name, boolean inPlan, int tasks, int daysOff) {
	}

	/**
	 * How to insert it. where: "new" (a new phase at the end, called phaseName) or "into" (task intoUid
	 * becomes the phase, D-42); start: the day its tasks start (default the file's start; constraint
	 * dates and deadlines move with it); createPeople: add the people the plan does not have (else
	 * their tasks stay unassigned); keepFinish: a task that becomes a phase keeps its finish as deadline (D-43).
	 */
	public record PlanInsertRequest(String where, String phaseName, Long intoUid, Long start, boolean createPeople, Boolean keepFinish) {
	}

	/** "HH:mm" clock times; an end of "00:00" is midnight of the next day. */
	public record TimeRange(String start, String end) {
	}

	public record CalendarList(String projectCalendarKey, List<Calendar> calendars) {
	}

	public record CalendarDay(long date, boolean working, boolean exception, long workMs, List<TimeRange> hours) {
	}

	/** id is the engine's own transform id (view.xml), name its localized label */
	public record Option(String id, String name) {
	}

	public record ViewOptions(List<Option> filters, List<Option> groupers) {
	}

	/** showEmptySummaries: whether summaries without matching tasks stay visible (engine filter setting) */
	public record FilterResult(String id, List<Long> matches, boolean showEmptySummaries) {
	}

	/** path: group names, one per grouping level, in the engine's sort order */
	public record Group(List<String> path, List<Long> taskUids) {
	}

	public record ViewResult(FilterResult filter, List<Group> groups) {
	}

	/** Inclusive days (UTC midnights) where scheduled work exceeds capacity. */
	public record OverloadPeriod(long start, long end, double peakHours, double capacityHours) {
	}

	public record ResourceOverload(long resourceUid, String name, List<OverloadPeriod> periods, List<Long> taskUids) {
	}

	public record Overallocation(List<ResourceOverload> resources, List<Long> taskUids) {
	}

	public record FileEntry(String name, long size, long modified) {
	}

	/** A change to a work resource when creating a scenario (uids of the base project). */
	public record ResourceChange(long resourceUid, String maxUnits, Long reassignTo, boolean remove) {
	}

	public record Totals(long start, long finish, double cost, double workHours, int tasks) {
	}

	/** status: same | changed | added | removed; start/finish are the scenario's, base* the base plan's */
	public record TaskDelta(Long uid, Long baseUid, long id, String name, boolean summary, Long baseStart, Long baseFinish,
			Long start, Long finish, String baseResources, String resources, String status, Double basePercent, Double percent) {
	}

	/** inBase/inScenario: false when the resource was added or removed in the scenario */
	public record ResourceDelta(String name, double baseWorkHours, double workHours, boolean baseOverallocated,
			boolean overallocated, boolean inBase, boolean inScenario) {
	}

	/**
	 * kind (D-50): scenario (a scenario against the plan it was copied from), saved (the plan against
	 * its file on disk), baseline (against its baseline dates), file (against another plan file).
	 * baseTime: when the base was saved, for saved and file.
	 */
	public record Comparison(String baseId, String baseName, String scenarioId, String scenarioName, Totals base,
			Totals scenario, List<TaskDelta> tasks, List<ResourceDelta> resources, String kind, Long baseTime) {
	}

	/**
	 * A Jira issue as Cadence Plan uses it. estimateHours: original estimate (or remaining when
	 * there is none); dueDate: epoch millis at the end of that day; blockedBy: keys of the issues
	 * that go before it (see below); statusCategory: Jira's new | indeterminate | done; spentHours: time
	 * logged; remainingHours: Jira's remaining estimate.
	 */
	/**
	 * startDate / endDate: the issue's dates the plan is compared with (D-38), from the fields
	 * chosen in the settings (end: the due date by default), as midnight UTC of that day.
	 * resolved: when it was resolved, if it was.
	 */
	/**
	 * blockedBy / blocks (D-56): the issues that go before this one («is blocked by», «depends on»,
	 * «requires»…) and the ones that go after it («blocks», «is needed by», «is required by»…), read
	 * from any link type by its wording. Either may be null when the browser sends an older answer.
	 * parentKey (D-59): for a sub-task, the issue it belongs to; null for any other issue.
	 */
	public record JiraIssue(String key, String summary, String type, String status, String assignee,
			Double estimateHours, Long dueDate, List<String> blockedBy, String url, String statusCategory, Double spentHours,
			Double remainingHours, Long startDate, Long endDate, Long resolved, List<String> blocks, String parentKey) {
		public List<String> before() {
			return blockedBy == null ? List.of() : blockedBy;
		}

		public List<String> after() {
			return blocks == null ? List.of() : blocks;
		}

		/** the same issue with another estimate, person and parent (what a sub-task takes from its parent, D-59) */
		JiraIssue with(Double estimate, String person, String parent) {
			return new JiraIssue(key, summary, type, status, person, estimate, dueDate, blockedBy, url, statusCategory, spentHours,
					remainingHours, startDate, endDate, resolved, blocks, parent);
		}
	}

	/**
	 * Plan dates against Jira's, task by task (D-38). Nothing in the plan or in Jira changes.
	 * state: differs (Jira's dates are not the plan's) | late (the plan's finish or Jira's date has
	 * passed and it is not done) | ok | noDate (the issue has no date to compare) | done | missing
	 * (the key is not in Jira, or not visible to this user). Days are calendar days, Jira minus plan.
	 */
	public record JiraDateItem(String key, long taskUid, int taskId, String taskName, long planStart, long planFinish,
			Long baselineFinish, double percentComplete, JiraIssue issue, Long jiraStart, Long jiraEnd, Integer startDiffDays,
			Integer endDiffDays, Integer planLateDays, Integer jiraLateDays, String state) {
	}

	/** onlyInJira: issues of the roadmap query that no plan task carries */
	public record JiraDates(long today, String startField, String endField, List<JiraDateItem> items, List<JiraIssue> onlyInJira) {
	}

	/** A Jira field that holds a date, e.g. Target end (customfield_10023). */
	public record JiraField(String id, String name, boolean custom) {
	}

	/**
	 * What refreshing one task from its Jira issue would change. action: update | same | skip (a
	 * phase, or nothing to derive) | missing (the key is not in Jira); the "after" values are null
	 * when Jira gives nothing to set them from.
	 */
	public record JiraProgressItem(String key, long taskUid, String taskName, JiraIssue issue, double percentBefore,
			Double percentAfter, double workBefore, Double workAfter, String action, List<String> changes) {
	}

	/** updateWork: also set each task's work to logged + remaining; statusDate: set it too (null = keep) */
	public record JiraProgressRequest(List<JiraIssue> issues, boolean updateWork, Long statusDate) {
	}

	/** action: new | update | same; changes: what an update would change, in words */
	public record JiraPreviewItem(JiraIssue issue, Long taskUid, String action, List<String> changes) {
	}

	/** group: summary task new issues go under (created if missing; null = end of the plan) */
	/**
	 * The assistant's answer: its words, what the proposal changes (all of it, and the latest:
	 * what this message added) and the proposal itself (a scenario of the plan).
	 */
	public record AssistantReply(String session, String scenarioId, String reply, List<String> changes, List<String> latest,
			Snapshot scenario) {
	}

	/**
	 * startNotBefore: new tasks start no earlier than that day (null: as soon as possible). groupUid:
	 * a plan task to put the new tasks in instead of the group by name, such as an epic's placeholder
	 * (D-42); groupKey: the epic's key, added to that task's name when it has none; keepFinish: that
	 * task's finish, before it becomes a phase, stays as its deadline (D-43). progress: each task's %
	 * complete from its issue's status and time logged; removeUids: plan tasks to delete, such as those
	 * no longer in the epic (D-44).
	 */
	public record JiraImport(List<JiraIssue> issues, String group, boolean createResources, Long startNotBefore, Long groupUid,
			String groupKey, Boolean keepFinish, Boolean progress, List<Long> removeUids) {
	}

	/**
	 * An epic's issues ready to import (D-42): what each would do, and where they could go. taskUid: the
	 * plan task suggested for them, found by the epic's key or, for a placeholder, by name (matchedBy
	 * "key" or "name"); null when none. group: the name of a new phase for the epic. Items include
	 * the % complete Jira gives. gone: tasks in the epic's phase whose issue is no longer in the epic.
	 */
	public record JiraEpic(JiraIssue epic, List<JiraPreviewItem> items, Long taskUid, String matchedBy, String group,
			List<JiraEpicGone> gone) {
	}

	/** A task in an epic's phase whose issue is no longer in the epic: moved, deleted or not visible (D-44). */
	public record JiraEpicGone(long taskUid, int taskId, String key, String name, double percentComplete) {
	}
}
