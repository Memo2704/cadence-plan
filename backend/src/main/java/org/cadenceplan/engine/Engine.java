/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * This file is new code (not Covered Code from the original project) and drives the
 * unmodified ProjectLibre core through its public API. See README.md and NOTICE.md.
 */
package org.cadenceplan.engine;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicLong;

import com.projity.job.JobQueue;
import com.projity.pm.task.Project;
import com.projity.pm.task.ProjectFactory;
import com.projity.session.CreateOptions;
import com.projity.session.LoadOptions;
import com.projity.session.LocalSession;
import com.projity.session.SaveOptions;
import com.projity.session.SessionFactory;
import com.projity.util.Environment;

/**
 * Owns the headless ProjectLibre runtime. The original engine was written for a single
 * Swing user, so every call into it is serialised through {@link #call(Callable)}.
 */
public final class Engine {
	private static Engine instance;

	private final Object lock = new Object();
	private final Map<String, OpenProject> open = new LinkedHashMap<>();
	private final AtomicLong ids = new AtomicLong();

	public static synchronized Engine get() {
		if (instance == null) instance = new Engine();
		return instance;
	}

	private Engine() {
		System.setProperty("java.awt.headless", "true");
		// Same bootstrap the desktop app performs in Main/StartupFactory, minus the GUI.
		Environment.setStandAlone(true);
		Environment.setVisible(false); // no Swing frames: progress monitors stay off
		// Alert.* only checks batch mode: warnings go to the log, confirmations answer "OK"
		Environment.setBatchMode(true);
		com.projity.init.Init.initialize();
		SessionFactory.getInstance().setJobQueue(new JobQueue("cadence-plan", false));
	}

	/** Runs an action against the engine while holding the global engine lock. */
	public <T> T call(Callable<T> action) {
		synchronized (lock) {
			try {
				return action.call();
			} catch (EngineException e) {
				throw e;
			} catch (Exception e) {
				throw new EngineException(e.getMessage() == null ? e.toString() : e.getMessage(), e);
			}
		}
	}

	public OpenProject create(String name) {
		return call(() -> {
			CreateOptions opt = new CreateOptions();
			opt.setName(name == null || name.isBlank() ? "Nuevo proyecto" : name);
			opt.setLocal(true);
			opt.setSync(true);
			opt.setAddResources(false);
			Project project = ProjectFactory.getInstance().createProject(opt);
			if (project == null) throw new EngineException("No se pudo crear el proyecto");
			project.setName(opt.getName());
			return register(project, null);
		});
	}

	/** Opens a .pod file exactly as the desktop app does (LocalFileImporter). */
	public OpenProject open(Path file) {
		return call(() -> {
			if (!Files.isRegularFile(file)) throw new EngineException("No existe el archivo: " + file);
			LoadOptions opt = new LoadOptions();
			opt.setFileName(file.toAbsolutePath().toString());
			opt.setLocal(true);
			opt.setSync(true);
			opt.setImporter(isPod(file) ? LocalSession.LOCAL_PROJECT_IMPORTER : LocalSession.MICROSOFT_PROJECT_IMPORTER);
			Project project = ProjectFactory.getInstance().openProject(opt);
			if (project == null) throw new EngineException("El motor no pudo leer " + file.getFileName());
			return register(project, isPod(file) ? file.toAbsolutePath() : null);
		});
	}

	/** Saves through the same importer the desktop app uses for "Save as .pod" or MSPDI XML. */
	public void save(OpenProject p, Path file) {
		call(() -> {
			Files.createDirectories(file.toAbsolutePath().getParent());
			SaveOptions opt = new SaveOptions();
			opt.setLocal(true);
			opt.setSync(true);
			opt.setSaveAs(true);
			opt.setFileName(file.toAbsolutePath().toString());
			opt.setImporter(isPod(file) ? LocalSession.LOCAL_PROJECT_IMPORTER : LocalSession.MICROSOFT_PROJECT_IMPORTER);
			ProjectFactory.getInstance().saveProject(p.project(), opt);
			if (!Files.isRegularFile(file) || Files.size(file) == 0)
				throw new EngineException("El motor no escribió " + file.getFileName());
			if (isPod(file)) p.setFile(file.toAbsolutePath());
			return null;
		});
	}

	/** Writes the project to a temporary file and returns its bytes (download / export). */
	public byte[] bytes(OpenProject p, String extension) throws IOException {
		Path tmp = Files.createTempFile("cadence-", extension);
		try {
			Path keep = p.file();
			save(p, tmp);
			p.setFile(keep); // a download must not change where "Save" writes
			return Files.readAllBytes(tmp);
		} finally {
			Files.deleteIfExists(tmp);
		}
	}

	public void close(OpenProject p) {
		call(() -> {
			ProjectFactory.getInstance().doRemoveProject(p.project(), false);
			open.remove(p.id());
			return null;
		});
	}

	public OpenProject find(String id) {
		synchronized (lock) {
			OpenProject p = open.get(id);
			if (p == null) throw new EngineException.NotFound("Proyecto no abierto: " + id);
			return p;
		}
	}

	public List<OpenProject> list() {
		synchronized (lock) {
			return new ArrayList<>(open.values());
		}
	}

	private OpenProject register(Project project, Path file) {
		OpenProject p = new OpenProject("p" + ids.incrementAndGet(), project, file);
		open.put(p.id(), p);
		return p;
	}

	static boolean isPod(Path file) {
		return file.getFileName().toString().toLowerCase().endsWith(".pod");
	}

	public static Path resolveInside(Path dir, String name) {
		Path p = dir.resolve(new File(name).getName()).normalize();
		if (!p.startsWith(dir.normalize())) throw new EngineException("Nombre de archivo no válido");
		return p;
	}
}
