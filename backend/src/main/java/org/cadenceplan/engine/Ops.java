package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import com.projity.configuration.Configuration;
import com.projity.field.Field;
import com.projity.field.FieldParseException;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.NodeFactory;
import com.projity.grouping.core.model.NodeModel;
import com.projity.options.CalendarOption;
import com.projity.pm.assignment.Assignment;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;
import com.projity.pm.task.Project;
import com.projity.undo.ModelFieldEdit;

/**
 * Edits go through the same NodeModel / Field calls the desktop spreadsheet uses
 * (SpreadSheetModel.setValueAt, ViewNodeModelCache.newNode/indentNodes/deleteNodes), so
 * scheduling, costing and dependency logic stay in the engine.
 */
public final class Ops {
	/** Editable task columns: JSON key -> engine field id. */
	public static final Map<String, String> TASK_FIELDS = Map.ofEntries(
			Map.entry("name", "Field.name"),
			Map.entry("duration", "Field.duration"),
			Map.entry("start", "Field.start"),
			Map.entry("finish", "Field.finish"),
			Map.entry("percentComplete", "Field.percentComplete"),
			Map.entry("predecessors", "Field.predecessors"),
			Map.entry("resourceNames", "Field.resourceNames"),
			Map.entry("notes", "Field.notes"),
			Map.entry("calendar", "Field.taskCalendar"),
			Map.entry("levelingDelay", "Field.levelingDelay"),
			Map.entry("work", "Field.work"),
			Map.entry("taskType", "Field.taskType"),
			Map.entry("effortDriven", "Field.effortDriven"),
			Map.entry("deadline", "Field.deadline"));

	public static final Map<String, String> RESOURCE_FIELDS = Map.ofEntries(
			Map.entry("name", "Field.name"),
			Map.entry("initials", "Field.initials"),
			Map.entry("group", "Field.group"),
			Map.entry("email", "Field.emailAddress"),
			Map.entry("maxUnits", "Field.maximumUnits"),
			Map.entry("standardRate", "Field.standardRate"),
			Map.entry("costPerUse", "Field.costPerUse"));

	private final Engine engine;

	public Ops(Engine engine) {
		this.engine = engine;
	}

	public Dto.Snapshot snapshot(String id) {
		return engine.call(() -> Mapper.snapshot(engine.find(id)));
	}

