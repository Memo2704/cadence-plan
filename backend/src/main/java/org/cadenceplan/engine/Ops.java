package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;

import com.projity.configuration.Configuration;
import com.projity.field.Field;
import com.projity.field.FieldParseException;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;
import com.projity.pm.task.Project;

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
			Map.entry("notes", "Field.notes"));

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

	public Dto.Snapshot renameProject(String id, String name) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			p.project().setName(name);
			p.project().setGroupDirty(true);
			return Mapper.snapshot(p);
		});
	}

	/** Inserts a task after {@code afterUid} (or at the end of {@code parentUid}'s children). */
	public Dto.Snapshot addTask(String id, String name, Long parentUid, Long afterUid) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getTaskOutline();
			Node parent = parentUid == null ? (Node) model.getRoot() : taskNode(p.project(), parentUid);
			int position = -1;
			if (afterUid != null) {
				Node after = taskNode(p.project(), afterUid);
				parent = model.getParent(after);
				position = parent.getIndex(after) + 1;
			}
			Node voidNode = position < 0 ? model.newNode(parent, parent.getChildCount(), NodeModel.NORMAL)
					: model.newNode(parent, position, NodeModel.NORMAL);
			Field nameField = Configuration.getFieldFromId("Field.name");
			model.replaceImplAndSetFieldValue(voidNode, null, nameField, this,
					name == null || name.isBlank() ? "Nueva tarea" : name, null, NodeModel.NORMAL);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot updateTask(String id, long uid, Map<String, Object> changes) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			Node node = taskNode(p.project(), uid);
			NodeModel model = p.project().getTaskOutline();
			for (Map.Entry<String, Object> c : changes.entrySet()) {
				String fieldId = TASK_FIELDS.get(c.getKey());
				if (fieldId == null) throw new EngineException("Campo de tarea no editable: " + c.getKey());
				setField(model, node, fieldId, c.getValue());
			}
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot deleteTasks(String id, List<Long> uids) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			List<Node> nodes = new ArrayList<>();
			for (Long uid : uids) nodes.add(taskNode(p.project(), uid));
			p.project().getTaskOutline().remove(nodes, NodeModel.NORMAL);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot indentTasks(String id, List<Long> uids, int delta) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getTaskOutline();
			List<Node> nodes = new ArrayList<>();
			for (Long uid : uids) nodes.add(taskNode(p.project(), uid));
			model.getHierarchy().indent(nodes, delta < 0 ? -1 : 1, model, NodeModel.NORMAL);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot addResource(String id, String name) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getResourcePool().getResourceOutline();
			Node root = (Node) model.getRoot();
			Node voidNode = model.newNode(root, root.getChildCount(), NodeModel.NORMAL);
			Field nameField = Configuration.getFieldFromId("Field.name");
			model.replaceImplAndSetFieldValue(voidNode, null, nameField, this,
					name == null || name.isBlank() ? "Nuevo recurso" : name, null, NodeModel.NORMAL);
			p.project().setGroupDirty(true);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot updateResource(String id, long uid, Map<String, Object> changes) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getResourcePool().getResourceOutline();
			Node node = resourceNode(p.project(), uid);
			for (Map.Entry<String, Object> c : changes.entrySet()) {
				String fieldId = RESOURCE_FIELDS.get(c.getKey());
				if (fieldId == null) throw new EngineException("Campo de recurso no editable: " + c.getKey());
				setField(model, node, fieldId, c.getValue());
			}
			p.project().setGroupDirty(true);
			return Mapper.snapshot(p);
		});
	}

	public Dto.Snapshot deleteResource(String id, long uid) {
		return engine.call(() -> {
			OpenProject p = engine.find(id);
			NodeModel model = p.project().getResourcePool().getResourceOutline();
			model.remove(resourceNode(p.project(), uid), NodeModel.NORMAL);
			p.project().setGroupDirty(true);
			return Mapper.snapshot(p);
		});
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
				throw new EngineException("Rango de histograma no válido");
			return Mapper.histogram((ResourceImpl) resourceNode(p.project(), uid).getImpl(), start, end, step);
		});
	}

	/**
	 * Dates arrive as epoch millis and are set as typed values; everything else is parsed
	 * by the engine's own field formats, exactly like text typed into the desktop grid.
	 */
	private void setField(NodeModel model, Node node, String fieldId, Object value) throws FieldParseException {
		Field field = Configuration.getFieldFromId(fieldId);
		if (field == null) throw new EngineException("Campo desconocido: " + fieldId);
		if (field.isReadOnly(node, model, null)) throw new EngineException("Campo de solo lectura: " + fieldId);
		try {
			if (field.isDate() && value instanceof Number n) {
				model.setFieldValue(field, node, this, new Date(n.longValue()), null, NodeModel.NORMAL);
			} else if ("Field.percentComplete".equals(fieldId) && value instanceof Number n) {
				model.setFieldValue(field, node, this, n.doubleValue(), null, NodeModel.NORMAL);
			} else {
				field.setText(node, model, value == null ? "" : value.toString(), null);
			}
		} catch (FieldParseException e) {
			throw new EngineException("Valor no válido para " + fieldId + ": " + value, e);
		}
	}

	static Node taskNode(Project project, long uid) {
		NodeModel model = project.getTaskOutline();
		for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (n.getImpl() instanceof NormalTask t && t.getUniqueId() == uid) return n;
		}
		throw new EngineException.NotFound("Tarea no encontrada: " + uid);
	}

	static Node resourceNode(Project project, long uid) {
		NodeModel model = project.getResourcePool().getResourceOutline();
		for (java.util.Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (n.getImpl() instanceof ResourceImpl r && r.getUniqueId() == uid) return n;
		}
		throw new EngineException.NotFound("Recurso no encontrado: " + uid);
	}
}
