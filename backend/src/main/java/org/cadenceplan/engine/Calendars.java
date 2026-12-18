package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.List;
import java.util.Set;

import com.projity.configuration.Configuration;
import com.projity.field.Field;
import com.projity.pm.calendar.CalendarService;
import com.projity.pm.calendar.DayDescriptor;
import com.projity.pm.calendar.InvalidCalendarException;
import com.projity.pm.calendar.WorkCalendar;
import com.projity.pm.calendar.WorkDay;
import com.projity.pm.calendar.WorkRange;
import com.projity.pm.calendar.WorkRangeException;
import com.projity.pm.calendar.WorkingCalendar;
import com.projity.pm.calendar.WorkingHours;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.time.ImmutableInterval;
import com.projity.undo.CalendarEdit;
import com.projity.undo.FieldEdit;
import com.projity.undo.UndoController;

/**
 * Calendars through the engine's CalendarService, following the desktop "Change Working Time"
 * dialog: edit a scratch copy, post a CalendarEdit for undo, then assignCalendar + saveAndUpdate
 * so every task and assignment using the calendar is rescheduled by the engine.
 *
 * Keys: "c<n>" for base calendars (shared by every open project, as in the desktop app;
 * keyed by identity because engine ids are not unique), "r<resourceUid>" for a resource's
 * own calendar.
 */
public final class Calendars {
	private static final long DAY = 86_400_000L;
	private static final int MAX_INTERVALS = 5; // Settings.CALENDAR_INTERVALS
	private static final String[] DAY_NAMES = { "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday" };

	private final Engine engine;
	private final Ops ops;

	public Calendars(Engine engine, Ops ops) {
		this.engine = engine;
		this.ops = ops;
	}

	// ---------- reading ----------

