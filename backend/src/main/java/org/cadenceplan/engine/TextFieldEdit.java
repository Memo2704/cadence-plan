/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.List;

import javax.swing.event.UndoableEditListener;
import javax.swing.undo.AbstractUndoableEdit;
import javax.swing.undo.CannotRedoException;
import javax.swing.undo.CannotUndoException;
import javax.swing.undo.UndoableEdit;
import javax.swing.undo.UndoableEditSupport;

import com.projity.field.Field;
import com.projity.field.FieldParseException;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.task.Project;

/**
 * Undo for the task columns whose text creates or removes other objects: "Predecessors" makes
 * links and "Resource Names" makes assignments, and the engine records its own edit for each of
 * them. Undoing those and a field edit in turn re-types the old text while the undo manager is
 * busy, which records new edits mid-undo and kills the step (CannotUndoException); and a changed
 * link type or lag records nothing at all.
 *
 * So this edit is posted before the text is typed and absorbs (Swing's {@code addEdit}) the
 * engine's edits while typing, leaving one edit for the change. Undo and redo type the old or
 * new text again with the project's undo stacks muted. The engine still builds every link and
 * assignment itself, from the same text a user would type. Only used inside a recorded action
 * (UndoJournal.record), where the stacks collect edits into an open compound edit.
 */
final class TextFieldEdit extends AbstractUndoableEdit {
	private final Project project;
	private final NodeModel model;
	private final Field field;
	private final Node node;
	private final String before;
	private String after;
	private boolean absorbing;

	private TextFieldEdit(Project project, NodeModel model, Field field, Node node, String before) {
		this.project = project;
		this.model = model;
		this.field = field;
		this.node = node;
		this.before = before;
	}

	/** Types {@code text} into the field and leaves a single undoable edit for it. */
	static void type(Project project, NodeModel model, Field field, Node node, String text) throws FieldParseException {
		TextFieldEdit edit = new TextFieldEdit(project, model, field, node, text(field, node, model));
		Sink sink = new Sink();
		UndoableEditSupport main = model.getUndoableEditSupport();
		UndoableEditSupport pool = support(project, true);
		edit.absorbing = sink.absorbing = true;
		try {
			if (main != null) main.postEdit(edit);
			if (pool != null && pool != main) pool.postEdit(sink); // assignments also touch the resource stack
			field.setText(node, model, text, null);
		} finally {
			edit.absorbing = sink.absorbing = false;
			edit.after = text(field, node, model);
		}
	}

	@Override
	public boolean addEdit(UndoableEdit anEdit) {
		return absorbing; // the engine's own edits for this typing are replayed by this one
	}

	@Override
	public boolean isSignificant() {
		return after == null || !after.equals(before);
	}

	@Override
	public void undo() throws CannotUndoException {
		super.undo();
		replay(before);
	}

	@Override
	public void redo() throws CannotRedoException {
		super.redo();
		replay(after);
	}

	@Override
	public String getPresentationName() {
		return field.getName();
	}

	private void replay(String text) {
		try {
			muted(() -> field.setText(node, model, text, null));
		} catch (FieldParseException e) {
			throw new EngineException("No se pudo restaurar " + field.getName() + ": " + e.getMessage(), e);
		}
	}

	private static String text(Field field, Node node, NodeModel model) {
		String s = field.getText(node, model, null);
		return s == null ? "" : s;
	}

	private static UndoableEditSupport support(Project project, boolean resources) {
		if (!resources) return project.getUndoController() == null ? null : project.getUndoController().getEditSupport();
		return project.getResourcePool() == null || project.getResourcePool().getUndoController() == null ? null
				: project.getResourcePool().getUndoController().getEditSupport();
	}

	@FunctionalInterface
	private interface Typing {
		void run() throws FieldParseException;
	}

	/** Runs {@code typing} with nobody listening to the task and resource undo stacks. */
	private void muted(Typing typing) throws FieldParseException {
		List<UndoableEditSupport> supports = new ArrayList<>();
		for (UndoableEditSupport s : new UndoableEditSupport[] { model.getUndoableEditSupport(), support(project, false), support(project, true) })
			if (s != null && !supports.contains(s)) supports.add(s);
		List<UndoableEditListener[]> saved = new ArrayList<>();
		for (UndoableEditSupport s : supports) {
			UndoableEditListener[] ls = s.getUndoableEditListeners();
			saved.add(ls);
			for (UndoableEditListener l : ls) s.removeUndoableEditListener(l);
		}
		try {
			typing.run();
		} finally {
			for (int i = 0; i < supports.size(); i++)
				for (UndoableEditListener l : saved.get(i)) supports.get(i).addUndoableEditListener(l);
		}
	}

	/** Swallows the edits posted to another stack while typing; does nothing itself. */
	private static final class Sink extends AbstractUndoableEdit {
		private boolean absorbing;

		@Override
		public boolean addEdit(UndoableEdit anEdit) {
			return absorbing;
		}

		@Override
		public boolean isSignificant() {
			return false;
		}
	}
}
