package org.cadenceplan.engine;

import java.nio.file.Path;
import java.util.List;

import com.projity.pm.task.Project;

/** A project currently loaded in the engine, plus the .pod file "Save" writes to. */
public final class OpenProject {
	private final String id;
	private final Project project;
	private final UndoJournal journal;
	private Path file;

	/*
	 * Unsaved-changes tracking. The engine's own flag (Project.needsSaving) is already set right
	 * after opening a file (the desktop title shows "*" too), so it cannot tell the user anything.
	 * Every web action counts as a change; opening and saving set the baseline.
	 */
	private long changes;
	private long savedAt;
	private long autosavedAt;
	/** uids the UI should select after the last action (moved or inserted tasks) */
	private List<Long> focus;
	/** set when this project is a scenario copy of another open project (see Scenarios) */
	private Scenarios.Link scenario;
	/** notices for the next snapshot, such as what opening the file repaired */
	private final List<Dto.Message> notes = new java.util.ArrayList<>();

	OpenProject(String id, Project project, Path file) {
		this.id = id;
		this.project = project;
		this.file = file;
		this.journal = new UndoJournal(project.getUndoController(), project.getResourcePool().getUndoController());
	}

	UndoJournal journal() {
		return journal;
	}

	public String id() {
		return id;
	}

	public Project project() {
		return project;
	}

	public Path file() {
		return file;
	}

	void setFile(Path file) {
		this.file = file;
	}

	void touch() {
		changes++;
	}

	void note(Dto.Message m) {
		notes.add(m);
	}

	List<Dto.Message> takeNotes() {
		List<Dto.Message> out = List.copyOf(notes);
		notes.clear();
		return out;
	}

	public boolean dirty() {
		return changes != savedAt;
	}

	void markSaved() {
		savedAt = changes;
		autosavedAt = changes;
	}

	boolean needsAutosave() {
		return changes != savedAt && changes != autosavedAt;
	}

	long changes() {
		return changes;
	}

	void markAutosaved(long at) {
		autosavedAt = at;
	}

	Scenarios.Link scenario() {
		return scenario;
	}

	void setScenario(Scenarios.Link link) {
		scenario = link;
	}

	void setFocus(List<Long> uids) {
		focus = uids;
	}

	List<Long> takeFocus() {
		List<Long> f = focus;
		focus = null;
		return f;
	}
}