	/** Runs an edit as one undoable step and answers with the recalculated project. */
	Dto.Snapshot mutate(String id, String label, Edit edit) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			p.journal().record(label, () -> {
				edit.apply(p);
				return null;
			});
			p.touch();
			return Mapper.snapshot(p);
		});
	}

	@FunctionalInterface
	interface Edit {
		void apply(OpenProject p) throws Exception;
	}

	public Dto.Snapshot undo(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			if (!p.journal().undo()) throw new EngineException("Nothing to undo");
			p.touch();
			Calendars.refresh(p); // CalendarEdit.undo only reschedules registered calendar users
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot redo(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			if (!p.journal().redo()) throw new EngineException("Nothing to redo");
			p.touch();
			Calendars.refresh(p);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot renameProject(String id, String name) {
		return updateProject(id, Map.of("name", name == null ? "" : name));
	}

	/** Project information, as in the desktop "Project Information" dialog: JSON key -> engine field. */
	public static final Map<String, String> PROJECT_FIELDS = Map.ofEntries(
			Map.entry("name", "Field.name"),
			Map.entry("manager", "Field.manager"),
			Map.entry("notes", "Field.notes"),
			Map.entry("start", "Field.startDate"),
			Map.entry("statusDate", "Field.statusDate"));

	/**
	 * Edits project fields through the engine's Field API, like ProjectInformationDialog does
	 * (Project.setStartDate moves the start constraint and the schedule follows). One undo step.
	 */
	public Dto.Snapshot updateProject(String id, Map<String, Object> changes) {
		return mutate(id, "Edit project", p -> {
			for (Map.Entry<String, Object> c : changes.entrySet()) setProjectField(p, c.getKey(), c.getValue());
			p.project().setGroupDirty(true);
		});
	}

	/** One project field, as an undo edit of the step that is being recorded. */
	void setProjectField(OpenProject p, String key, Object value) {
		Project project = p.project();
		String fieldId = PROJECT_FIELDS.get(key);
		if (fieldId == null) throw new EngineException("Project field not editable: " + key);
		if ("name".equals(key)) {
			String name = value == null ? "" : value.toString().trim();
			if (name.isEmpty()) throw new EngineException("The name cannot be empty");
			if (engine.nameTaken(name, p)) throw new EngineException("Another open plan is already called «" + name + "»");
			value = name;
		}
		Field field = Configuration.getFieldFromId(fieldId);
		if (field.isReadOnly(project, null)) throw new EngineException("Read-only field: " + field.getName());
		Object old = field.getValue(project, null);
		try {
			if (field.isDate() && value instanceof Number n) field.setValue(project, this, Long.valueOf(n.longValue()), null);
			else field.setText(project, value == null ? "" : value.toString(), null);
		} catch (FieldParseException e) {
			throw new EngineException("Invalid value for " + field.getName() + ": " + value, e);
		}
		Object now = field.getValue(project, null);
		com.projity.undo.UndoController undo = project.getUndoController();
		if (undo != null && undo.getEditSupport() != null)
			undo.getEditSupport().postEdit(new com.projity.undo.FieldEdit(field, project, now, old, this, null));
	}

	/** Inserts a task after {@code afterUid} (or at the end of {@code parentUid}'s children). */
	public Dto.Snapshot addTask(String id, String name, Long parentUid, Long afterUid) {
		return mutate(id, "Insert task", p -> {
			NodeModel model = p.project().getTaskOutline();
			Node parent = parentUid == null ? (Node) model.getRoot() : taskNode(p.project(), parentUid);
			int position = -1;
			if (afterUid != null) {
				Node after = taskNode(p.project(), afterUid);
				parent = model.getParent(after);
				position = parent.getIndex(after) + 1;
			}
			Node created = newTask(p, parent, position, name);
			if (created != null && created.getImpl() instanceof NormalTask t) p.setFocus(List.of(t.getUniqueId()));
		});
	}

	/** Creates a task under {@code parent} at {@code position} (-1: last), inside a mutation. */
	Node newTask(OpenProject p, Node parent, int position, String name) throws FieldParseException {
		NodeModel model = p.project().getTaskOutline();
		Node voidNode = blankRow(model, parent, position);
		Field nameField = Configuration.getFieldFromId("Field.name");
		return model.replaceImplAndSetFieldValue(voidNode, null, nameField, this,
				name == null || name.isBlank() ? "New task" : name, null, NodeModel.NORMAL);
	}

	public Dto.Snapshot updateTask(String id, long uid, Map<String, Object> changes) {
		return mutate(id, "Edit task", p -> {
			Node node = taskNode(p.project(), uid);
			NodeModel model = p.project().getTaskOutline();
			long work = keepsWork(node, changes) ? Math.round(((NormalTask) node.getImpl()).getWork()) : -1;
			for (Map.Entry<String, Object> c : changes.entrySet()) {
				String fieldId = TASK_FIELDS.get(c.getKey());
				if (fieldId == null) throw new EngineException("Task field not editable: " + c.getKey());
				setField(model, node, fieldId, c.getValue());
			}
			if (work >= 0) restoreWork(model, node, work);
		});
	}

	/**
	 * An effort-driven task keeps its work when its resources change (D-41). The engine does that when
	 * resources are added (60 days for one person become 20 for three), but when some are removed it
	 * keeps the duration instead, so the work is lost: back to no resources, that task stayed at 20
	 * days. Not for tasks already under way, nor when the same edit sets the work or duration itself.
	 */
	private static boolean keepsWork(Node node, Map<String, Object> changes) {
		return changes.containsKey("resourceNames") && !changes.containsKey("work") && !changes.containsKey("duration")
				&& node.getImpl() instanceof NormalTask t && t.isEffortDriven() && t.getPercentComplete() == 0 && t.getWork() > 0;
	}

	private void restoreWork(NodeModel model, Node node, long work) throws FieldParseException {
		NormalTask t = (NormalTask) node.getImpl();
		if (Math.abs(t.getWork() - work) < 60_000L) return; // the engine kept it (resources added)
		if (t.hasRealAssignments()) {
			setField(model, node, "Field.work", amount(work, 3_600_000L, "h"));
		} else { // no resources left: the task's duration holds the work again, at one person full time
			long day = Math.round(CalendarOption.getInstance().getHoursPerDay() * 3_600_000L);
			setField(model, node, "Field.duration", work % day == 0 ? amount(work, day, "d") : amount(work, 3_600_000L, "h"));
		}
	}

	/** "60d", "480h", or whole minutes when it is not a whole number of the unit: no decimal separator to misread */
	private static String amount(long ms, long unit, String symbol) {
		return ms % unit == 0 ? ms / unit + symbol : Math.round(ms / 60_000.0) + "mins";
	}

	public Dto.Snapshot deleteTasks(String id, List<Long> uids) {
		return mutate(id, "Delete task", p -> {
			List<Node> nodes = new ArrayList<>();
			for (Long uid : uids) nodes.add(taskNode(p.project(), uid));
			p.project().getTaskOutline().remove(nodes, NodeModel.NORMAL);
		});
	}

	public Dto.Snapshot indentTasks(String id, List<Long> uids, int delta) {
		return mutate(id, "Change indent", p -> {
			NodeModel model = p.project().getTaskOutline();
			List<Node> nodes = new ArrayList<>();
			for (Long uid : uids) nodes.add(taskNode(p.project(), uid));
			model.getHierarchy().indent(nodes, delta < 0 ? -1 : 1, model, NodeModel.NORMAL);
		});
	}

	/**
	 * Moves tasks (with their subtasks) next to {@code targetUid}: where = "before" | "after" as
	 * siblings, or "into" as its last children. Uses the desktop spreadsheet's cut and paste
	 * (NodeModel.cut clones the branch and re-links its dependencies; NodeModel.move would drop
	 * them). Moved tasks get new unique ids, like a cut and paste on the desktop.
	 */
	public Dto.Snapshot moveTasks(String id, List<Long> uids, long targetUid, String where) {
		return mutate(id, "Move tasks", p -> {
			NodeModel model = p.project().getTaskOutline();
			Node target = taskNode(p.project(), targetUid);
			List<Node> nodes = new ArrayList<>();
			for (Long uid : uids) {
				Node n = taskNode(p.project(), uid);
				if (n == target || isAncestor(model, n, target))
					throw new EngineException("A task cannot be moved inside itself");
				nodes.add(n);
			}
			if (nodes.isEmpty()) return;
			// keep the outline order of the selection
			List<Node> order = new ArrayList<>();
			for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
				Node n = (Node) i.next();
				if (nodes.contains(n)) order.add(n);
			}
			// drop nodes whose ancestor is also selected: they travel with it
			order.removeIf(n -> order.stream().anyMatch(o -> o != n && isAncestor(model, o, n)));

			Node parent = "into".equals(where) ? target : model.getParent(target);
			if (parent == null) parent = (Node) model.getRoot();
			@SuppressWarnings("unchecked")
			List<Node> pasted = model.cut(order, NodeModel.NORMAL);
			int position;
			if ("into".equals(where)) position = parent.getChildCount();
			else {
				int idx = parent.getIndex(target);
				if (idx < 0) throw new EngineException("Invalid destination");
				position = "after".equals(where) ? idx + 1 : idx;
			}
			model.paste(parent, pasted, position, NodeModel.NORMAL);
			List<Long> moved = new ArrayList<>(); // cut and paste clones: tell the UI the new uids
			for (Node n : pasted) if (n.getImpl() instanceof NormalTask t) moved.add(t.getUniqueId());
			p.setFocus(moved);
		});
	}

	/** Moves a task (with what it holds) to the end of another one, inside a mutation: cut and paste as in {@link #moveTasks}. */
	Node moveInto(OpenProject p, Node node, Node parent) {
		NodeModel model = p.project().getTaskOutline();
		List<Node> one = new ArrayList<>();
		one.add(node);
		@SuppressWarnings("unchecked")
		List<Node> pasted = model.cut(one, NodeModel.NORMAL);
		model.paste(parent, pasted, parent.getChildCount(), NodeModel.NORMAL);
		return pasted.get(0);
	}

	private static boolean isAncestor(NodeModel model, Node ancestor, Node node) {
		for (Node n = model.getParent(node); n != null; n = model.getParent(n)) if (n == ancestor) return true;
		return false;
	}

	public Dto.Snapshot addResource(String id, String name) {
		return mutate(id, "Add person", p -> newResource(p, name));
	}

	/**
	 * "At the end" of a parent: after its last real row, before the blank rows the engine keeps
	 * under the root. Inserting after the blank rows makes the engine move them, and undoing
	 * several such inserts then removes a row twice (IndexOutOfBounds in NodeCreationEdit).
	 */
	private static int endOfRealRows(Node parent) {
		int position = parent.getChildCount();
		while (position > 0 && ((Node) parent.getChildAt(position - 1)).isVoid()) position--;
		return position;
	}

	/**
	 * A blank row at {@code position} (-1: after the last real row), ready to be filled in. Like
	 * NodeModel.newNode, but the undo edit always records the index: newNode records "append"
	 * for the last position, the engine then adds its blank rows below silently, and redo
	 * appends the row after them, where the next undo cannot find it (IndexOutOfBounds -1).
	 */
	private static Node blankRow(NodeModel model, Node parent, int position) {
		int count = parent.getChildCount();
		if (position < 0 || position > count) position = endOfRealRows(parent);
		while (position < count && ((Node) parent.getChildAt(position)).getImpl() instanceof Assignment) position++;
		Node row = NodeFactory.getInstance().createVoidNode();
		model.add(parent, row, position, NodeModel.NORMAL);
		return row;
	}

	/** Adds a work resource at the end of the pool, inside a mutation. */
	Node newResource(OpenProject p, String name) throws FieldParseException {
		NodeModel model = p.project().getResourcePool().getResourceOutline();
		Node root = (Node) model.getRoot();
		Node voidNode = blankRow(model, root, -1);
		Field nameField = Configuration.getFieldFromId("Field.name");
		Node created = model.replaceImplAndSetFieldValue(voidNode, null, nameField, this,
				name == null || name.isBlank() ? "New person" : name.strip(), null, NodeModel.NORMAL);
		p.project().setGroupDirty(true);
		return created;
	}

	public Dto.Snapshot updateResource(String id, long uid, Map<String, Object> changes) {
		return mutate(id, "Edit person", p -> {
			NodeModel model = p.project().getResourcePool().getResourceOutline();
			Node node = resourceNode(p.project(), uid);
			for (Map.Entry<String, Object> c : changes.entrySet()) {
				String fieldId = RESOURCE_FIELDS.get(c.getKey());
				if (fieldId == null) throw new EngineException("Person field not editable: " + c.getKey());
				Object value = c.getValue();
				if ("Field.standardRate".equals(fieldId) && node.getImpl() instanceof ResourceImpl r) value = rateWithUnit(r, value);
				setField(model, node, fieldId, value);
			}
			p.project().setGroupDirty(true);
		});
	}

	/**
	 * RateFormat applies the default unit ("rate entered in", hours) to a bare number only when
	 * the object has no unit label, but work resources supply an empty label, so "30" became a
	 * rate with no time unit and costs exploded (found comparing with the desktop app). For work
	 * resources a number without "/" gets the engine's default unit, as the parser intends;
	 * material resources keep a cost per unit.
	 */
	static Object rateWithUnit(ResourceImpl r, Object value) {
		if (value == null || !r.isLabor()) return value;
		String s = value.toString().trim();
		if (s.isEmpty() || s.contains("/")) return value;
		int unit = com.projity.options.ScheduleOption.getInstance().getRateEnteredIn();
		return s + "/" + com.projity.datatype.DurationFormat.formatTypeUnit(unit);
	}

	public Dto.Snapshot deleteResource(String id, long uid) {
		return deleteResource(id, uid, null);
	}

	/**
	 * Deletes a person and takes them off every task first, the way an edit of the task's people does:
	 * an effort-driven task keeps its work (D-41) instead of losing their share. With reassignTo their
	 * tasks go to that person instead, at the same units (D-45). One undo step.
	 */
	public Dto.Snapshot deleteResource(String id, long uid, Long reassignTo) {
		return mutate(id, "Delete person", p -> {
			ResourceImpl gone = (ResourceImpl) resourceNode(p.project(), uid).getImpl();
			ResourceImpl to = reassignTo == null || reassignTo == uid ? null : (ResourceImpl) resourceNode(p.project(), reassignTo).getImpl();
			NodeModel tasks = p.project().getTaskOutline();
			for (NormalTask t : tasksOf(p.project())) {
				java.util.LinkedHashMap<ResourceImpl, Double> people = people(t);
				Double units = people.remove(gone);
				if (units == null) continue;
				if (to != null) people.putIfAbsent(to, units);
				setPeople(tasks, taskNode(p.project(), t.getUniqueId()), namesText(people));
			}
			p.project().getResourcePool().getResourceOutline().remove(resourceNode(p.project(), uid), NodeModel.NORMAL);
			p.project().setGroupDirty(true);
		});
	}

	/**
	 * Saves the current dates, work and cost of every task as the baseline (D-50), as the desktop's
	 * Tools > Save Baseline does for the whole project. Replaces the previous one; one undo step.
	 */
	public Dto.Snapshot saveBaseline(String id) {
		return mutate(id, "Save baseline", p -> p.project().saveCurrentToSnapshot(Integer.valueOf(0), true, null, true));
	}

	/**
	 * People on several tasks in one undo step (D-46). mode "add": these join each task (at their
	 * usual units, up to full time); "remove": they leave it; "replace": each task keeps only these.
	 * Phases are skipped (their people come from their tasks), and every change keeps an
	 * effort-driven task's work, as an edit of one task does (D-41).
	 */
	public Dto.Snapshot assignPeople(String id, List<Long> uids, List<Long> resourceUids, String mode) {
		if (!List.of("add", "remove", "replace").contains(mode)) throw new EngineException("Invalid assignment mode: " + mode);
		return mutate(id, "Assign people (" + uids.size() + (uids.size() == 1 ? " task)" : " tasks)"), p -> {
			List<ResourceImpl> chosen = new ArrayList<>();
			for (Long r : resourceUids) chosen.add((ResourceImpl) resourceNode(p.project(), r).getImpl());
			NodeModel model = p.project().getTaskOutline();
			List<Long> touched = new ArrayList<>();
			for (Long uid : uids) {
				Node n = taskNode(p.project(), uid);
				if (!(n.getImpl() instanceof NormalTask t) || t.isWbsParent()) continue;
				java.util.LinkedHashMap<ResourceImpl, Double> people = people(t);
				String before = namesText(people);
				if (mode.equals("replace")) {
					java.util.LinkedHashMap<ResourceImpl, Double> only = new java.util.LinkedHashMap<>();
					for (ResourceImpl r : chosen) only.put(r, people.getOrDefault(r, usual(r)));
					people = only;
				} else {
					for (ResourceImpl r : chosen)
						if (mode.equals("add")) people.putIfAbsent(r, usual(r));
						else people.remove(r);
				}
				String after = namesText(people);
				if (after.equals(before)) continue;
				setPeople(model, n, after);
				touched.add(uid);
			}
			p.setFocus(touched);
			p.project().setGroupDirty(true);
		});
	}

	private static List<NormalTask> tasksOf(Project project) {
		List<NormalTask> out = new ArrayList<>();
		for (java.util.Iterator<?> it = project.getTaskOutlineIterator(); it.hasNext();)
			if (it.next() instanceof NormalTask t) out.add(t);
		return out;
	}

	/** a task's people and their units, in order (the engine's placeholder assignment left out) */
	private static java.util.LinkedHashMap<ResourceImpl, Double> people(NormalTask t) {
		java.util.LinkedHashMap<ResourceImpl, Double> out = new java.util.LinkedHashMap<>();
		for (Object a : t.getAssignments())
			if (a instanceof Assignment as && as.getResource() instanceof ResourceImpl r && !as.isDefault()) out.put(r, as.getUnits());
		return out;
	}

	/** full time, or less for someone who works part time (like the assignment dialog) */
	private static double usual(ResourceImpl r) {
		return r.getResourceType() == com.projity.pm.resource.ResourceType.MATERIAL || r.getMaximumUnits() <= 0 ? 1.0 : Math.min(1.0, r.getMaximumUnits());
	}

	/** «Ana;Luis[50%]», as the people cell is typed (materials by name, like the assignment dialog) */
	private static String namesText(Map<ResourceImpl, Double> people) {
		List<String> out = new ArrayList<>();
		for (Map.Entry<ResourceImpl, Double> e : people.entrySet()) {
			boolean plain = e.getKey().getResourceType() == com.projity.pm.resource.ResourceType.MATERIAL || Math.abs(e.getValue() - 1) < 0.005;
			out.add(plain ? e.getKey().getName() : e.getKey().getName() + "[" + Math.round(e.getValue() * 100) + "%]");
		}
		return String.join(";", out);
	}

	/** A task's people, set like an edit of its people cell: an effort-driven task keeps its work (D-41). */
	private void setPeople(NodeModel model, Node node, String names) throws FieldParseException {
		long work = keepsWork(node, Map.of("resourceNames", names)) ? Math.round(((NormalTask) node.getImpl()).getWork()) : -1;
		setField(model, node, "Field.resourceNames", names);
		if (work >= 0) restoreWork(model, node, work);
	}

	public Dto.Snapshot recalculate(String id) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			p.project().recalculate();
			return Mapper.snapshot(p);
		});
	}

	public Dto.Histogram histogram(String id, long uid, long start, long end, long step) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			if (end <= start || step <= 0 || (end - start) / step > 2000)
				throw new EngineException("Invalid histogram range");
			return Mapper.histogram((ResourceImpl) resourceNode(p.project(), uid).getImpl(), start, end, step);
		});
	}

	/**
	 * Dates arrive as epoch millis and are set as typed values; everything else is parsed
	 * by the engine's own field formats, exactly like text typed into the desktop grid.
	 */
	/**
	 * A task's deadline (0: none), with its own undo step: the engine's edit cannot take a deadline
	 * back to none, so undoing one set on a task that had none left it in place (D-43). A deadline
	 * does not move any date, so nothing else is recalculated.
	 */
	private static void setDeadline(NodeModel model, Field field, NormalTask t, long deadline) {
		long before = t.getDeadline();
		t.setDeadline(deadline);
		long after = t.getDeadline();
		if (after == before || model.getUndoableEditSupport() == null) return;
		model.getUndoableEditSupport().postEdit(new javax.swing.undo.AbstractUndoableEdit() {
			@Override
			public void undo() {
				super.undo();
				t.setDeadline(before);
			}

			@Override
			public void redo() {
				super.redo();
				t.setDeadline(after);
			}

			@Override
			public String getPresentationName() {
				return field.getName();
			}
		});
	}

	void setField(NodeModel model, Node node, String fieldId, Object value) throws FieldParseException {
		Field field = Configuration.getFieldFromId(fieldId);
		if (field == null) throw new EngineException("Campo desconocido: " + fieldId);
		if (field.isReadOnly(node, model, null)) throw new EngineException("Read-only field: " + fieldId);
		if ("Field.deadline".equals(fieldId) && node.getImpl() instanceof NormalTask t) {
			setDeadline(model, field, t, value instanceof Number n ? n.longValue() : 0L);
			return;
		}
		try {
			if (field.isDate() && value instanceof Number n) {
				model.setFieldValue(field, node, this, Long.valueOf(n.longValue()), null, NodeModel.NORMAL);
			} else if ("Field.percentComplete".equals(fieldId) && value instanceof Number n) {
				model.setFieldValue(field, node, this, n.doubleValue(), null, NodeModel.NORMAL);
			} else if ("Field.taskType".equals(fieldId)) {
				int type = value instanceof Number n ? n.intValue() : -1;
				if (type < 0 || type > 2) throw new EngineException("Invalid task type: " + value + " (0 fixed units, 1 fixed duration, 2 fixed work)");
				model.setFieldValue(field, node, this, Integer.valueOf(type), null, NodeModel.NORMAL);
			} else if (value instanceof Boolean b) {
				model.setFieldValue(field, node, this, b, null, NodeModel.NORMAL);
			} else {
				// parse with the engine's formats, then post the same undo edit setFieldValue would
				if (TEXT_EDIT_FIELDS.contains(fieldId) && node.getImpl() instanceof NormalTask t) {
					String typed = value == null ? "" : value.toString();
					if ("Field.resourceNames".equals(fieldId)) typed = tidyResourceNames(t.getProject(), typed);
					// links and assignments: one edit that replays the text (see TextFieldEdit)
					TextFieldEdit.type(t.getProject(), model, field, node, typed);
					return;
				}
				Object old = field.getValue(node, model, null);
				String text = value == null ? "" : value.toString();
				if ("Field.name".equals(fieldId) && node.getImpl() instanceof ResourceImpl) text = text.strip();
				if (DECIMAL_FIELDS.contains(fieldId)) text = localDecimals(text);
				field.setText(node, model, text, null);
				if (model.getUndoableEditSupport() != null)
					model.getUndoableEditSupport().postEdit(
							new ModelFieldEdit(model, field, node, this, field.getValue(node, model, null), old, null));
			}
		} catch (FieldParseException e) {
			String why = e.getMessage() == null || e.getMessage().isBlank() ? "" : " (" + e.getMessage() + ")";
			throw new EngineException("Invalid value for " + field.getName() + ": " + value + why, e);
		}
	}

	private static final java.util.regex.Pattern UNITS_SUFFIX = java.util.regex.Pattern.compile("^(.*?)\\s*(\\[[^\\]]*\\])?\\s*$");

	/**
	 * The engine trims each name typed in Recursos but compares it with the pool's names as they
	 * are, so a resource saved as "Luis " (a trailing space, easy to type and invisible) could
	 * never be assigned: «Valor no válido para Nombres del Recurso» (DECISIONS D-37). Each typed
	 * name is trimmed, and a resource whose name only differs by those spaces is renamed to the
	 * trimmed name first, in the same undo step. Units ("[50%]") are kept.
	 */
	String tidyResourceNames(Project project, String typed) throws FieldParseException {
		if (typed.isBlank()) return typed;
		List<ResourceImpl> pool = Mapper.resources(project);
		java.util.Set<String> exact = new java.util.HashSet<>();
		for (ResourceImpl r : pool) if (r.getName() != null) exact.add(r.getName());
		List<String> out = new ArrayList<>();
		for (String part : typed.split("[;,]")) {
			java.util.regex.Matcher m = UNITS_SUFFIX.matcher(part);
			if (!m.matches()) {
				out.add(part.strip());
				continue;
			}
			String name = m.group(1).strip();
			if (name.isEmpty()) continue;
			if (!exact.contains(name))
				for (ResourceImpl r : pool)
					if (r.getName() != null && !r.getName().equals(name) && r.getName().strip().equals(name)) {
						setField(project.getResourcePool().getResourceOutline(), resourceNode(project, r.getUniqueId()), "Field.name", name);
						exact.add(name);
						break;
					}
			out.add(m.group(2) == null ? name : name + m.group(2));
		}
		return String.join(";", out);
	}

	/** fields typed as amounts of time ("1,5h", "2.5d"), parsed with the system language's number format */
	private static final java.util.Set<String> DECIMAL_FIELDS = java.util.Set.of("Field.work", "Field.duration");
	private static final java.util.regex.Pattern DECIMAL = java.util.regex.Pattern.compile("(\\d)[.,](\\d{1,2})(?!\\d)");

	/**
	 * The engine reads "1.5h" as 15 h in Spanish (the point groups thousands there), so a decimal
	 * written with either separator gets the system's one. Three digits after it stay as they are,
	 * as a thousands group.
	 */
	static String localDecimals(String text) {
		char sep = java.text.DecimalFormatSymbols.getInstance().getDecimalSeparator();
		return DECIMAL.matcher(text).replaceAll("$1" + java.util.regex.Matcher.quoteReplacement(String.valueOf(sep)) + "$2");
	}

	private static final java.util.Set<String> TEXT_EDIT_FIELDS = java.util.Set.of("Field.predecessors", "Field.successors",
			"Field.resourceNames");

	static Node taskNode(Project project, long uid) {
		NodeModel model = project.getTaskOutline();
		for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (n.getImpl() instanceof NormalTask t && t.getUniqueId() == uid) return n;
		}
		throw new EngineException.NotFound("Task not found: " + uid);
	}

	static Node resourceNode(Project project, long uid) {
		NodeModel model = project.getResourcePool().getResourceOutline();
		for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (n.getImpl() instanceof ResourceImpl r && r.getUniqueId() == uid) return n;
		}
		throw new EngineException.NotFound("Person not found: " + uid);
	}
}
