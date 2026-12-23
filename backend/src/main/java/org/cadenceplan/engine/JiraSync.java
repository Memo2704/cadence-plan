/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import com.projity.datatype.Duration;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.dependency.Dependency;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;

/**
 * Brings Jira issues into a plan as tasks. A task belongs to an issue when its name starts
 * with the issue key ("PROJ-12 · Summary"), so importing again updates the same tasks instead of
 * duplicating them. The engine does all the scheduling: the import only types what a user
 * would type (name, resource, duration in hours, deadline, predecessors), as one undo step.
 */
public final class JiraSync {
	public static final String SEP = " · ";
	private static final double HOUR = 3_600_000.0;
	private static final long DAY = 86_400_000L;

	private final Engine engine;
	private final Ops ops;

	public JiraSync(Engine engine, Ops ops) {
		this.engine = engine;
		this.ops = ops;
	}

	/** What importing each issue would do to the plan (nothing is changed). */
	public List<Dto.JiraPreviewItem> preview(String id, List<Dto.JiraIssue> issues) {
		return preview(id, arrange(issues, null), issues);
	}

	/** @param asked the same issues as Jira gave them, to tell what a sub-task takes from its parent (D-59) */
	private List<Dto.JiraPreviewItem> preview(String id, List<Dto.JiraIssue> issues, List<Dto.JiraIssue> asked) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<String, ResourceImpl> resources = resourcesByName(p);
			List<Dto.JiraPreviewItem> out = new ArrayList<>();
			/** said for information only: they do not make an issue an update */
			Map<String, List<String>> notes = new HashMap<>();
			Map<String, Dto.JiraIssue> raw = new HashMap<>();
			for (Dto.JiraIssue i : asked) raw.put(i.key(), i);
			Map<String, String> into = nesting(issues, byKey);
			for (Dto.JiraIssue i : issues) {
				NormalTask t = byKey.get(i.key());
				List<String> changes = new ArrayList<>();
				boolean section = into.containsValue(i.key()) || (t != null && t.isWbsParent());
				if (section) sectionText(i, t, issues, into, raw.get(i.key()), changes, notes);
				Dto.JiraIssue own = raw.get(i.key()), parent = i.parentKey() == null ? null : raw.get(i.parentKey());
				boolean shared = own != null && parent != null && !Objects.equals(own.estimateHours(), i.estimateHours());
				String part = shared ? " (part of " + i.parentKey() + "'s " + fmt(parent.estimateHours()) + " h)" : "";
				String whose = own != null && parent != null && own.assignee() == null && i.assignee() != null ? ", as " + i.parentKey() : "";
				if (t != null && i.parentKey() != null && into.containsKey(i.key())) changes.add("moves inside " + i.parentKey());
				else if (t != null && parent != null && !isInside(t, byKey.get(i.parentKey())))
					notes.computeIfAbsent(i.key(), k -> new ArrayList<>()).add("in the plan outside " + i.parentKey() + ": it stays there");
				if (t == null) {
					if (!section && i.estimateHours() != null) changes.add("duration " + fmt(hours(i.estimateHours())) + " h" + part);
					if (!section && i.assignee() != null) changes.add(assigneeText(resources, i.assignee(), whose));
					if (i.dueDate() != null) changes.add("deadline " + Mapper.dateText(i.dueDate()));
					out.add(new Dto.JiraPreviewItem(i, null, "new", changes));
					continue;
				}
				if (!t.getName().equals(taskName(i)))
					changes.add(typeTag(i.type()) != null && t.getName().equals(plainName(i)) ? "type «" + typeTag(i.type()) + "» at the start of the name" : "name");
				Assignment a = section ? Assignment.NONE : assignment(t, i);
				if (a.to() != null) changes.add(a.change() + whose + (resources.containsKey(a.to().toLowerCase(Locale.ROOT)) ? "" : " (new person)"));
				else if (a.note() != null) notes.computeIfAbsent(i.key(), k -> new ArrayList<>()).add(a.note());
				if (!section && i.estimateHours() != null && Math.abs(Duration.millis(t.getDuration()) / HOUR - hours(i.estimateHours())) > 0.01)
					changes.add("duration " + fmt(Duration.millis(t.getDuration()) / HOUR) + " → " + fmt(hours(i.estimateHours())) + " h" + part);
				if (i.dueDate() != null && t.getDeadline() != i.dueDate()) changes.add("deadline " + Mapper.dateText(i.dueDate()));
				out.add(new Dto.JiraPreviewItem(i, t.getUniqueId(), changes.isEmpty() ? "same" : "update", changes));
			}
			// links count only between issues that end up in the plan: each one is told on the issue
			// that waits when it is being imported, else on the one that goes first (D-56)
			Set<String> keys = new HashSet<>(byKey.keySet());
			Map<String, Integer> row = new HashMap<>();
			for (int k = 0; k < issues.size(); k++) {
				keys.add(issues.get(k).key());
				row.putIfAbsent(issues.get(k).key(), k);
			}
			Map<Integer, List<String>> after = new java.util.TreeMap<>(), before = new java.util.TreeMap<>();
			for (String[] e : links(issues)) {
				if (!keys.contains(e[0]) || !keys.contains(e[1])) continue;
				NormalTask pred = byKey.get(e[0]), succ = byKey.get(e[1]);
				// already linked, or a link the import would leave out (a loop, a phase and its own task)
				if (pred != null && succ != null && (pred == succ || isPredecessor(pred, succ) || pred.dependsOn(succ))) continue;
				if (row.containsKey(e[1])) after.computeIfAbsent(row.get(e[1]), k -> new ArrayList<>()).add(e[0]);
				else before.computeIfAbsent(row.get(e[0]), k -> new ArrayList<>()).add(e[1]);
			}
			for (int k = 0; k < out.size(); k++) {
				Dto.JiraPreviewItem item = out.get(k);
				List<String> changes = new ArrayList<>(item.changes());
				if (after.containsKey(k)) changes.add("after " + String.join(", ", after.get(k)));
				if (before.containsKey(k)) changes.add("before " + String.join(", ", before.get(k)));
				String action = changes.size() > item.changes().size() && "same".equals(item.action()) ? "update" : item.action();
				changes.addAll(notes.getOrDefault(item.issue().key(), List.of()));
				if (changes.size() != item.changes().size()) out.set(k, new Dto.JiraPreviewItem(item.issue(), item.taskUid(), action, changes));
			}
			return out;
		});
	}

	/**
	 * The issues with each sub-task right after its parent, and what a sub-task lacks taken from it
	 * (D-59). The parent becomes a section of the plan, whose effort is the sum of its tasks, so its
	 * own estimate cannot stay on it: the sub-tasks without one share what is left of it, and a
	 * sub-task with nobody assigned goes to the parent's person. Doing it twice changes nothing.
	 *
	 * @param phase the issue all of them hang from, when it is a story and they are its sub-tasks; or null
	 */
	static List<Dto.JiraIssue> arrange(List<Dto.JiraIssue> issues, Dto.JiraIssue phase) {
		Map<String, Dto.JiraIssue> byKey = new HashMap<>();
		for (Dto.JiraIssue i : issues) byKey.put(i.key(), i);
		Map<String, List<Dto.JiraIssue>> subtasks = new HashMap<>();
		for (Dto.JiraIssue i : issues) {
			String parent = parentIn(byKey, i);
			if (parent == null && phase != null && phase.key().equals(i.parentKey())) parent = phase.key();
			if (parent != null) subtasks.computeIfAbsent(parent, k -> new ArrayList<>()).add(i);
		}
		Map<String, Dto.JiraIssue> filled = new HashMap<>();
		for (Map.Entry<String, List<Dto.JiraIssue>> e : subtasks.entrySet()) {
			Dto.JiraIssue parent = byKey.containsKey(e.getKey()) ? byKey.get(e.getKey()) : phase;
			Map<String, Double> shares = shares(parent.estimateHours(), e.getValue());
			for (Dto.JiraIssue s : e.getValue())
				filled.put(s.key(), s.with(shares.getOrDefault(s.key(), s.estimateHours()),
						s.assignee() == null ? parent.assignee() : s.assignee(), s.parentKey()));
		}
		List<Dto.JiraIssue> out = new ArrayList<>();
		for (Dto.JiraIssue i : issues) {
			if (parentIn(byKey, i) != null) continue; // goes after its parent
			out.add(filled.getOrDefault(i.key(), i));
			for (Dto.JiraIssue s : subtasks.getOrDefault(i.key(), List.of())) out.add(filled.get(s.key()));
		}
		return out;
	}

	/** the parent of a sub-task when it is among these issues too (one level: Jira has no sub-tasks of sub-tasks) */
	private static String parentIn(Map<String, Dto.JiraIssue> byKey, Dto.JiraIssue i) {
		Dto.JiraIssue parent = i.parentKey() == null || i.parentKey().equals(i.key()) ? null : byKey.get(i.parentKey());
		return parent == null || (parent.parentKey() != null && byKey.containsKey(parent.parentKey())) ? null : parent.key();
	}

	/**
	 * What each sub-task without an estimate gets of its parent's: an equal part of what the others
	 * leave, in whole hours when there is at least one for each. The odd hours go by key, so another
	 * order in Jira does not change them. Nothing left to share: they stay without an estimate.
	 */
	static Map<String, Double> shares(Double estimate, List<Dto.JiraIssue> subtasks) {
		double left = estimate == null ? 0 : estimate;
		List<String> without = new ArrayList<>();
		for (Dto.JiraIssue s : subtasks) {
			if (s.estimateHours() != null && s.estimateHours() > 0) left -= s.estimateHours();
			else without.add(s.key());
		}
		Map<String, Double> out = new HashMap<>();
		if (without.isEmpty() || left < 0.01) return out;
		without.sort(java.util.Comparator.comparingInt(String::length).thenComparing(java.util.Comparator.naturalOrder()));
		int n = without.size();
		boolean whole = Math.abs(left - Math.rint(left)) < 0.01 && left >= n - 0.01;
		long base = Math.round(left) / n, odd = Math.round(left) % n;
		for (int k = 0; k < n; k++) out.put(without.get(k), whole ? base + (k < odd ? 1 : 0) : left / n);
		return out;
	}

	/**
	 * The sub-tasks that go inside their parent's task, by key, with the parent's key (D-59): the new
	 * ones, and the ones an earlier import left next to it. One placed elsewhere by hand stays there.
	 * The parent has to be in the import too, or be a section already: a query that only brings some
	 * sub-tasks does not turn a task of the plan into a section.
	 */
	private static Map<String, String> nesting(List<Dto.JiraIssue> issues, Map<String, NormalTask> byKey) {
		Map<String, Dto.JiraIssue> here = new HashMap<>();
		for (Dto.JiraIssue i : issues) here.put(i.key(), i);
		Map<String, String> out = new HashMap<>();
		for (Dto.JiraIssue i : issues) {
			String parent = parentIn(here, i);
			if (parent == null && i.parentKey() != null && byKey.get(i.parentKey()) != null && byKey.get(i.parentKey()).isWbsParent())
				parent = i.parentKey();
			if (parent == null) continue;
			NormalTask t = byKey.get(i.key()), p = byKey.get(parent);
			if (t == null || (p != null && p != t && !isInside(t, p) && !isInside(p, t) && t.getWbsParentTask() == p.getWbsParentTask()))
				out.put(i.key(), parent);
		}
		return out;
	}

	private static boolean isInside(NormalTask t, NormalTask section) {
		return section != null && inside(t, section);
	}

	/** What the preview says of an issue whose sub-tasks go inside it (D-59). */
	private static void sectionText(Dto.JiraIssue i, NormalTask t, List<Dto.JiraIssue> issues, Map<String, String> into, Dto.JiraIssue own,
			List<String> changes, Map<String, List<String>> notes) {
		List<Dto.JiraIssue> subtasks = issues.stream().filter(s -> i.key().equals(s.parentKey())).toList();
		String its = subtasks.size() == 1 ? "its sub-task" : "its " + subtasks.size() + " sub-tasks";
		if (t == null) changes.add("a section with " + its);
		else if (!t.isWbsParent()) {
			String who = t.getResourceNames() == null ? "" : t.getResourceNames().trim();
			changes.add("becomes a section with " + its + (who.isEmpty() ? "" : ", no longer assigned to " + who + " itself"));
		}
		if (subtasks.isEmpty() || own == null || own.estimateHours() == null || own.estimateHours() <= 0) return;
		double sum = 0;
		for (Dto.JiraIssue s : subtasks) sum += s.estimateHours() == null ? 0 : s.estimateHours();
		if (Math.abs(sum - own.estimateHours()) > 0.05)
			notes.computeIfAbsent(i.key(), k -> new ArrayList<>())
					.add("estimated at " + fmt(own.estimateHours()) + " h, but its sub-tasks add up to " + fmt(sum) + " h: the sub-tasks count");
	}

	/**
	 * The order the issues' links give, as [goes first, waits] pairs, each pair once: Jira lists a
	 * link on both issues («depends on» on one, «is needed by» on the other), D-56.
	 */
	static List<String[]> links(List<Dto.JiraIssue> issues) {
		java.util.LinkedHashMap<String, String[]> out = new java.util.LinkedHashMap<>();
		Map<String, String> parents = new HashMap<>();
		for (Dto.JiraIssue i : issues) {
			if (i.parentKey() != null) parents.put(i.key(), i.parentKey());
			for (String b : i.before()) if (!b.equals(i.key())) out.putIfAbsent(b + ">" + i.key(), new String[] { b, i.key() });
			for (String a : i.after()) if (!a.equals(i.key())) out.putIfAbsent(i.key() + ">" + a, new String[] { i.key(), a });
		}
		// a section cannot wait for its own task, nor the other way round (D-59)
		out.values().removeIf(e -> e[0].equals(parents.get(e[1])) || e[1].equals(parents.get(e[0])));
		return new ArrayList<>(out.values());
	}

	/**
	 * Who the task should go to, D-56. The person Jira gave at the last import is kept with the task
	 * ({@link #ASSIGNEE_FIELD}), so a refresh can tell a change made in the plan, which stays, from a
	 * change made in Jira, which is brought. Tasks imported before that was kept: the plan's person
	 * stays, and an unassigned task gets Jira's. Phases get nobody (D-42: their work would count twice).
	 *
	 * @param to the person to assign (resource name), or null to leave the task as it is
	 * @param change what the preview says when assigning
	 * @param note what the preview says when the plan keeps its own person
	 */
	private record Assignment(String to, String change, String note) {
		static final Assignment NONE = new Assignment(null, null, null);
	}

	private static Assignment assignment(NormalTask t, Dto.JiraIssue i) {
		if (i.assignee() == null) return Assignment.NONE;
		String jira = resourceName(i.assignee());
		if (jira.isEmpty()) return Assignment.NONE;
		if (t == null) return new Assignment(jira, "assigned to " + jira, null);
		if (t.isWbsParent()) return Assignment.NONE;
		String plan = t.getResourceNames() == null ? "" : t.getResourceNames().trim();
		if (samePerson(plan, jira)) return Assignment.NONE;
		String last = lastAssignee(t);
		if (last == null ? plan.isEmpty() : !samePerson(last, jira))
			return new Assignment(jira, plan.isEmpty() ? "assigned to " + jira : "reassigned to " + jira + " (changed in Jira)", null);
		return new Assignment(null, null, "Jira: " + jira + ", the plan keeps " + (plan.isEmpty() ? "nobody" : plan));
	}

	private static boolean samePerson(String a, String b) {
		return a != null && b != null && a.trim().equalsIgnoreCase(b.trim());
	}

	/**
	 * The task's text field that keeps who Jira had assigned at the last import («Jira assignee:
	 * Ana Pérez», or nothing after the colon when nobody was), D-56. It is saved in the .pod with the
	 * task; desktop ProjectLibre shows it as the Text30 column. A field holding anything else is left alone.
	 */
	static final String ASSIGNEE_FIELD = "Field.customText30";
	static final String ASSIGNEE_TAG = "Jira assignee:";
	private static final int ASSIGNEE_INDEX = 29;

	/** who Jira had assigned at the last import ("" nobody), or null when it was not kept */
	static String lastAssignee(NormalTask t) {
		String v = t.getCustomText(ASSIGNEE_INDEX);
		return v != null && v.startsWith(ASSIGNEE_TAG) ? v.substring(ASSIGNEE_TAG.length()).trim() : null;
	}

	private void keepAssignee(NodeModel model, Node n, NormalTask t, Dto.JiraIssue i) throws Exception {
		if (t.isWbsParent()) return;
		String v = t.getCustomText(ASSIGNEE_INDEX);
		if (v != null && !v.isBlank() && !v.startsWith(ASSIGNEE_TAG)) return; // someone else's use of Text30
		String now = ASSIGNEE_TAG + (i.assignee() == null ? "" : " " + resourceName(i.assignee()));
		if (!now.equals(v)) ops.setField(model, n, ASSIGNEE_FIELD, now);
	}

	/**
	 * What importing an epic's issues would do (D-42): each issue as in {@link #preview}, and the plan
	 * task they could go in: the one carrying the epic's key or, failing that, a placeholder with the
	 * epic's name («Checkout»). The user confirms or picks another one, or a new phase.
	 */
	public Dto.JiraEpic epicPreview(String id, Dto.JiraIssue epic, List<Dto.JiraIssue> children) {
		// a story's own sub-tasks go straight into the phase chosen for it, with what they take from it (D-59)
		List<Dto.JiraIssue> issues = new ArrayList<>();
		for (Dto.JiraIssue i : arrange(children, epic)) issues.add(epic.key().equals(i.parentKey()) ? i.with(i.estimateHours(), i.assignee(), null) : i);
		List<Dto.JiraPreviewItem> preview = preview(id, issues, children);
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Map<String, NormalTask> byKey = tasksByKey(p);
			List<Dto.JiraPreviewItem> items = new ArrayList<>();
			Map<String, String> into = nesting(issues, byKey);
			for (Dto.JiraPreviewItem item : preview) // a section's progress comes from its tasks
				items.add(into.containsValue(item.issue().key()) ? item : withProgress(item, byKey.get(item.issue().key())));
			NormalTask t = byKey.get(epic.key());
			String by = t == null ? null : "key";
			if (t == null && (t = placeholder(p, epic.summary())) != null) by = "name";
			List<Dto.JiraEpicGone> gone = "key".equals(by) ? gone(p, t, epic, children) : List.of();
			return new Dto.JiraEpic(epic, items, t == null ? null : t.getUniqueId(), by, plainName(epic), gone);
		});
	}

	/** The preview item plus the % complete its issue gives, as {@link #apply} sets it with progress (D-44). */
	private static Dto.JiraPreviewItem withProgress(Dto.JiraPreviewItem item, NormalTask t) {
		Double after = percentFrom(item.issue());
		if (after == null || (t != null && t.isWbsParent())) return item;
		double before = t == null ? 0 : t.getPercentComplete();
		boolean done = "done".equals(item.issue().statusCategory());
		if (t == null ? after <= 0.005 : Math.abs(after - before) <= 0.005) return item;
		List<String> changes = new ArrayList<>(item.changes());
		changes.add(t == null ? (done ? "closed in Jira: 100 %" : "progress " + percent(after))
				: (done ? "closed in Jira: progress " : "progress ") + percent(before) + " → " + percent(after));
		return new Dto.JiraPreviewItem(item.issue(), item.taskUid(), "same".equals(item.action()) ? "update" : item.action(), changes);
	}

	/**
	 * Tasks inside the epic's phase whose issue is no longer in the epic (D-44). Only once Jira listed
	 * some of its issues: an empty answer cannot tell a removed issue from a query that found nothing.
	 */
	private static List<Dto.JiraEpicGone> gone(OpenProject p, NormalTask phase, Dto.JiraIssue epic, List<Dto.JiraIssue> children) {
		if (children.isEmpty()) return List.of();
		Set<String> inEpic = new HashSet<>();
		for (Dto.JiraIssue i : children) inEpic.add(i.key());
		List<Dto.JiraEpicGone> out = new ArrayList<>();
		for (Iterator<?> it = p.project().getTaskOutlineIterator(); it.hasNext();) {
			if (!(it.next() instanceof NormalTask t) || t == phase) continue;
			String key = keyOf(t.getName());
			if (key == null || key.equals(epic.key()) || inEpic.contains(key) || !inside(t, phase)) continue;
			out.add(new Dto.JiraEpicGone(t.getUniqueId(), (int) t.getId(), key, t.getName(), t.getPercentComplete()));
		}
		return out;
	}

	private static boolean inside(com.projity.pm.task.Task t, NormalTask phase) {
		for (com.projity.pm.task.Task u = t.getWbsParentTask(); u != null; u = u.getWbsParentTask())
			if (u == phase) return true;
		return false;
	}

	/**
	 * A plan task that stands for the epic: the same name, or else one name containing the other
	 * (five letters at least). Tasks of other Jira issues are not placeholders.
	 */
	private static NormalTask placeholder(OpenProject p, String summary) {
		String s = plain(summary);
		if (s.isEmpty()) return null;
		NormalTask partial = null;
		for (Iterator<?> it = p.project().getTaskOutlineIterator(); it.hasNext();) {
			if (!(it.next() instanceof NormalTask t) || keyOf(t.getName()) != null) continue;
			String n = plain(t.getName());
			if (n.equals(s)) return t;
			if (partial == null && Math.min(n.length(), s.length()) >= 5 && (s.contains(n) || n.contains(s))) partial = t;
		}
		return partial;
	}

	private static String plain(String s) {
		return s == null ? "" : java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "")
				.toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
	}

	/**
	 * The plan task chosen for an epic (D-42) becomes its phase: named with the epic's key, so the
	 * Jira section and later imports find it, and without resources of its own. The engine keeps a
	 * phase's assignments, so a placeholder's estimate would count again on top of its tasks. Its
	 * finish can stay as its deadline (D-43), unless it already has one.
	 */
	private Node target(OpenProject p, Dto.JiraImport req) throws Exception {
		Node n = Ops.taskNode(p.project(), req.groupUid());
		NormalTask t = (NormalTask) n.getImpl();
		NodeModel model = p.project().getTaskOutline();
		// the date promised for the placeholder: once a phase, its finish comes from its tasks (D-43)
		if (Boolean.TRUE.equals(req.keepFinish()) && !t.isWbsParent() && t.getDeadline() == 0)
			ops.setField(model, n, "Field.deadline", t.getEnd());
		if (req.groupKey() != null && keyOf(t.getName()) == null) ops.setField(model, n, "Field.name", req.groupKey() + SEP + t.getName().trim());
		if (t.getResourceNames() != null && !t.getResourceNames().isBlank()) ops.setField(model, n, "Field.resourceNames", "");
		return n;
	}

	/**
	 * The task that gets its issue's sub-tasks (D-59). Like an epic's placeholder (D-42), it keeps no
	 * people of its own: the engine would add their work to the sub-tasks'.
	 */
	private Node section(OpenProject p, NormalTask t) throws Exception {
		Node n = Ops.taskNode(p.project(), t.getUniqueId());
		if (!t.isWbsParent() && t.getResourceNames() != null && !t.getResourceNames().isBlank())
			ops.setField(p.project().getTaskOutline(), n, "Field.resourceNames", "");
		return n;
	}

	/** Creates or updates one task per issue (and the people who are not resources yet), in one undoable step. */
	public Dto.Snapshot apply(String id, Dto.JiraImport req) {
		List<Dto.JiraIssue> issues = req.issues() == null ? List.of() : req.issues();
		List<Long> remove = req.removeUids() == null ? List.of() : req.removeUids();
		if (issues.isEmpty() && remove.isEmpty()) throw new EngineException("No issues selected");
		String label = remove.isEmpty() && req.progress() == null ? "Import from Jira (" + issues.size() + ")"
				: "Bring changes from Jira (" + (issues.size() + remove.size()) + ")";
		return ops.mutate(id, label, p -> {
			NodeModel model = p.project().getTaskOutline();
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<String, ResourceImpl> resources = resourcesByName(p);
			// who each task goes to, decided before anything changes (D-56: a person changed in the plan stays)
			Map<String, String> into = nesting(issues, byKey);
			Map<String, String> assignTo = new HashMap<>();
			for (Dto.JiraIssue i : issues) {
				if (into.containsValue(i.key())) continue; // a section: its people are its sub-tasks' (D-59)
				String to = assignment(byKey.get(i.key()), i).to();
				if (to != null) assignTo.put(i.key(), to);
			}
			if (req.createResources()) // 0. the people
				for (String name : assignTo.values())
					if (!resources.containsKey(name.toLowerCase(Locale.ROOT)))
						resources.put(name.toLowerCase(Locale.ROOT), (ResourceImpl) ops.newResource(p, name).getImpl());
			Node group = null;
			List<Long> touched = new ArrayList<>();
			Set<String> created = new HashSet<>();
			/** where the plan already had a task that gets sub-tasks: they do not start before it did */
			Map<String, Long> sectionStart = new HashMap<>();
			for (String parent : into.values())
				if (byKey.get(parent) != null) sectionStart.put(parent, Math.floorDiv(byKey.get(parent).getStart(), DAY) * DAY);
			List<Dto.JiraIssue> parentsFirst = new ArrayList<>(issues);
			parentsFirst.sort(java.util.Comparator.comparing(i -> into.containsKey(i.key()))); // stable: Jira's order otherwise
			for (Dto.JiraIssue i : parentsFirst) { // 1. the tasks, and the sub-tasks inside their parent's (D-59)
				NormalTask t = byKey.get(i.key());
				String parent = into.get(i.key());
				if (t != null && parent != null) {
					t = (NormalTask) ops.moveInto(p, Ops.taskNode(p.project(), t.getUniqueId()), section(p, byKey.get(parent))).getImpl();
					byKey.put(i.key(), t);
				}
				if (t == null) {
					if (parent == null && group == null) group = req.groupUid() != null ? target(p, req) : group(p, req.group());
					Node n = ops.newTask(p, parent == null ? group : section(p, byKey.get(parent)), -1, taskName(i));
					t = (NormalTask) n.getImpl();
					byKey.put(i.key(), t);
					created.add(i.key());
					if (i.url() != null) ops.setField(model, n, "Field.notes", i.url());
				} else if (!t.getName().equals(taskName(i))) {
					ops.setField(model, Ops.taskNode(p.project(), t.getUniqueId()), "Field.name", taskName(i));
				}
			}
			for (Dto.JiraIssue i : issues) touched.add(byKey.get(i.key()).getUniqueId());
			// 2. the order links give («is blocked by», «depends on», «is needed by»…, D-56) becomes
			// finish-to-start, once every task exists (ids are row numbers). A task already in the plan
			// can be the one that waits. Links the engine would refuse (a loop, a phase and its own
			// task) are left out instead of failing the whole import.
			Map<NormalTask, List<NormalTask>> preds = new java.util.LinkedHashMap<>();
			for (String[] e : links(issues)) {
				NormalTask pred = byKey.get(e[0]), succ = byKey.get(e[1]);
				if (pred == null || succ == null || pred == succ || isPredecessor(pred, succ) || pred.dependsOn(succ)) continue;
				List<NormalTask> list = preds.computeIfAbsent(succ, k -> new ArrayList<>());
				if (!list.contains(pred)) list.add(pred);
			}
			for (Map.Entry<NormalTask, List<NormalTask>> e : preds.entrySet()) {
				NormalTask t = e.getKey();
				List<String> add = new ArrayList<>();
				// the engine's own test for a loop, against the links added so far (it also refuses a phase and its own task)
				for (NormalTask pred : e.getValue()) if (!pred.dependsOn(t)) add.add(String.valueOf(pred.getId()));
				if (add.isEmpty()) continue;
				String current = Mapper.text("Field.predecessors", t);
				String text = (current == null || current.isBlank() ? "" : current + ";") + String.join(";", add);
				try {
					ops.setField(model, Ops.taskNode(p.project(), t.getUniqueId()), "Field.predecessors", text);
				} catch (EngineException refused) {
					// the engine saw a loop we did not: the task keeps the links it had
				}
			}
			// 3. who, how long, until when
			for (Dto.JiraIssue i : issues) {
				NormalTask t = byKey.get(i.key());
				Node n = Ops.taskNode(p.project(), t.getUniqueId());
				String to = assignTo.get(i.key());
				if (to != null) {
					ResourceImpl r = resources.get(to.toLowerCase(Locale.ROOT));
					if (r != null && !Objects.equals(t.getResourceNames(), r.getName()))
						ops.setField(model, n, "Field.resourceNames", r.getName());
				}
				keepAssignee(model, n, t, i);
				// a new task always gets it: 8 h equals the default duration, but is no longer "estimated" (1 day?)
				if (i.estimateHours() != null && !t.isWbsParent()
						&& (created.contains(i.key()) || Math.abs(Duration.millis(t.getDuration()) / HOUR - hours(i.estimateHours())) > 0.01))
					ops.setField(model, n, "Field.duration", hoursText(hours(i.estimateHours())));
				if (i.dueDate() != null && t.getDeadline() != i.dueDate()) ops.setField(model, n, "Field.deadline", i.dueDate());
				// new tasks only: the plan's own dates for tasks already in it stay as they are
				if (req.startNotBefore() != null && created.contains(i.key()) && !t.isWbsParent())
					ops.setField(model, n, "Field.start", Math.max(req.startNotBefore(), sectionStart.getOrDefault(into.get(i.key()), Long.MIN_VALUE)));
				// where the issue stands in Jira (D-44): done is 100 %, time logged gives logged ÷ (logged + remaining)
				Double pct = Boolean.TRUE.equals(req.progress()) && !t.isWbsParent() ? percentFrom(i) : null;
				if (pct != null && Math.abs(pct - t.getPercentComplete()) > 0.005) ops.setField(model, n, "Field.percentComplete", pct);
			}
			// 4. tasks whose issue left the epic (D-44), in the same undo step
			List<Node> gone = new ArrayList<>();
			for (Long uid : remove) {
				gone.add(Ops.taskNode(p.project(), uid));
				touched.remove(uid);
			}
			// sub-tasks go with their section when both left (D-59)
			List<Node> all = List.copyOf(gone);
			gone.removeIf(n -> all.stream().anyMatch(o -> o != n && inside((NormalTask) n.getImpl(), (NormalTask) o.getImpl())));
			if (!gone.isEmpty()) model.remove(gone, NodeModel.NORMAL);
			p.setFocus(touched);
			p.project().setGroupDirty(true);
		});
	}

	/** Keys of the issues the plan already has a task for. */
	public List<String> keys(String id) {
		return engine.call(() -> new ArrayList<>(new java.util.TreeSet<>(tasksByKey(engine.find(id)).keySet())));
	}

	/**
	 * What refreshing the plan's Jira tasks would change (nothing is changed). Jira says where
	 * each issue stands; the plan gets it as % complete, and optionally as work: done is 100 %,
	 * time logged gives logged ÷ (logged + remaining), like Jira's own progress bar, and an issue
	 * not started with nothing logged is 0 %.
	 */
	public List<Dto.JiraProgressItem> progressPreview(String id, List<Dto.JiraIssue> issues) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Map<String, Dto.JiraIssue> found = new HashMap<>();
			for (Dto.JiraIssue i : issues) found.put(i.key(), i);
			Map<Long, Dto.Task> tasks = new HashMap<>();
			for (Dto.Task t : Mapper.snapshot(p).tasks()) tasks.put(t.uid(), t);
			List<Dto.JiraProgressItem> out = new ArrayList<>();
			Map<String, NormalTask> byKey = new java.util.TreeMap<>(tasksByKey(p));
			for (Map.Entry<String, NormalTask> e : byKey.entrySet()) {
				Dto.Task t = tasks.get(e.getValue().getUniqueId());
				if (t != null) out.add(progressItem(e.getKey(), t, found.get(e.getKey())));
			}
			// plan order
			out.sort(java.util.Comparator.comparingLong(i -> tasks.get(i.taskUid()).id()));
			return out;
		});
	}

	/** Applies what {@link #progressPreview} shows for these issues, in one undoable step. */
	public Dto.Snapshot applyProgress(String id, Dto.JiraProgressRequest req) {
		if (req.issues() == null || req.issues().isEmpty()) throw new EngineException("No tasks selected");
		return ops.mutate(id, "Update from Jira (" + req.issues().size() + ")", p -> {
			NodeModel model = p.project().getTaskOutline();
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<Long, Dto.Task> tasks = new HashMap<>();
			for (Dto.Task t : Mapper.snapshot(p).tasks()) tasks.put(t.uid(), t);
			List<Long> touched = new ArrayList<>();
			for (Dto.JiraIssue i : req.issues()) {
				NormalTask nt = byKey.get(i.key());
				if (nt == null) continue;
				Dto.JiraProgressItem item = progressItem(i.key(), tasks.get(nt.getUniqueId()), i);
				if (!"update".equals(item.action())) continue;
				Node n = Ops.taskNode(p.project(), nt.getUniqueId());
				boolean changed = false;
				// work first: the % then applies to the new work, so actual work equals the time logged
				if (req.updateWork() && item.workAfter() != null && Math.abs(item.workAfter() - item.workBefore()) > 0.05) {
					ops.setField(model, n, "Field.work", hoursText(item.workAfter()));
					changed = true;
				}
				if (item.percentAfter() != null && Math.abs(item.percentAfter() - item.percentBefore()) > 0.005) {
					ops.setField(model, n, "Field.percentComplete", item.percentAfter());
					changed = true;
				}
				if (changed) touched.add(nt.getUniqueId());
			}
			if (req.statusDate() != null) ops.setProjectField(p, "statusDate", req.statusDate());
			p.setFocus(touched);
			p.project().setGroupDirty(true);
		});
	}

	private static Dto.JiraProgressItem progressItem(String key, Dto.Task t, Dto.JiraIssue i) {
		double pct = t.percentComplete(), work = t.workHours();
		if (i == null)
			return new Dto.JiraProgressItem(key, t.uid(), t.name(), null, pct, null, work, null, "missing",
					List.of("not in Jira (deleted, moved or not allowed to see it)"));
		if (t.summary())
			return new Dto.JiraProgressItem(key, t.uid(), t.name(), i, pct, null, work, null, "skip",
					List.of("it is a phase: its progress comes from the tasks it holds"));
		Double after = percentFrom(i);
		boolean hasWork = work > 0 && t.resourceNames() != null && !t.resourceNames().isBlank();
		Double workAfter = hasWork ? workFrom(i) : null;
		List<String> changes = new ArrayList<>();
		if (after != null && Math.abs(after - pct) > 0.005) changes.add("progress " + percent(pct) + " → " + percent(after));
		if (workAfter != null && Math.abs(workAfter - work) > 0.05) changes.add("work " + fmt(work) + " → " + fmt(workAfter) + " h");
		String action = changes.isEmpty() ? (after == null && workAfter == null ? "skip" : "same") : "update";
		if (after == null) {
			boolean logged = i.spentHours() != null && i.spentHours() > 0;
			changes.add(logged ? "time logged with no remaining estimate: progress cannot be worked out"
					: "in progress with no time logged: progress does not change");
		}
		return new Dto.JiraProgressItem(key, t.uid(), t.name(), i, pct, after, work, workAfter, action, changes);
	}

	/** % complete from Jira (0..1), or null when Jira does not say */
	public static Double percentFrom(Dto.JiraIssue i) {
		boolean done = "done".equals(i.statusCategory());
		if (done) return 1.0;
		double spent = i.spentHours() == null ? 0 : i.spentHours();
		if (spent > 0) {
			Double remaining = remaining(i);
			if (remaining == null || spent + remaining <= 0) return null;
			// not done yet: never 100 %, and logged time always shows
			return Math.max(0.01, Math.min(0.99, spent / (spent + remaining)));
		}
		return "new".equals(i.statusCategory()) ? 0.0 : null;
	}

	/** work in hours from Jira: logged + remaining, or null when Jira does not say */
	static Double workFrom(Dto.JiraIssue i) {
		double spent = i.spentHours() == null ? 0 : i.spentHours();
		Double remaining = "done".equals(i.statusCategory()) ? Double.valueOf(0) : remaining(i);
		if (remaining == null || spent + remaining <= 0) return null;
		return Math.round((spent + remaining) * 10) / 10.0;
	}

	/** Jira's remaining estimate, or what is left of the original one */
	private static Double remaining(Dto.JiraIssue i) {
		if (i.remainingHours() != null) return i.remainingHours();
		if (i.estimateHours() == null) return null;
		return Math.max(0, i.estimateHours() - (i.spentHours() == null ? 0 : i.spentHours()));
	}

	/** hours as the engine parses them: its number format follows the system language (1,5 in Spanish) */
	static String hoursText(double h) {
		double r = Math.round(h * 100) / 100.0;
		return (r == Math.rint(r) ? String.valueOf((long) r) : java.text.NumberFormat.getNumberInstance().format(r)) + "h";
	}

	private static String percent(double v) {
		return Math.round(v * 100) + " %";
	}

	/** "[Bug] PROJ-12 · Summary": the issue type first, so a glance tells bugs from tasks (D-56) */
	static String taskName(Dto.JiraIssue i) {
		String type = typeTag(i.type());
		return (type == null ? "" : "[" + type + "] ") + plainName(i);
	}

	/** "PROJ-12 · Summary", the name before D-56 and still the name of an epic's phase */
	static String plainName(Dto.JiraIssue i) {
		return i.key() + SEP + (i.summary() == null ? "" : i.summary().trim());
	}

	/** Jira's issue type as it goes in a name («Bug», «Story», «Sub-task»), or null */
	static String typeTag(String type) {
		if (type == null) return null;
		String t = type.replaceAll("[\\[\\]]", " ").replaceAll("\\s+", " ").trim();
		return t.isEmpty() || t.length() > 40 ? null : t;
	}

	/** Jira's "Last, First" display names become "First Last"; ; [ ] are list syntax for the engine. */
	static String resourceName(String displayName) {
		String n = displayName.trim();
		java.util.regex.Matcher m = java.util.regex.Pattern.compile("^([^,]+),\\s*(.+)$").matcher(n);
		if (m.matches()) n = m.group(2) + " " + m.group(1);
		return n.replaceAll("[;\\[\\]]", " ").replaceAll("\\s+", " ").trim();
	}

	/** an estimate as a task's length: to the minute or so (sub-tasks of 30 min or 1.5 h, D-59); an estimate of 0 is one hour */
	static double hours(double h) {
		return h < 0.005 ? 1 : Math.max(0.01, Math.round(h * 100) / 100.0);
	}

	private static String assigneeText(Map<String, ResourceImpl> resources, String assignee, String whose) {
		String name = resourceName(assignee);
		return "assigned to " + name + whose + (resources.containsKey(name.toLowerCase(Locale.ROOT)) ? "" : " (new person)");
	}

	private static String fmt(double h) {
		double r = Math.round(h * 100) / 100.0;
		return r == Math.rint(r) ? String.valueOf((long) r) : String.valueOf(r);
	}

	private static boolean isPredecessor(NormalTask pred, NormalTask succ) {
		for (Object o : succ.getPredecessorList())
			if (((Dependency) o).getPredecessor() == pred) return true;
		return false;
	}

	/** The summary task new issues go under: found by name, or created at the end of the plan. */
	private Node group(OpenProject p, String name) throws Exception {
		NodeModel model = p.project().getTaskOutline();
		Node root = (Node) model.getRoot();
		if (name == null || name.isBlank()) return root;
		NormalTask byKey = keyOf(name) == null ? null : tasksByKey(p).get(keyOf(name)); // an epic's task, whatever its name now
		if (byKey != null) return Ops.taskNode(p.project(), byKey.getUniqueId());
		for (Iterator<?> it = model.iterator(); it.hasNext();) {
			Node n = (Node) it.next();
			if (n.getImpl() instanceof NormalTask t && name.trim().equalsIgnoreCase(t.getName())) return n;
		}
		return ops.newTask(p, root, -1, name.trim());
	}

	/**
	 * The Jira key a task name starts with, or null. Besides the names the import writes
	 * («[Bug] WEB-12 · Summary», «WEB-12 · Summary» before D-56), it accepts what pasting from Jira
	 * gives: tabs or spaces around the key, brackets, and any separator after it («\tWEB-12\t[API] …»,
	 * «[WEB-12] …»), D-38. One bracketed word may come first: the issue type, D-56.
	 */
	public static String keyOf(String name) {
		if (name == null) return null;
		java.util.regex.Matcher m = KEY_AT_START.matcher(name);
		return m.find() ? m.group(1) : null;
	}

	private static final java.util.regex.Pattern KEY_AT_START = java.util.regex.Pattern
			.compile("^\\s*(?:\\[[^\\[\\]]{1,40}\\]\\s*)?[\\s\\[(]*([A-Z][A-Z0-9_]*-[0-9]+)(?![A-Za-z0-9])");

	private static Map<String, NormalTask> tasksByKey(OpenProject p) {
		Map<String, NormalTask> out = new HashMap<>();
		for (Iterator<?> it = p.project().getTaskOutline().iterator(); it.hasNext();) {
			if (((Node) it.next()).getImpl() instanceof NormalTask t) {
				String key = keyOf(t.getName());
				if (key != null) out.putIfAbsent(key, t);
			}
		}
		return out;
	}

	private static Map<String, ResourceImpl> resourcesByName(OpenProject p) {
		Map<String, ResourceImpl> out = new HashMap<>();
		for (ResourceImpl r : Mapper.resources(p.project()))
			if (r.getName() != null) out.putIfAbsent(r.getName().trim().toLowerCase(Locale.ROOT), r);
		return out;
	}
}
