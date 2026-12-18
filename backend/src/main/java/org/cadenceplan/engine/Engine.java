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
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicLong;

import com.projity.job.Job;
import com.projity.job.JobQueue;
import com.projity.pm.task.Project;
import com.projity.pm.task.ProjectFactory;
import com.projity.session.CreateOptions;
import com.projity.session.LoadOptions;
import com.projity.session.LocalSession;
import com.projity.session.SaveOptions;
import com.projity.session.SessionFactory;
import com.projity.util.Alert;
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
	/** engine dialogs raised during the current call (see Alert.Observer); at most one call runs at a time */
	private final Set<Dto.Message> messages = Collections.synchronizedSet(new LinkedHashSet<>());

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
		Alert.setObserver((level, message) -> {
			if (message != null && messages.size() < 20) messages.add(new Dto.Message(level, String.valueOf(message)));
		});
		com.projity.init.Init.initialize();
		SessionFactory.getInstance().setJobQueue(new JobQueue("cadence-plan", false));
	}

	/** Runs an action against the engine while holding the global engine lock. */
	public <T> T call(Callable<T> action) {
		synchronized (lock) {
			messages.clear();
			try {
				return action.call();
			} catch (EngineException e) {
				throw withMessages(e);
			} catch (Exception e) {
				throw withMessages(new EngineException(e.getMessage() == null ? e.toString() : e.getMessage(), e));
			}
		}
	}

	/** Messages the engine raised so far in the current call; cleared when read. */
	List<Dto.Message> drainMessages() {
		synchronized (messages) {
			List<Dto.Message> out = new ArrayList<>(messages);
			messages.clear();
			return out;
		}
	}

	private EngineException withMessages(EngineException e) {
		List<Dto.Message> m = drainMessages();
		if (m.isEmpty()) return e;
		StringBuilder text = new StringBuilder(e.getMessage() == null ? "" : e.getMessage());
		for (Dto.Message x : m) text.append(text.length() > 0 ? " · " : "").append(x.text());
		EngineException out = e instanceof EngineException.NotFound ? new EngineException.NotFound(text.toString())
				: new EngineException(text.toString(), e.getCause());
		return out;
	}

	public OpenProject create(String name) {
		return call(() -> {
			CreateOptions opt = new CreateOptions();
			opt.setName(uniqueName(name == null || name.isBlank() ? "New project" : name.trim()));
			opt.setLocal(true);
			opt.setSync(true);
			opt.setAddResources(false);
			Project project = ProjectFactory.getInstance().createProject(opt);
			if (project == null) throw new EngineException("Could not create the plan");
			project.setName(opt.getName());
			return register(project, null);
		});
	}

	/** Opens a .pod file exactly as the desktop app does (LocalFileImporter). */
	public OpenProject open(Path file) {
		return open(file, true);
	}

	/**
	 * Opens a .pod as a new unsaved project (no file to "Save" to): used for scenario copies,
	 * which are written to a temporary file and read back through the same importer.
	 */
	OpenProject openDetached(Path file) {
		return open(file, false);
	}

	/**
	 * Reads a plan file only to look at it (D-50: Compare with the saved version or another file).
	 * The portfolio refuses two projects with the same name, and the saved copy of an open plan has
	 * its name, so the open plans are renamed while the file is read and the copy gets a name of
	 * its own. Renaming does not count as a change. The caller closes it.
	 */
	OpenProject openAside(Path file) {
		return call(() -> {
			Map<OpenProject, String> names = new java.util.HashMap<>();
			for (OpenProject o : open.values()) {
				names.put(o, o.project().getName());
				o.project().setName(o.project().getName() + " \u2060" + o.id());
			}
			OpenProject p;
			try {
				p = open(file, false);
				p.project().setName("\u2060compare " + p.id());
			} finally {
				names.forEach((o, n) -> o.project().setName(n));
			}
			p.takeNotes();
			return p;
		});
	}

	private OpenProject open(Path file, boolean keepFile) {
		return call(() -> {
			if (!Files.isRegularFile(file)) throw new EngineException("No such file: " + file);
			if (keepFile)
				for (OpenProject o : open.values()) // same file already open: reuse it, keep unsaved edits
					if (file.toAbsolutePath().equals(o.file())) return o;
			// a .pod from a newer ProjectLibre is read in full through a classic copy, not through its XML (D-57)
			Path classic = null;
			if (isPod(file) && NewerPod.isNewer(file)) {
				try {
					classic = NewerPod.toClassic(file);
				} catch (Exception e) {
					System.out.println("Newer .pod not converted, the engine falls back to its XML: " + e);
				}
			}
			LoadOptions opt = new LoadOptions();
			opt.setFileName((classic != null ? classic : file).toAbsolutePath().toString());
			opt.setLocal(true);
			opt.setSync(true);
			opt.setImporter(isPod(file) ? LocalSession.LOCAL_PROJECT_IMPORTER : LocalSession.MICROSOFT_PROJECT_IMPORTER);
			Project project;
			try {
				project = ProjectFactory.getInstance().openProject(opt);
			} finally {
				if (classic != null) Files.deleteIfExists(classic);
			}
			if (project == null) throw new EngineException("The engine could not read " + file.getFileName());
			// The portfolio refuses a second copy of the same project (desktop: "project already exists"),
			// leaving the new instance orphaned (it could not be saved or closed), so refuse it here.
			for (OpenProject o : open.values())
				if (o.project() != project && o.project().equals(project)) { // Project.equals compares names
					drainMessages();
					throw new EngineException("The same plan is already open from another file («" + o.project().getName()
							+ "»). Close it before opening " + file.getFileName() + ".");
				}
			OpenProject p = register(project, keepFile && isPod(file) ? file.toAbsolutePath() : null);
			if (classic != null && keepFile)
				p.note(new Dto.Message("warning", "«" + file.getFileName() + "» was saved by a newer version of ProjectLibre. Cadence read all of it"
						+ " (tasks, people and their time off). Saving writes it in the classic .pod format; if that version of ProjectLibre"
						+ " does not open it, use File → Export MS Project XML."));
			reportAligned(p, Calendars.alignExceptions(p));
			Calendars.unifyTwins(p);
			return p;
		});
	}

	/** Tells the user which holidays opening the file made count (D-40); the plan then has unsaved changes. */
	private static void reportAligned(OpenProject p, Map<String, List<Long>> moved) {
		if (moved.isEmpty()) return;
		p.touch();
		java.time.format.DateTimeFormatter f = java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy").withZone(java.time.ZoneOffset.UTC);
		for (Map.Entry<String, List<Long>> e : moved.entrySet()) {
			List<Long> days = e.getValue();
			StringBuilder list = new StringBuilder();
			for (int i = 0; i < Math.min(days.size(), 12); i++) list.append(i == 0 ? "" : ", ").append(f.format(java.time.Instant.ofEpochMilli(days.get(i))));
			if (days.size() > 12) list.append(" and ").append(days.size() - 12).append(" more");
			p.note(new Dto.Message("warning", "Calendar «" + e.getKey() + "» had holidays that showed in the list but the engine did not apply"
					+ " (saved at a time other than midnight). Now " + (days.size() == 1 ? "this day counts" : "these " + days.size() + " days count")
					+ ": " + list + ". The dates were recalculated; check those days in Calendars and save the plan to keep the fix."));
		}
	}

	/**
	 * The user's "Save": writes through the same importer the desktop app uses for "Save as .pod"
	 * or MSPDI XML, makes a .pod the file later saves go to, and clears the unsaved-changes state.
	 */
	public void save(OpenProject p, Path file) {
		call(() -> {
			write(p, file);
			if (isPod(file)) {
				p.setFile(file.toAbsolutePath());
				p.markSaved();
				deleteRecovery(p);
			}
			return null;
		});
	}

	/**
	 * Writes the project to {@code file} without ever leaving a broken file there (DECISIONS D-37).
	 * The engine's writer (LocalFileImporter.exportFile) catches its own errors: when it fails it
	 * still leaves the 47-byte header and nothing else, and reports success. So the engine writes to
	 * a temporary file next to the target, the result is read back, and only a file that reads back
	 * replaces the user's. Otherwise the old file stays as it was and the error says why.
	 */
	void write(OpenProject p, Path file) throws Exception {
		Path target = file.toAbsolutePath();
		Files.createDirectories(target.getParent());
		// Same volume as the target, so the final move is atomic. The engine needs the real extension
		// (otherwise it asks for a file name in a dialog), so the copy goes in a hidden subfolder
		// that the project list does not read: a copy left behind by a crash never shows up there.
		Path staging = target.getParent().resolve(".guardando");
		Files.createDirectories(staging);
		Path tmp = Files.createTempFile(staging, "guardando-", isPod(target) ? ".pod" : ".xml");
		try {
			SaveOptions opt = new SaveOptions();
			opt.setLocal(true);
			opt.setSync(true);
			opt.setSaveAs(true);
			opt.setFileName(tmp.toString());
			opt.setImporter(isPod(target) ? LocalSession.LOCAL_PROJECT_IMPORTER : LocalSession.MICROSOFT_PROJECT_IMPORTER);
			ProjectFactory.getInstance().saveProject(p.project(), opt);
			String problem = isPod(target) ? SaveCheck.pod(tmp) : SaveCheck.xml(tmp);
			if (problem != null) throw new EngineException("«" + target.getFileName() + "» was not saved: " + problem
					+ SaveCheck.cause(p.project()) + ". The previous file was not touched and the changes are still open in the app: do not close it.");
			try {
				Files.move(tmp, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
			} catch (java.nio.file.AtomicMoveNotSupportedException e) {
				Files.move(tmp, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
			}
		} finally {
			Files.deleteIfExists(tmp);
			try {
				Files.deleteIfExists(staging); // only when empty: another save may be using it
			} catch (java.nio.file.DirectoryNotEmptyException e) {
				// left for the next save
			}
		}
	}

	/** Writes the project to a temporary file and returns its bytes (download / export / autosave). */
	public byte[] bytes(OpenProject p, String extension) throws IOException {
		Path dir = Files.createTempDirectory("cadence-");
		Path tmp = dir.resolve("plan" + extension);
		try {
			call(() -> {
				write(p, tmp); // neither changes where "Save" writes nor counts as saved
				return null;
			});
			return Files.readAllBytes(tmp);
		} finally {
			Files.deleteIfExists(tmp);
			Files.deleteIfExists(dir);
		}
	}

	/** Closes synchronously (the desktop schedules this as a background job) without saving. */
	public void close(OpenProject p) {
		call(() -> {
			Job job = ProjectFactory.getInstance().getPortfolio().getRemoveProjectJob(p.project(), false);
			if (job != null) {
				job.addSync();
				SessionFactory.getInstance().getSession(true).schedule(job);
				job.waitResult();
			}
			open.remove(p.id());
			Calendars.forget(p, new ArrayList<>(open.values()));
			deleteRecovery(p); // closing is the user's decision about unsaved changes
			drainMessages(); // "save changes?" is answered by the caller, not the engine
			return null;
		});
	}

	// ---------- recovery copies (autosave) ----------

	private volatile Path recoveryDir;

	/** Folder for recovery copies; null disables autosave. */
	public void setRecoveryDir(Path dir) {
		recoveryDir = dir;
	}

	public Path recoveryDir() {
		return recoveryDir;
	}

	/**
	 * Writes a recovery copy of every project with unsaved changes made since its last copy.
	 * The user's own files are never touched; a copy is removed when the project is saved or closed.
	 * Returns how many copies were written.
	 */
	public int autosave() {
		Path dir = recoveryDir;
		if (dir == null) return 0;
		int written = 0;
		for (OpenProject p : list()) {
			try {
				long at;
				synchronized (lock) {
					if (!open.containsKey(p.id()) || !p.needsAutosave()) continue;
					at = p.changes();
				}
				byte[] data = bytes(p, ".pod");
				Files.createDirectories(dir);
				Path target = recoveryFile(p);
				Path tmp = target.resolveSibling(target.getFileName() + ".tmp");
				Files.write(tmp, data);
				Files.move(tmp, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
				synchronized (lock) {
					p.markAutosaved(at);
				}
				written++;
			} catch (Exception e) {
				System.err.println("Autosave failed for " + p.project().getName() + ": " + e);
			}
		}
		return written;
	}

	/** File names of the recovery copies that belong to projects open right now (live, not recoverable). */
	public java.util.Set<String> liveRecoveryNames() {
		java.util.Set<String> out = new java.util.HashSet<>();
		if (recoveryDir == null) return out;
		for (OpenProject p : list()) out.add(recoveryFile(p).getFileName().toString());
		return out;
	}

	private Path recoveryFile(OpenProject p) {
		String base = p.file() != null ? p.file().getFileName().toString().replaceFirst("(?i)\\.pod$", "") : p.project().getName();
		String safe = base.replaceAll("[^\\p{L}\\p{N} ._-]", "").trim();
		return recoveryDir.resolve((safe.isEmpty() ? "plan" : safe) + ".pod");
	}

	private void deleteRecovery(OpenProject p) {
		if (recoveryDir == null) return;
		try {
			Files.deleteIfExists(recoveryFile(p));
		} catch (IOException e) {
			// a stale copy is harmless: the user can discard it from the portfolio
		}
	}

	/** The engine identifies open projects by name (Project.equals), so names must be unique. */
	String uniqueName(String base) {
		String name = base;
		for (int i = 2; nameTaken(name, null); i++) name = base + " " + i;
		return name;
	}

	boolean nameTaken(String name, OpenProject except) {
		for (OpenProject o : open.values())
			if (o != except && name.equals(o.project().getName())) return true;
		return false;
	}

	public OpenProject find(String id) {
		synchronized (lock) {
			OpenProject p = open.get(id);
			if (p == null) throw new EngineException.NotFound("Plan not open: " + id);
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
		if (!p.startsWith(dir.normalize())) throw new EngineException("Invalid file name");
		return p;
	}
}
