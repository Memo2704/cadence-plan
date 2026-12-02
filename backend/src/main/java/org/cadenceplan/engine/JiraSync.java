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
	private static final java.util.regex.Pattern KEY = java.util.regex.Pattern.compile("[A-Z][A-Z0-9_]*-[0-9]+");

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

	/** Creates or updates one task per issue (and the people who are not resources yet), in one undoable step. */
	public Dto.Snapshot apply(String id, Dto.JiraImport req) {
		if (req.issues() == null || req.issues().isEmpty()) throw new EngineException("No hay incidencias seleccionadas");
		return ops.mutate(id, "Importar de Jira (" + req.issues().size() + ")", p -> {
			NodeModel model = p.project().getTaskOutline();
			Map<String, NormalTask> byKey = tasksByKey(p);
			Map<String, ResourceImpl> resources = resourcesByName(p);
			if (req.createResources()) // 0. the people
				for (Dto.JiraIssue i : req.issues()) {
					if (i.assignee() == null) continue;
					String name = resourceName(i.assignee());
					if (!resources.containsKey(name.toLowerCase(Locale.ROOT)))
						resources.put(name.toLowerCase(Locale.ROOT), (ResourceImpl) ops.newResource(p, name).getImpl());
				}
			Node group = null;
			List<Long> touched = new ArrayList<>();
			Set<String> created = new HashSet<>();
			for (Dto.JiraIssue i : req.issues()) { // 1. the tasks
				NormalTask t = byKey.get(i.key());
				if (t == null) {
					if (group == null) group = group(p, req.group());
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
			for (Dto.JiraIssue i : req.issues()) {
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
			for (Dto.JiraIssue i : req.issues()) {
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
			}
			p.setFocus(touched);
			p.project().setGroupDirty(true);
		});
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
		for (Iterator<?> it = model.iterator(); it.hasNext();) {
			Node n = (Node) it.next();
			if (n.getImpl() instanceof NormalTask t && name.trim().equalsIgnoreCase(t.getName())) return n;
		}
		return ops.newTask(p, root, -1, name.trim());
	}

	private static Map<String, NormalTask> tasksByKey(OpenProject p) {
		Map<String, NormalTask> out = new HashMap<>();
		for (Iterator<?> it = p.project().getTaskOutline().iterator(); it.hasNext();) {
			if (((Node) it.next()).getImpl() instanceof NormalTask t && t.getName() != null) {
				int sep = t.getName().indexOf(SEP);
				if (sep > 0 && KEY.matcher(t.getName().substring(0, sep)).matches()) out.putIfAbsent(t.getName().substring(0, sep), t);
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