	public Dto.CalendarList list(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			WorkingCalendar projectCal = p.project().getWorkCalendar() instanceof WorkingCalendar wc ? wc : null;
			List<ResourceImpl> resources = Mapper.resources(p.project());
			Set<WorkingCalendar> resourceCals = resourceCalendars(engine.list());

			List<Dto.Calendar> out = new ArrayList<>();
			if (projectCal != null) out.add(describe(projectCal, keyOf(projectCal), null, true, usedBy(p, projectCal)));
			for (WorkingCalendar c : baseCalendars()) {
				if (c == projectCal || resourceCals.contains(c)) continue;
				// loading a .pod can leave a same-named twin of the project calendar in the base list (the desktop
				// dialog shows that quirk too); the project's own instance is the one scheduling uses
				if (projectCal != null && c.getName() != null && c.getName().equals(projectCal.getName())) continue;
				out.add(describe(c, keyOf(c), null, false, usedBy(p, c)));
			}
			for (ResourceImpl r : resources)
				if (r.getWorkCalendar() instanceof WorkingCalendar wc && wc != projectCal)
					out.add(describe(wc, "r" + r.getUniqueId(), r, false, 1));
			return new Dto.CalendarList(projectCal == null ? null : keyOf(projectCal), out);
		});
	}

	/**
	 * Engine calendars have no usable id (many share uniqueId -1), so base calendars get
	 * process-wide keys by identity. CalendarService is itself process-wide.
	 */
	private static final Map<WorkingCalendar, String> KEYS = new IdentityHashMap<>();
	private static final Map<String, WorkingCalendar> BY_KEY = new HashMap<>();

	private static String keyOf(WorkingCalendar cal) {
		return KEYS.computeIfAbsent(cal, c -> {
			String k = "c" + (KEYS.size() + 1);
			BY_KEY.put(k, c);
			return k;
		});
	}

	/**
	 * Resources' own calendars. A .pod registers them in the engine's process-wide list of base
	 * calendars, so without this filter the resources of every other open project (and, before
	 * {@link #forget}, of closed ones) showed up as base calendars to pick.
	 */
	static Set<WorkingCalendar> resourceCalendars(Iterable<OpenProject> projects) {
		Set<WorkingCalendar> out = java.util.Collections.newSetFromMap(new IdentityHashMap<>());
		for (OpenProject o : projects)
			for (ResourceImpl r : Mapper.resources(o.project()))
				// a resource's own calendar is derived, or a base-like copy named after it (samples from MS Project);
				// never count a shared base calendar a resource might point at directly
				if (r.getWorkCalendar() instanceof WorkingCalendar wc && (!wc.isBaseCalendar() || java.util.Objects.equals(wc.getName(), r.getName())))
					out.add(wc);
		return out;
	}

	/**
	 * Called when {@code closed} is closed: drops its resources' calendars from the process-wide
	 * base list, unless an open project still uses them.
	 */
	static void forget(OpenProject closed, List<OpenProject> stillOpen) {
		Set<WorkingCalendar> mine = resourceCalendars(List.of(closed));
		Set<WorkingCalendar> used = resourceCalendars(stillOpen);
		for (OpenProject o : stillOpen) {
			if (o.project().getWorkCalendar() instanceof WorkingCalendar wc) used.add(wc);
			for (WorkingCalendar wc : resourceCalendars(List.of(o))) if (wc.getBaseCalendar() instanceof WorkingCalendar b) used.add(b);
			for (java.util.Iterator<?> i = o.project().getTaskOutlineIterator(); i.hasNext();)
				if (i.next() instanceof com.projity.pm.task.NormalTask t && t.getWorkCalendar() instanceof WorkingCalendar wc) used.add(wc);
		}
		CalendarService.getInstance().getBaseCalendars().removeIf(c -> mine.contains(c) && !used.contains(c));
		// A calendar tells everything that uses it when it changes. The closed plan's project, tasks and
		// people stay on those lists, and the engine then recalculates a closed project and fails: after
		// closing a plan, editing a calendar it shared with an open plan gave an error.
		Set<Object> gone = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
		gone.add(closed.project());
		gone.addAll(Mapper.resources(closed.project()));
		for (java.util.Iterator<?> i = closed.project().getTaskOutlineIterator(); i.hasNext();) gone.add(i.next());
		List<Object> all = new ArrayList<>(CalendarService.getInstance().getBaseCalendars());
		all.addAll(CalendarService.getInstance().getDerivedCalendars());
		all.add(CalendarService.getInstance().getStandardInstance());
		for (WorkingCalendar wc : mine) all.add(wc);
		for (Object o : all) if (o instanceof WorkingCalendar wc) wc.getObjectsUsing().removeIf(gone::contains);
	}

	/** The project (if it is its calendar), the resources based on it and the tasks with it as their own calendar. */
	private static int usedBy(OpenProject p, WorkingCalendar cal) {
		int n = p.project().getWorkCalendar() == cal ? 1 : 0;
		for (ResourceImpl r : Mapper.resources(p.project()))
			if (r.getWorkCalendar() == cal || (r.getWorkCalendar() instanceof WorkingCalendar wc && wc.getBaseCalendar() == cal)) n++;
		for (java.util.Iterator<?> i = p.project().getTaskOutlineIterator(); i.hasNext();)
			if (i.next() instanceof com.projity.pm.task.NormalTask t && t.getWorkCalendar() == cal) n++;
		return n;
	}

	@SuppressWarnings("unchecked")
	private static List<WorkingCalendar> baseCalendars() {
		return new ArrayList<>(CalendarService.getInstance().getBaseCalendars());
	}

	/** Effective working time per day (exceptions, week and base calendar merged by the engine). */
	public List<Dto.CalendarDay> days(String id, String key, long start, long end) {
		return engine.call(() -> {
			WorkingCalendar cal = resolve(engine.find(id), key);
			if (end < start || (end - start) / DAY > 800) throw new EngineException("Invalid range of days");
			List<Dto.CalendarDay> out = new ArrayList<>();
			for (long d = Math.floorDiv(start, DAY) * DAY; d <= end; d += DAY) {
				DayDescriptor dd = CalendarService.getInstance().getDay(cal, d);
				WorkingHours h = dd.getWorkingHours();
				out.add(new Dto.CalendarDay(d, dd.isWorking(), dd.isModified(), h == null ? 0 : h.getDuration(), ranges(h)));
			}
			return out;
		});
	}

	private static Dto.Calendar describe(WorkingCalendar cal, String key, ResourceImpl owner, boolean projectCalendar, int usedBy) {
		CalendarService service = CalendarService.getInstance();
		List<Dto.WeekDay> week = new ArrayList<>();
		for (int dayNum = 1; dayNum <= 7; dayNum++) {
			DayDescriptor dd = service.getWeekDay(cal, dayNum);
			week.add(new Dto.WeekDay(dayNum, DAY_NAMES[dayNum - 1], dd.isWorking(), owner != null && !dd.isModified(),
					ranges(dd.getWorkingHours())));
		}
		List<Dto.CalendarException> exceptions = exceptionsOf(cal);
		String baseName = owner == null ? null : Mapper.text("Field.baseCalendar", owner);
		return new Dto.Calendar(key, cal.getName() == null ? "(no name)" : cal.getName(),
				owner == null ? "base" : "resource", owner == null ? null : owner.getUniqueId(),
				owner == null ? null : owner.getName(), baseName, projectCalendar,
				usedBy, week, exceptions);
	}

	/** A calendar's own exceptions (not its base calendar's), consecutive equal days as one. */
	static List<Dto.CalendarException> exceptionsOf(WorkingCalendar cal) {
		CalendarService service = CalendarService.getInstance();
		List<Dto.CalendarException> exceptions = new ArrayList<>();
		WorkDay[] days = cal.getExceptionDays();
		if (days != null) {
			// getExceptionDays() is a cache refreshed only when exceptions are added, so check each day
			// against the live calendar; the engine stores one entry per day, so group consecutive days
			List<WorkDay> live = new ArrayList<>();
			for (WorkDay d : days)
				if (d != null && d.getStart() > 0 && d.getStart() < Long.MAX_VALUE / 2 && service.getDay(cal, d.getStart()).isModified())
					live.add(d);
			live.sort((a, b) -> Long.compare(a.getStart(), b.getStart()));
			for (WorkDay d : live) {
				long first = Math.floorDiv(d.getStart(), DAY) * DAY;
				long last = Math.floorDiv(Math.max(d.getStart(), d.getEnd() - 1), DAY) * DAY;
				List<Dto.TimeRange> h = ranges(d.getWorkingHours());
				Dto.CalendarException prev = exceptions.isEmpty() ? null : exceptions.get(exceptions.size() - 1);
				if (prev != null && prev.end() + DAY == first && prev.working() == d.isWorking() && prev.hours().equals(h))
					exceptions.set(exceptions.size() - 1, new Dto.CalendarException(prev.start(), last, prev.working(), h));
				else
					exceptions.add(new Dto.CalendarException(first, last, d.isWorking(), h));
			}
		}
		return exceptions;
	}

	/**
	 * Gives a person the days off and special hours they had in another plan (D-58), inside a change
	 * already running, so it is undone with it. Like {@link #edit}: a scratch copy is changed and
	 * then assigned, with the engine's own undo edit.
	 */
	static void copyExceptions(OpenProject p, ResourceImpl person, List<Dto.CalendarException> exceptions) throws Exception {
		if (exceptions == null || exceptions.isEmpty() || !(person.getWorkCalendar() instanceof WorkingCalendar dest)) return;
		CalendarService s = CalendarService.getInstance();
		WorkingCalendar copy = s.makeScratchCopy(dest);
		for (Dto.CalendarException x : exceptions) {
			Set<Object> intervals = new HashSet<>();
			for (long d = Math.floorDiv(x.start(), DAY) * DAY; d <= x.end() && intervals.size() < 1000; d += DAY) intervals.add(new ImmutableInterval(d, d));
			apply(copy, intervals, new boolean[7], x.working() && !x.hours().isEmpty() ? "hours" : "nonworking", x.hours());
		}
		UndoController undo = p.project().getResourcePool().getUndoController();
		if (undo != null && undo.getEditSupport() != null) undo.getEditSupport().postEdit(new CalendarEdit(dest, copy));
		s.assignCalendar(dest, copy);
		s.saveAndUpdate(dest);
		refresh(p);
	}

	private static List<Dto.TimeRange> ranges(WorkingHours h) {
		List<Dto.TimeRange> out = new ArrayList<>();
		if (h == null) return out;
		for (Object o : h.getIntervals())
			if (o instanceof WorkRange r) out.add(new Dto.TimeRange(clock(r.getStart()), clock(r.getEnd())));
		return out;
	}

	/** Work ranges are times of 1 Jan 1970 UTC (DateTime.calendarInstance); 24:00 is the next midnight. */
	private static String clock(long t) {
		long minutes = Math.floorMod(t, 2 * DAY) / 60_000;
		if (minutes > 24 * 60) minutes %= 24 * 60;
		return String.format("%02d:%02d", minutes / 60, minutes % 60);
	}

	private static long parseClock(String s) {
		String[] parts = s.trim().split(":");
		try {
			int h = Integer.parseInt(parts[0]);
			int m = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
			if (h < 0 || h > 24 || m < 0 || m > 59 || (h == 24 && m > 0)) throw new NumberFormatException();
			return h == 24 ? 0 : (h * 60L + m) * 60_000L; // the engine reads an end of 00:00 as next midnight
		} catch (RuntimeException e) {
			throw new EngineException("Invalid time: «" + s + "» (use HH:mm)");
		}
	}

	private static WorkingHours hours(List<Dto.TimeRange> ranges) {
		if (ranges == null || ranges.isEmpty()) throw new EngineException("Give at least one period of hours");
		if (ranges.size() > MAX_INTERVALS) throw new EngineException("At most " + MAX_INTERVALS + " periods a day");
		WorkingHours h = new WorkingHours();
		try {
			for (int i = 0; i < ranges.size(); i++)
				h.setInterval(i, parseClock(ranges.get(i).start()), parseClock(ranges.get(i).end()));
		} catch (WorkRangeException e) {
			throw new EngineException("The periods must be in order and must not overlap");
		}
		return h;
	}

	// ---------- editing ----------

	/** mode: "default" (inherit / standard), "nonworking" or "hours". */
	public Dto.Snapshot setWeekDays(String id, String key, List<Integer> dayNums, String mode, List<Dto.TimeRange> ranges) {
		boolean[] selected = new boolean[7];
		for (Integer d : dayNums) {
			if (d == null || d < 1 || d > 7) throw new EngineException("Invalid weekday: " + d);
			selected[d - 1] = true;
		}
		return edit(id, key, "Edit working week", cal -> apply(cal, Set.of(), selected, mode, ranges));
	}

	/** Exceptions for the inclusive date range [start, end]; mode "default" removes them. */
	public Dto.Snapshot setDays(String id, String key, long start, long end, String mode, List<Dto.TimeRange> ranges) {
		if (end < start) throw new EngineException("The end date is before the start date");
		if ((end - start) / DAY > 3660) throw new EngineException("Range too long (10 years at most)");
		Set<Object> interval = new HashSet<>(List.of(new ImmutableInterval(start, end)));
		String label = "default".equals(mode) ? "Remove calendar exception" : "Calendar exception";
		return edit(id, key, label, cal -> apply(cal, interval, new boolean[7], mode, ranges));
	}

	/**
	 * Holidays from a calendar file (D-52, the web reads the .ics): each day becomes a non-working
	 * exception of the calendar, all in one undo step. Days are midnight UTC, as the engine keys them.
	 */
	public Dto.Snapshot addHolidays(String id, String key, List<Long> days) {
		if (days == null || days.isEmpty()) throw new EngineException("No holidays to add");
		if (days.size() > 1000) throw new EngineException("Too many days at once (1000 at most)");
		Set<Object> intervals = new HashSet<>();
		for (Long d : days) {
			long day = Math.floorDiv(d, DAY) * DAY;
			intervals.add(new ImmutableInterval(day, day));
		}
		String label = "Import " + days.size() + (days.size() == 1 ? " holiday" : " holidays");
		return edit(id, key, label, cal -> apply(cal, intervals, new boolean[7], "nonworking", null));
	}

	private static void apply(WorkingCalendar cal, Set<Object> intervals, boolean[] weekDays, String mode, List<Dto.TimeRange> ranges)
			throws InvalidCalendarException, WorkRangeException {
		CalendarService s = CalendarService.getInstance();
		switch (mode == null ? "" : mode) {
		case "default" -> s.makeDefaultDays(cal, intervals, weekDays);
		case "nonworking" -> s.setDaysNonWorking(cal, intervals, weekDays);
		case "hours" -> s.setDaysWorkingHours(cal, intervals, weekDays, hours(ranges));
		default -> throw new EngineException("Invalid mode: " + mode + " (default, nonworking or hours)");
		}
	}

	/** Creates a base calendar, empty (engine default week) or as a copy of another one (NewBaseCalendarDialog). */
	public Dto.Snapshot create(String id, String name, String copyFromKey) {
		if (name == null || name.isBlank()) throw new EngineException("The calendar needs a name");
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			CalendarService s = CalendarService.getInstance();
			if (s.findBaseCalendar(name.trim(), false) != null) throw new EngineException("There is already a calendar «" + name.trim() + "»");
			WorkingCalendar from = copyFromKey == null ? s.getDefaultInstance() : resolve(p, copyFromKey);
			WorkingCalendar cal = from.isBaseCalendar() ? s.makeScratchCopy(from) : flatten(from);
			cal.setName(name.trim());
			s.add(cal);
			p.project().setGroupDirty(true);
			p.touch();
			return Mapper.snapshot(p);
		});
	}

	/** A resource calendar copied as a base calendar: start from its effective base and re-apply its exceptions. */
	private static WorkingCalendar flatten(WorkingCalendar derived) throws Exception {
		CalendarService s = CalendarService.getInstance();
		WorkingCalendar cal = s.makeScratchCopy((WorkingCalendar) derived.getBaseCalendar());
		for (int dayNum = 1; dayNum <= 7; dayNum++) {
			DayDescriptor dd = s.getWeekDay(derived, dayNum);
			if (!dd.isWorking()) s.setWeekDayNonWorking(cal, dayNum);
			else s.setWeekDayWorkingHours(cal, dayNum, (WorkingHours) dd.getWorkingHours().clone());
		}
		WorkDay[] ex = derived.getExceptionDays();
		if (ex != null) for (WorkDay d : ex) if (d != null) cal.addOrReplaceException((WorkDay) d.clone());
		return cal;
	}

	public Dto.Snapshot rename(String id, String key, String name) {
		if (name == null || name.isBlank()) throw new EngineException("The name cannot be empty");
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			WorkingCalendar cal = resolve(p, key);
			if (key.startsWith("r")) throw new EngineException("A person's calendar carries their name");
			WorkCalendar other = CalendarService.getInstance().findBaseCalendar(name.trim(), false);
			if (other != null && other != cal) throw new EngineException("There is already a calendar «" + name.trim() + "»");
			cal.setName(name.trim());
			p.project().setGroupDirty(true);
			p.touch();
			return Mapper.snapshot(p);
		});
	}

	/** Project calendar, or a resource calendar's base, set through Field.baseCalendar like the desktop forms. */
	public Dto.Snapshot setProjectCalendar(String id, String baseKey) {
		return ops.mutate(id, "Change project calendar", p -> {
			WorkingCalendar base = resolveBase(p, baseKey);
			Field f = Configuration.getFieldFromId("Field.baseCalendar");
			Object old = f.getValue(p.project(), null);
			f.setValue(p.project(), this, base, null);
			UndoController undo = p.project().getUndoController();
			if (undo != null && undo.getEditSupport() != null)
				undo.getEditSupport().postEdit(new FieldEdit(f, p.project(), base, old, this, null));
			refresh(p);
		});
	}

	public Dto.Snapshot setResourceBase(String id, long resourceUid, String baseKey) {
		return rebase(id, "Change the person's base calendar", List.of(resourceUid), baseKey);
	}

	/**
	 * Several resources based on one calendar, as one undo step: after importing a .pod whose
	 * resources follow the engine's built-in "default base" week (not editable), this makes them
	 * follow the project calendar, so editing it reschedules their work too.
	 */
	public Dto.Snapshot setResourcesBase(String id, List<Long> resourceUids, String baseKey) {
		if (resourceUids == null || resourceUids.isEmpty()) throw new EngineException("No people to change");
		String label = "Base " + resourceUids.size() + (resourceUids.size() == 1 ? " person" : " people") + " on another calendar";
		return rebase(id, label, resourceUids, baseKey);
	}

	/**
	 * Sets the resources' base calendar with its own undo step: the engine's field edit reads the
	 * built-in "default base" as no base, so undoing it left the new base in place.
	 */
	private Dto.Snapshot rebase(String id, String label, List<Long> resourceUids, String baseKey) {
		return ops.mutate(id, label, p -> {
			WorkingCalendar base = resolveBase(p, baseKey);
			List<ResourceImpl> resources = new ArrayList<>();
			List<WorkCalendar> old = new ArrayList<>();
			for (Long uid : resourceUids) {
				ResourceImpl r = (ResourceImpl) Ops.resourceNode(p.project(), uid).getImpl();
				if (!(r.getWorkCalendar() instanceof WorkingCalendar wc)) throw new EngineException("«" + r.getName() + "» has no calendar of their own");
				resources.add(r);
				old.add(wc.getBaseCalendar());
			}
			setBases(resources, java.util.Collections.nCopies(resources.size(), base));
			UndoController undo = p.project().getResourcePool().getUndoController();
			if (undo != null && undo.getEditSupport() != null)
				undo.getEditSupport().postEdit(new javax.swing.undo.AbstractUndoableEdit() {
					private static final long serialVersionUID = 1L;

					@Override
					public void undo() {
						super.undo();
						setBases(resources, old);
					}

					@Override
					public void redo() {
						super.redo();
						setBases(resources, java.util.Collections.nCopies(resources.size(), base));
					}

					@Override
					public String getPresentationName() {
						return label;
					}
				});
			refresh(p);
			p.project().setGroupDirty(true);
		});
	}

	private static void setBases(List<ResourceImpl> resources, List<? extends WorkCalendar> bases) {
		try {
			for (int i = 0; i < resources.size(); i++) resources.get(i).setBaseCalendar(bases.get(i));
		} catch (com.projity.configuration.CircularDependencyException e) {
			throw new EngineException("That calendar depends on the person's calendar");
		}
	}

	private Dto.Snapshot edit(String id, String key, String label, CalendarChange change) {
		return ops.mutate(id, label, p -> {
			WorkingCalendar dest = resolve(p, key);
			CalendarService s = CalendarService.getInstance();
			WorkingCalendar copy = s.makeScratchCopy(dest);
			try {
				change.apply(copy);
			} catch (InvalidCalendarException e) {
				throw new EngineException(e.getMessage() == null ? "Invalid calendar" : e.getMessage());
			} catch (WorkRangeException e) {
				throw new EngineException("The periods must be in order and must not overlap");
			}
			UndoController undo = key.startsWith("r") ? p.project().getResourcePool().getUndoController() : p.project().getUndoController();
			if (undo != null && undo.getEditSupport() != null) undo.getEditSupport().postEdit(new CalendarEdit(dest, copy));
			s.assignCalendar(dest, copy);
			s.saveAndUpdate(dest);
			refresh(p);
			p.project().setGroupDirty(true);
		});
	}

	/**
	 * Holidays the engine cannot see (D-40). The engine keys each exception on its day's midnight UTC
	 * and finds a day only by that exact key. Some files carry exceptions stored at another hour
	 * (06:00 UTC, for instance): the calendar still lists them, but scheduling never matches them, so
	 * those holidays move no task. This moves each one to midnight of the day it is listed on, keeping
	 * its hours, and drops it when that day already has an exception the engine applies. Returns, per
	 * calendar name, the days that now count; it recalculates the plan only when there are some.
	 */
	/**
	 * Saving a plan and opening it again leaves its people based on a same-named copy of the project
	 * calendar (D-53). The list shows the project's own instance, so holidays added there never reached
	 * the people, and tasks with people ignored them. When both copies have the same week and days,
	 * point the people at the project's instance: nothing moves, and later edits reach them.
	 * Returns how many people were moved.
	 */
	static int unifyTwins(OpenProject p) {
		if (!(p.project().getWorkCalendar() instanceof WorkingCalendar projectCal) || projectCal.getName() == null) return 0;
		Dto.Calendar own = describe(projectCal, "", null, false, 0);
		Map<WorkingCalendar, Boolean> same = new IdentityHashMap<>();
		int n = 0;
		for (ResourceImpl r : Mapper.resources(p.project())) {
			if (!(r.getWorkCalendar() instanceof WorkingCalendar wc) || !(wc.getBaseCalendar() instanceof WorkingCalendar base)) continue;
			if (base == projectCal || !projectCal.getName().equals(base.getName())) continue;
			boolean twin = same.computeIfAbsent(base, b -> {
				Dto.Calendar other = describe(b, "", null, false, 0);
				return other.week().equals(own.week()) && other.exceptions().equals(own.exceptions());
			});
			if (!twin) continue;
			try {
				wc.setBaseCalendar(projectCal);
				n++;
			} catch (com.projity.configuration.CircularDependencyException e) {
				// cannot happen with a base calendar; leave this person as they were
			}
		}
		if (n > 0) refresh(p);
		return n;
	}

	static Map<String, List<Long>> alignExceptions(OpenProject p) {
		Set<WorkingCalendar> cals = java.util.Collections.newSetFromMap(new IdentityHashMap<>());
		withBases(cals, p.project().getWorkCalendar());
		for (ResourceImpl r : Mapper.resources(p.project())) withBases(cals, r.getWorkCalendar());
		for (java.util.Iterator<?> i = p.project().getTaskOutlineIterator(); i.hasNext();)
			if (i.next() instanceof com.projity.pm.task.NormalTask t) withBases(cals, t.getWorkCalendar());
		CalendarService service = CalendarService.getInstance();
		Map<String, List<Long>> moved = new java.util.LinkedHashMap<>();
		for (WorkingCalendar cal : cals) {
			WorkDay[] days = cal.getExceptionDays();
			if (days == null) continue;
			Set<Long> taken = new HashSet<>();
			List<WorkDay> stray = new ArrayList<>();
			for (WorkDay d : days) {
				if (d == null || d.getStart() <= 0 || d.getStart() >= Long.MAX_VALUE / 2) continue; // the engine's sentinels
				if (Math.floorMod(d.getStart(), DAY) == 0) taken.add(d.getStart());
				else stray.add(d);
			}
			for (WorkDay d : stray) {
				long day = Math.floorDiv(d.getStart(), DAY) * DAY;
				cal.removeException(d);
				if (!taken.add(day)) continue; // that day has its own exception already
				WorkDay fixed = new WorkDay(day, day);
				fixed.setWorkingHours((WorkingHours) d.getWorkingHours().clone());
				cal.addOrReplaceException(fixed);
				// listed per day the week would otherwise work: weekends change nothing
				int dayNum = java.time.Instant.ofEpochMilli(day).atZone(java.time.ZoneOffset.UTC).getDayOfWeek().getValue() % 7 + 1;
				if (service.getWeekDay(cal, dayNum).isWorking())
					moved.computeIfAbsent(cal.getName() == null ? "(no name)" : cal.getName(), k -> new ArrayList<>()).add(day);
			}
			if (!stray.isEmpty()) cal.notifyChanged();
		}
		if (!moved.isEmpty()) {
			p.project().setGroupDirty(true);
			refresh(p);
		}
		return moved;
	}

	private static void withBases(Set<WorkingCalendar> out, WorkCalendar cal) {
		for (WorkCalendar c = cal; c instanceof WorkingCalendar wc && out.add(wc); c = wc.getBaseCalendar()) {
		}
	}

	/**
	 * CalendarService.saveAndUpdate only reschedules the users registered on the calendar, and that
	 * registry is empty for calendars loaded from a .pod. Project.invalidateCalendar also keeps each
	 * task's cached schedule, so dependency lags kept the old calendar until the file was reopened
	 * (found comparing with the desktop app). Invalidate every calendar user and run the engine's
	 * full recalculation (Project.recalculate, the desktop "Update" action), which is what opening
	 * the file does.
	 */
	static void refresh(OpenProject p) {
		// A resource calendar caches its base calendar's merged week the first time it is used, and the engine's
		// code to drop that cache when the base changes is commented out (CalendarService.invalidate). Without
		// this, editing the project calendar rescheduled only the tasks without resources (D-29).
		for (ResourceImpl r : Mapper.resources(p.project())) if (r.getWorkCalendar() instanceof WorkingCalendar wc) wc.notifyChanged();
		for (Object o : CalendarService.getInstance().getDerivedCalendars()) if (o instanceof WorkingCalendar wc) wc.notifyChanged();
		for (Object o : CalendarService.getInstance().getBaseCalendars()) if (o instanceof WorkingCalendar wc) wc.notifyChanged();
		for (ResourceImpl r : Mapper.resources(p.project())) r.invalidateCalendar();
		for (java.util.Iterator<?> i = p.project().getTaskOutlineIterator(); i.hasNext();)
			if (i.next() instanceof com.projity.pm.task.NormalTask t) t.invalidateCalendar();
		p.project().invalidateCalendar();
		p.project().recalculate();
		p.project().fireUpdateEvent(Calendars.class, p.project());
	}

	private static WorkingCalendar resolve(OpenProject p, String key) {
		if (key != null && key.startsWith("r") && key.length() > 1) {
			long uid;
			try {
				uid = Long.parseLong(key.substring(1));
			} catch (NumberFormatException e) {
				throw new EngineException.NotFound("Calendar not found: " + key);
			}
			if (((ResourceImpl) Ops.resourceNode(p.project(), uid).getImpl()).getWorkCalendar() instanceof WorkingCalendar wc) return wc;
		}
		WorkingCalendar cal = key == null ? null : BY_KEY.get(key);
		if (cal != null && (cal == p.project().getWorkCalendar() || baseCalendars().contains(cal))) return cal;
		throw new EngineException.NotFound("Calendar not found: " + key);
	}

	private static WorkingCalendar resolveBase(OpenProject p, String key) {
		if (key == null || key.startsWith("r")) throw new EngineException("Choose a base calendar");
		WorkingCalendar cal = resolve(p, key);
		if (resourceCalendars(Engine.get().list()).contains(cal)) throw new EngineException("That is a person's calendar: choose a base calendar");
		return cal;
	}

	@FunctionalInterface
	private interface CalendarChange {
		void apply(WorkingCalendar scratch) throws Exception;
	}
}
