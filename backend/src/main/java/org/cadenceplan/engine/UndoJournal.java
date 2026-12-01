package org.cadenceplan.engine;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import javax.swing.event.UndoableEditEvent;
import javax.swing.event.UndoableEditListener;
import javax.swing.undo.UndoableEdit;

import com.projity.undo.UndoController;
import com.projity.util.Environment;

/**
 * One web action = one undo step. The engine keeps separate undo stacks for the task model
 * (Project) and the resource model (ResourcePool), as the desktop views do; this journal
 * records which stacks each action touched so Ctrl+Z reverts the whole action in order.
 * Every edit goes through the engine's own UndoController, so undo logic stays in Java.
 */
final class UndoJournal implements UndoableEditListener {
	private static final int LIMIT = 100;

	private final List<UndoController> controllers = new ArrayList<>();
	private final Deque<Step> undo = new ArrayDeque<>();
	private final Deque<Step> redo = new ArrayDeque<>();
	private Set<UndoController> recording;

	private record Step(String label, List<UndoController> controllers) {
	}

	UndoJournal(UndoController... stacks) {
		for (UndoController c : stacks) {
			if (c == null || controllers.contains(c)) continue;
			c.clear(); // opening or creating a project is not undoable
			c.getEditSupport().addUndoableEditListener(this);
			controllers.add(c);
		}
	}

	/**
	 * Groups everything {@code action} changes into a single undo step. If the action fails
	 * part-way, whatever it already changed is undone, so a failed action leaves no trace.
	 */
	<T> T record(String label, EngineAction<T> action) throws Exception {
		recording = new LinkedHashSet<>();
		for (UndoController c : controllers) c.beginUpdate();
		boolean failed = true;
		try {
			T result = action.run();
			failed = false;
			return result;
		} finally {
			for (UndoController c : controllers) c.endUpdate();
			if (!recording.isEmpty()) {
				undo.push(new Step(label, new ArrayList<>(recording)));
				while (undo.size() > LIMIT) undo.removeLast();
				if (failed) {
					undo(); // roll back the partial edit…
					redo.pop(); // …and do not offer to redo it
				} else {
					redo.clear();
				}
			}
			recording = null;
		}
	}

	@Override
	public void undoableEditHappened(UndoableEditEvent e) {
		UndoableEdit edit = e.getEdit();
		if (!edit.isSignificant()) return; // empty compound edits from beginUpdate/endUpdate
		for (UndoController c : controllers) {
			if (c.getEditSupport() != e.getSource()) continue;
			if (recording != null) recording.add(c);
			else redo.clear(); // an edit outside a recorded action invalidates redo
		}
	}

	boolean undo() {
		Step s = undo.poll();
		if (s == null) return false;
		for (int i = s.controllers().size() - 1; i >= 0; i--) s.controllers().get(i).undo();
		restoreBatchMode();
		redo.push(s);
		return true;
	}

	boolean redo() {
		Step s = redo.poll();
		if (s == null) return false;
		for (UndoController c : s.controllers()) c.redo();
		restoreBatchMode();
		undo.push(s);
		return true;
	}

	String undoLabel() {
		Step s = undo.peek();
		return s == null ? null : s.label();
	}

	String redoLabel() {
		Step s = redo.peek();
		return s == null ? null : s.label();
	}

	/** UndoController.undo()/redo() switch batch mode off when they finish; the server must keep it on. */
	private static void restoreBatchMode() {
		Environment.setBatchMode(true);
	}

	@FunctionalInterface
	interface EngineAction<T> {
		T run() throws Exception;
	}
}
