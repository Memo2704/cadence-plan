/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.server;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

import io.javalin.Javalin;
import io.javalin.http.staticfiles.Location;

import org.cadenceplan.engine.Engine;
import org.cadenceplan.integrations.Settings;

/**
 * Entry point. Options (flag or environment variable):
 * --host / CADENCE_HOST (default 127.0.0.1), --port / CADENCE_PORT (8080),
 * --projects / CADENCE_PROJECTS (./projects), --static / CADENCE_STATIC (built web UI, optional),
 * --samples / CADENCE_SAMPLES (./openproj_build/resources/samples, read-only),
 * --autosave / CADENCE_AUTOSAVE (seconds between recovery copies in projects/.recuperacion; 0 = off; 60),
 * --settings / CADENCE_SETTINGS (integration settings and tokens; ~/.cadence-plan/settings.json, outside the repo).
 */
public final class App {
	public static void main(String[] args) throws Exception {
		// integrations go through the system proxy (must be set before the first network use)
		if (System.getProperty("java.net.useSystemProxies") == null) System.setProperty("java.net.useSystemProxies", "true");
		Map<String, String> opt = parse(args);
		String host = opt.getOrDefault("host", env("CADENCE_HOST", "127.0.0.1"));
		int port = Integer.parseInt(opt.getOrDefault("port", env("CADENCE_PORT", "8080")));
		Path projects = Paths.get(opt.getOrDefault("projects", env("CADENCE_PROJECTS", "projects"))).toAbsolutePath().normalize();
		String staticDir = opt.getOrDefault("static", env("CADENCE_STATIC", null));
		if (staticDir != null && staticDir.isBlank()) staticDir = null;
		Path samples = Paths.get(opt.getOrDefault("samples", env("CADENCE_SAMPLES", "openproj_build/resources/samples"))).toAbsolutePath().normalize();
		Files.createDirectories(projects);
		int autosave = Integer.parseInt(opt.getOrDefault("autosave", env("CADENCE_AUTOSAVE", "60")));
		String settingsFile = opt.getOrDefault("settings", env("CADENCE_SETTINGS", null));
		Settings settings = new Settings(settingsFile == null ? Settings.defaultFile() : Paths.get(settingsFile).toAbsolutePath());

		Engine engine = Engine.get();
		if (autosave > 0) {
			engine.setRecoveryDir(projects.resolve(".recuperacion"));
			java.util.concurrent.ScheduledExecutorService timer = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
				Thread t = new Thread(r, "autosave");
				t.setDaemon(true);
				return t;
			});
			timer.scheduleWithFixedDelay(engine::autosave, autosave, autosave, java.util.concurrent.TimeUnit.SECONDS);
			// Ctrl+C or closing the terminal: last recovery copy of unsaved work (bounded wait)
			Runtime.getRuntime().addShutdownHook(new Thread(() -> {
				Thread last = new Thread(engine::autosave, "autosave-on-exit");
				last.setDaemon(true);
				last.start();
				try {
					last.join(10_000);
				} catch (InterruptedException ignored) {
					// exiting anyway
				}
			}, "shutdown"));
		}
		Javalin app = create(engine, settings, projects, Files.isDirectory(samples) ? samples : null,
				staticDir == null ? null : Paths.get(staticDir).toAbsolutePath());
		app.start(host, port);
		System.out.println("Cadence Plan API on http://" + host + ":" + port + "  (projects: " + projects + ")");
		if (staticDir != null) System.out.println("Serving web UI from " + staticDir);
		if (autosave > 0) System.out.println("Recovery copies every " + autosave + " s in " + engine.recoveryDir());
		System.out.println("Integration settings: " + settings.file()
				+ (settings.jira().configured() ? " (Jira on)" : "") + (settings.ai().configured() ? " (AI on)" : ""));
	}

	public static Javalin create(Engine engine, Settings settings, Path projects, Path samples, Path staticDir) {
		Javalin app = Javalin.create(cfg -> {
			cfg.showJavalinBanner = false;
			cfg.http.maxRequestSize = 64L * 1024 * 1024;
			if (staticDir != null && Files.isDirectory(staticDir)) {
				cfg.staticFiles.add(s -> {
					s.directory = staticDir.toString();
					s.location = Location.EXTERNAL;
				});
				cfg.spaRoot.addFile("/", staticDir.resolve("index.html").toString(), Location.EXTERNAL);
			}
		});
		new Api(engine, settings, projects, samples).register(app);
		return app;
	}

	private static String env(String name, String def) {
		String v = System.getenv(name);
		return v == null || v.isBlank() ? def : v;
	}

	private static Map<String, String> parse(String[] args) {
		Map<String, String> m = new HashMap<>();
		for (int i = 0; i < args.length; i++) {
			String a = args[i];
			if (!a.startsWith("--")) continue;
			int eq = a.indexOf('=');
			if (eq > 0) m.put(a.substring(2, eq), a.substring(eq + 1));
			else if (i + 1 < args.length) m.put(a.substring(2), args[++i]);
		}
		return m;
	}
}
