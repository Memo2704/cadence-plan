package org.cadenceplan.engine;

import java.nio.file.Path;

import com.projity.pm.task.Project;

/** A project currently loaded in the engine, plus the .pod file "Save" writes to. */
public final class OpenProject {
	private final String id;
	private final Project project;
	private Path file;

	OpenProject(String id, Project project, Path file) {
		this.id = id;
		this.project = project;
		this.file = file;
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
}
