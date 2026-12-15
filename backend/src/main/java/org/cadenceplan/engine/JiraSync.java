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

	private final Engine engine;
	private final Ops ops;

	public JiraSync(Engine engine, Ops ops) {
		this.engine = engine;
		this.ops = ops;
	}

	/** What importing each issue would do to the plan (nothing is changed). */
	public List<Dto.JiraPreviewItem> preview(String id, List<Dto.JiraIssue> issues) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<String, ResourceImpl> resources = resourcesByName(p);
			List<Dto.JiraPreviewItem> out = new ArrayList<>();
			for (Dto.JiraIssue i : issues) {
				NormalTask t = byKey.get(i.key());
				List<String> changes = new ArrayList<>();
				if (t == null) {
					if (i.estimateHours() != null) changes.add("duración " + hours(i.estimateHours()) + " h");
					if (i.assignee() != null) changes.add(assigneeText(resources, i.assignee()));
					if (i.dueDate() != null) changes.add("fecha límite " + Mapper.dateText(i.dueDate()));
					out.add(new Dto.JiraPreviewItem(i, null, "new", changes));
					continue;
				}
				if (!t.getName().equals(taskName(i))) changes.add("nombre");
				if (i.assignee() != null && !Objects.equals(t.getResourceNames(), resourceName(i.assignee())))
					changes.add(assigneeText(resources, i.assignee()).replace("asignada a", "reasignada a"));
				if (i.estimateHours() != null && Math.abs(Duration.millis(t.getDuration()) / HOUR - hours(i.estimateHours())) > 0.01)
					changes.add("duración " + fmt(Duration.millis(t.getDuration()) / HOUR) + " → " + hours(i.estimateHours()) + " h");
				if (i.dueDate() != null && t.getDeadline() != i.dueDate()) changes.add("fecha límite " + Mapper.dateText(i.dueDate()));
				out.add(new Dto.JiraPreviewItem(i, t.getUniqueId(), changes.isEmpty() ? "same" : "update", changes));
			}
			// links count only between issues that end up in the plan
			Set<String> keys = new HashSet<>(byKey.keySet());
			for (Dto.JiraIssue i : issues) keys.add(i.key());
			for (int k = 0; k < out.size(); k++) {
				Dto.JiraPreviewItem item = out.get(k);
				NormalTask t = item.taskUid() == null ? null : byKey.get(item.issue().key());
				List<String> links = new ArrayList<>();
				for (String b : item.issue().blockedBy())
					if (keys.contains(b) && (t == null || byKey.get(b) == null || !isPredecessor(byKey.get(b), t))) links.add(b);
				if (links.isEmpty()) continue;
				List<String> changes = new ArrayList<>(item.changes());
				changes.add("después de " + String.join(", ", links));
				out.set(k, new Dto.JiraPreviewItem(item.issue(), item.taskUid(), "same".equals(item.action()) ? "update" : item.action(), changes));
			}
			return out;
		});
	}

	/**
	 * What importing an epic's issues would do (D-42): each issue as in {@link #preview}, and the plan
	 * task they could go in: the one carrying the epic's key or, failing that, a placeholder with the
	 * epic's name («Checkout»). The user confirms or picks another one, or a new phase.
	 */
	public Dto.JiraEpic epicPreview(String id, Dto.JiraIssue epic, List<Dto.JiraIssue> children) {
		List<Dto.JiraPreviewItem> preview = preview(id, children);
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Map<String, NormalTask> byKey = tasksByKey(p);
			List<Dto.JiraPreviewItem> items = new ArrayList<>();
			for (Dto.JiraPreviewItem item : preview) items.add(withProgress(item, byKey.get(item.issue().key())));
			NormalTask t = byKey.get(epic.key());
			String by = t == null ? null : "key";
			if (t == null && (t = placeholder(p, epic.summary())) != null) by = "name";
			List<Dto.JiraEpicGone> gone = "key".equals(by) ? gone(p, t, epic, children) : List.of();
			return new Dto.JiraEpic(epic, items, t == null ? null : t.getUniqueId(), by, taskName(epic), gone);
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
		changes.add(t == null ? (done ? "cerrada en Jira: 100 %" : "avance " + percent(after))
				: (done ? "cerrada en Jira: avance " : "avance ") + percent(before) + " → " + percent(after));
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

	/** Creates or updates one task per issue (and the people who are not resources yet), in one undoable step. */
	public Dto.Snapshot apply(String id, Dto.JiraImport req) {
		List<Dto.JiraIssue> issues = req.issues() == null ? List.of() : req.issues();
		List<Long> remove = req.removeUids() == null ? List.of() : req.removeUids();
		if (issues.isEmpty() && remove.isEmpty()) throw new EngineException("No hay incidencias seleccionadas");
		String label = remove.isEmpty() && req.progress() == null ? "Importar de Jira (" + issues.size() + ")"
				: "Traer cambios de Jira (" + (issues.size() + remove.size()) + ")";
		return ops.mutate(id, label, p -> {
			NodeModel model = p.project().getTaskOutline();
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<String, ResourceImpl> resources = resourcesByName(p);
			if (req.createResources()) // 0. the people
				for (Dto.JiraIssue i : issues) {
					if (i.assignee() == null) continue;
					String name = resourceName(i.assignee());
					if (!resources.containsKey(name.toLowerCase(Locale.ROOT)))
						resources.put(name.toLowerCase(Locale.ROOT), (ResourceImpl) ops.newResource(p, name).getImpl());
				}
			Node group = null;
			List<Long> touched = new ArrayList<>();
			Set<String> created = new HashSet<>();
			for (Dto.JiraIssue i : issues) { // 1. the tasks
				NormalTask t = byKey.get(i.key());
				if (t == null) {
					if (group == null) group = req.groupUid() != null ? target(p, req) : group(p, req.group());
					Node n = ops.newTask(p, group, -1, taskName(i));
					t = (NormalTask) n.getImpl();
					byKey.put(i.key(), t);
					created.add(i.key());
					if (i.url() != null) ops.setField(model, n, "Field.notes", i.url());
				} else if (!t.getName().equals(taskName(i))) {
					ops.setField(model, Ops.taskNode(p.project(), t.getUniqueId()), "Field.name", taskName(i));
				}
				touched.add(t.getUniqueId());
			}
			// 2. "is blocked by" becomes finish-to-start, once every task exists (ids are row numbers)
			for (Dto.JiraIssue i : issues) {
				NormalTask t = byKey.get(i.key());
				List<String> add = new ArrayList<>();
				for (String b : i.blockedBy()) {
					NormalTask pred = byKey.get(b);
					if (pred != null && pred != t && !isPredecessor(pred, t)) add.add(String.valueOf(pred.getId()));
				}
				if (add.isEmpty()) continue;
				String current = Mapper.text("Field.predecessors", t);
				String text = (current == null || current.isBlank() ? "" : current + ";") + String.join(";", add);
				ops.setField(model, Ops.taskNode(p.project(), t.getUniqueId()), "Field.predecessors", text);
			}
			// 3. who, how long, until when
			for (Dto.JiraIssue i : issues) {
				NormalTask t = byKey.get(i.key());
				Node n = Ops.taskNode(p.project(), t.getUniqueId());
				if (i.assignee() != null) {
					ResourceImpl r = resources.get(resourceName(i.assignee()).toLowerCase(Locale.ROOT));
					if (r != null && !Objects.equals(t.getResourceNames(), r.getName()))
						ops.setField(model, n, "Field.resourceNames", r.getName());
				}
				// a new task always gets it: 8 h equals the default duration, but is no longer "estimated" (1 day?)
				if (i.estimateHours() != null
						&& (created.contains(i.key()) || Math.abs(Duration.millis(t.getDuration()) / HOUR - hours(i.estimateHours())) > 0.01))
					ops.setField(model, n, "Field.duration", hours(i.estimateHours()) + "h");
				if (i.dueDate() != null && t.getDeadline() != i.dueDate()) ops.setField(model, n, "Field.deadline", i.dueDate());
				// new tasks only: the plan's own dates for tasks already in it stay as they are
				if (req.startNotBefore() != null && created.contains(i.key())) ops.setField(model, n, "Field.start", req.startNotBefore());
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
		if (req.issues() == null || req.issues().isEmpty()) throw new EngineException("No hay tareas seleccionadas");
		return ops.mutate(id, "Actualizar desde Jira (" + req.issues().size() + ")", p -> {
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
					List.of("no está en Jira (borrada, movida o sin permiso para verla)"));
		if (t.summary())
			return new Dto.JiraProgressItem(key, t.uid(), t.name(), i, pct, null, work, null, "skip",
					List.of("es una fase: su avance sale de las tareas que contiene"));
		Double after = percentFrom(i);
		boolean hasWork = work > 0 && t.resourceNames() != null && !t.resourceNames().isBlank();
		Double workAfter = hasWork ? workFrom(i) : null;
		List<String> changes = new ArrayList<>();
		if (after != null && Math.abs(after - pct) > 0.005) changes.add("avance " + percent(pct) + " → " + percent(after));
		if (workAfter != null && Math.abs(workAfter - work) > 0.05) changes.add("trabajo " + fmt(work) + " → " + fmt(workAfter) + " h");
		String action = changes.isEmpty() ? (after == null && workAfter == null ? "skip" : "same") : "update";
		if (after == null) {
			boolean logged = i.spentHours() != null && i.spentHours() > 0;
			changes.add(logged ? "tiempo cargado sin estimación restante: el avance no se puede calcular"
					: "en curso sin tiempo cargado: el avance no cambia");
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
		double r = Math.round(h * 10) / 10.0;
		return (r == Math.rint(r) ? String.valueOf((long) r) : java.text.NumberFormat.getNumberInstance().format(r)) + "h";
	}

	private static String percent(double v) {
		return Math.round(v * 100) + " %";
	}

	/** "PROJ-12 · Summary" */
	static String taskName(Dto.JiraIssue i) {
		return i.key() + SEP + (i.summary() == null ? "" : i.summary().trim());
	}

	/** Jira's "Last, First" display names become "First Last"; ; [ ] are list syntax for the engine. */
	static String resourceName(String displayName) {
		String n = displayName.trim();
		java.util.regex.Matcher m = java.util.regex.Pattern.compile("^([^,]+),\\s*(.+)$").matcher(n);
		if (m.matches()) n = m.group(2) + " " + m.group(1);
		return n.replaceAll("[;\\[\\]]", " ").replaceAll("\\s+", " ").trim();
	}

	/** whole hours, at least one (the engine's duration text) */
	static long hours(double h) {
		return Math.max(1, Math.round(h));
	}

	private static String assigneeText(Map<String, ResourceImpl> resources, String assignee) {
		String name = resourceName(assignee);
		return "asignada a " + name + (resources.containsKey(name.toLowerCase(Locale.ROOT)) ? "" : " (recurso nuevo)");
	}

	private static String fmt(double h) {
		return h == Math.rint(h) ? String.valueOf((long) h) : String.format(Locale.ROOT, "%.1f", h);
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
	 * («WEB-12 · Summary»), it accepts what pasting from Jira gives: tabs or spaces around the key,
	 * brackets, and any separator after it («\tWEB-12\t[API] …», «[WEB-12] …»), D-38.
	 */
	public static String keyOf(String name) {
		if (name == null) return null;
		java.util.regex.Matcher m = KEY_AT_START.matcher(name);
		return m.find() ? m.group(1) : null;
	}

	private static final java.util.regex.Pattern KEY_AT_START = java.util.regex.Pattern
			.compile("^[\\s\\[(]*([A-Z][A-Z0-9_]*-[0-9]+)(?![A-Za-z0-9])");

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
