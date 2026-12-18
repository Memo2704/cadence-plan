package org.cadenceplan.server;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

import io.javalin.Javalin;
import io.javalin.http.Context;
import io.javalin.http.UploadedFile;

import org.cadenceplan.engine.Assistant;
import org.cadenceplan.engine.Calendars;
import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.Engine;
import org.cadenceplan.engine.EngineException;
import org.cadenceplan.engine.OpenProject;
import org.cadenceplan.engine.Leveling;
import org.cadenceplan.engine.Ops;
import org.cadenceplan.engine.Scenarios;
import org.cadenceplan.engine.Tracking;
import org.cadenceplan.engine.Views;
import org.cadenceplan.engine.JiraSync;
import org.cadenceplan.integrations.AiClient;
import org.cadenceplan.integrations.AssistantChat;
import org.cadenceplan.integrations.JiraClient;
import org.cadenceplan.integrations.Settings;

/** REST API under /api. Every mutation answers with the recalculated project snapshot. */
final class Api {
	private final Engine engine;
	private final Ops ops;
	private final Calendars calendars;
	private final Views views;
	private final Leveling leveling;
	private final Tracking tracking;
	private final org.cadenceplan.engine.Team team;
	private final Scenarios scenarios;
	private final org.cadenceplan.engine.Compare compare;
	private final org.cadenceplan.engine.PlanInsert planInsert;
	private final Settings settings;
	private final JiraClient jira;
	private final JiraSync jiraSync;
	private final org.cadenceplan.engine.JiraDates jiraDates;
	private final Assistant assistant;
	private final AssistantChat chat;
	private final Path projects;
	private final Path samples;

	Api(Engine engine, Settings settings, Path projects, Path samples) {
		this.engine = engine;
		this.ops = new Ops(engine);
		this.calendars = new Calendars(engine, ops);
		this.views = new Views(engine);
		this.leveling = new Leveling(engine, ops);
		this.tracking = new Tracking(engine);
		this.team = new org.cadenceplan.engine.Team(engine);
		this.scenarios = new Scenarios(engine, ops, leveling);
		this.compare = new org.cadenceplan.engine.Compare(engine, scenarios, leveling);
		this.planInsert = new org.cadenceplan.engine.PlanInsert(engine, ops);
		this.settings = settings;
		this.jira = new JiraClient(settings);
		this.jiraSync = new JiraSync(engine, ops);
		this.jiraDates = new org.cadenceplan.engine.JiraDates(engine);
		this.assistant = new Assistant(engine, ops, leveling, scenarios);
		this.chat = new AssistantChat(settings, assistant, ops);
		this.projects = projects;
		this.samples = samples;
	}

	void register(Javalin app) {
		app.exception(EngineException.NotFound.class, (e, ctx) -> error(ctx, 404, e.getMessage()));
		app.exception(EngineException.class, (e, ctx) -> error(ctx, 400, e.getMessage()));
		app.exception(IOException.class, (e, ctx) -> error(ctx, 500, e.getMessage()));

		app.get("/api/health", ctx -> ctx.json(Map.of("status", "ok")));

		// files in the projects folder
		app.get("/api/files", ctx -> ctx.json(files(projects)));

		// recovery copies written by autosave when a project had unsaved changes
		app.get("/api/recovery", ctx -> {
			if (engine.recoveryDir() == null) {
				ctx.json(List.of());
				return;
			}
			java.util.Set<String> live = engine.liveRecoveryNames(); // copies of open projects are not "lost work"
			ctx.json(files(engine.recoveryDir()).stream().filter(f -> !live.contains(f.name())).toList());
		});
		app.post("/api/recovery/open", ctx -> {
			Path dir = engine.recoveryDir();
			if (dir == null) throw new EngineException.NotFound("Autoguardado desactivado");
			Path src = Engine.resolveInside(dir, String.valueOf(str(body(ctx), "file")));
			if (!Files.isRegularFile(src)) throw new EngineException.NotFound("No such copy: " + src.getFileName());
			String base = src.getFileName().toString().replaceFirst("(?i)\\.pod$", "") + " (recovered)";
			Path dst = Engine.resolveInside(projects, base + ".pod");
			for (int i = 2; Files.exists(dst); i++) dst = Engine.resolveInside(projects, base + " " + i + ".pod");
			Files.copy(src, dst);
			Dto.Snapshot s = ops.snapshot(engine.open(dst).id());
			Files.deleteIfExists(src);
			ctx.json(s);
		});
		app.delete("/api/recovery/{file}", ctx -> {
			Path dir = engine.recoveryDir();
			if (dir != null) Files.deleteIfExists(Engine.resolveInside(dir, ctx.pathParam("file")));
			ctx.status(204);
		});
		// bundled sample plans: copied into the projects folder first, never modified in place
		app.get("/api/samples", ctx -> ctx.json(samples == null ? List.of() : files(samples)));
		app.post("/api/samples/open", ctx -> {
			if (samples == null) throw new EngineException.NotFound("There is no samples folder");
			Path src = Engine.resolveInside(samples, String.valueOf(str(body(ctx), "file")));
			Path dst = Engine.resolveInside(projects, src.getFileName().toString());
			if (!Files.exists(dst)) Files.copy(src, dst);
			ctx.json(ops.snapshot(engine.open(dst).id()));
		});

		// project lifecycle
		app.get("/api/projects", ctx -> {
			List<Dto.ProjectInfo> out = new ArrayList<>();
			for (OpenProject p : engine.list()) out.add(ops.snapshot(p.id()).project());
			ctx.json(out);
		});
		app.post("/api/projects", ctx -> {
			Map<?, ?> body = body(ctx);
			ctx.status(201).json(ops.snapshot(engine.create(str(body, "name")).id()));
		});
		app.post("/api/projects/open", ctx -> {
			String name = str(body(ctx), "file");
			if (name == null) throw new EngineException("Missing 'file'");
			ctx.json(ops.snapshot(engine.open(Engine.resolveInside(projects, name)).id()));
		});
		app.post("/api/projects/upload", this::upload);
		app.get("/api/projects/{id}", ctx -> ctx.json(ops.snapshot(id(ctx))));
		app.patch("/api/projects/{id}", ctx -> ctx.json(ops.updateProject(id(ctx), changes(ctx))));
		app.delete("/api/projects/{id}", ctx -> {
			engine.close(engine.find(id(ctx)));
			ctx.status(204);
		});
		app.post("/api/projects/{id}/save", this::save);
		app.get("/api/projects/{id}/download", ctx -> download(ctx, ".pod", "application/octet-stream"));
		app.get("/api/projects/{id}/export", ctx -> {
			String format = ctx.queryParam("format");
			if (format != null && !"xml".equals(format)) throw new EngineException("Formato no soportado: " + format);
			download(ctx, ".xml", "application/xml");
		});
		app.post("/api/projects/{id}/recalculate", ctx -> ctx.json(ops.recalculate(id(ctx))));
		app.post("/api/projects/{id}/undo", ctx -> ctx.json(ops.undo(id(ctx))));
		app.post("/api/projects/{id}/redo", ctx -> ctx.json(ops.redo(id(ctx))));

		// tasks
		app.get("/api/projects/{id}/tasks", ctx -> ctx.json(ops.snapshot(id(ctx)).tasks()));
		app.post("/api/projects/{id}/tasks", ctx -> {
			Map<?, ?> b = body(ctx);
			ctx.status(201).json(ops.addTask(id(ctx), str(b, "name"), num(b, "parentUid"), num(b, "afterUid")));
		});
		app.patch("/api/projects/{id}/tasks/{uid}", ctx -> ctx.json(ops.updateTask(id(ctx), uid(ctx), changes(ctx))));
		app.delete("/api/projects/{id}/tasks/{uid}", ctx -> ctx.json(ops.deleteTasks(id(ctx), List.of(uid(ctx)))));
		// bulk operations on a selection: {uids:[...]} (+ delta | targetUid, where)
		app.post("/api/projects/{id}/tasks/delete", ctx -> ctx.json(ops.deleteTasks(id(ctx), uids(ctx))));
		app.post("/api/projects/{id}/baseline", ctx -> ctx.json(ops.saveBaseline(id(ctx)))); // D-50
		app.post("/api/projects/{id}/tasks/assign", ctx -> { // people on several tasks at once (D-46)
			Map<?, ?> b = body(ctx);
			List<Long> people = new ArrayList<>();
			if (b.get("resourceUids") instanceof List<?> l) for (Object o : l) people.add(o instanceof Number n ? n.longValue() : Long.valueOf(o.toString()));
			ctx.json(ops.assignPeople(id(ctx), uids(ctx), people, str(b, "mode")));
		});
		app.post("/api/projects/{id}/tasks/indent", ctx -> {
			Long delta = num(body(ctx), "delta");
			ctx.json(ops.indentTasks(id(ctx), uids(ctx), delta == null ? 1 : delta.intValue()));
		});
		app.post("/api/projects/{id}/tasks/move", ctx -> {
			Map<?, ?> b = body(ctx);
			Long target = num(b, "targetUid");
			if (target == null) throw new EngineException("Missing 'targetUid'");
			ctx.json(ops.moveTasks(id(ctx), uids(ctx), target, str(b, "where")));
		});
		app.post("/api/projects/{id}/tasks/{uid}/indent", ctx -> {
			Long delta = num(body(ctx), "delta");
			ctx.json(ops.indentTasks(id(ctx), List.of(uid(ctx)), delta == null ? 1 : delta.intValue()));
		});

		// resources and assignments
		app.get("/api/projects/{id}/resources", ctx -> ctx.json(ops.snapshot(id(ctx)).resources()));
		app.post("/api/projects/{id}/resources", ctx -> ctx.status(201).json(ops.addResource(id(ctx), str(body(ctx), "name"))));
		app.patch("/api/projects/{id}/resources/{uid}", ctx -> ctx.json(ops.updateResource(id(ctx), uid(ctx), changes(ctx))));
		app.delete("/api/projects/{id}/resources/{uid}", ctx -> { // ?reassignTo=uid: their tasks go to that person (D-45)
			String to = ctx.queryParam("reassignTo");
			ctx.json(ops.deleteResource(id(ctx), uid(ctx), to == null || to.isBlank() ? null : Long.valueOf(to)));
		});
		app.get("/api/projects/{id}/resources/{uid}/histogram", ctx -> ctx.json(ops.histogram(id(ctx), uid(ctx),
				Long.parseLong(ctx.queryParam("start")), Long.parseLong(ctx.queryParam("end")),
				Long.parseLong(ctx.queryParamAsClass("step", String.class).getOrDefault("86400000")))));
		// manual leveling: overallocation report and clearing leveling delays
		app.get("/api/projects/{id}/overallocations", ctx -> ctx.json(leveling.overallocations(id(ctx))));
		app.post("/api/projects/{id}/leveling/clear", ctx -> ctx.json(leveling.clear(id(ctx))));
		app.post("/api/projects/{id}/leveling", ctx -> ctx.json(leveling.level(id(ctx), num(body(ctx), "resourceUid"))));

		// scenarios: a copy of the plan with resource changes, compared with it and optionally adopted
		app.post("/api/projects/{id}/scenarios", ctx -> {
			ScenarioBody b = ctx.body().isBlank() ? new ScenarioBody(null, null, false) : ctx.bodyAsClass(ScenarioBody.class);
			ctx.status(201).json(scenarios.create(id(ctx), b.name(), b.changes(), b.level()));
		});
		// ?against=saved|baseline|file (with &file=name in the projects folder); a scenario by default (D-50)
		app.get("/api/projects/{id}/comparison", ctx -> {
			String file = ctx.queryParam("file");
			ctx.json(compare.compare(id(ctx), ctx.queryParam("against"),
					file == null || file.isBlank() ? null : Engine.resolveInside(projects, file)));
		});
		app.post("/api/projects/{id}/adopt", ctx -> ctx.json(scenarios.adopt(id(ctx))));
		// another plan's tasks copied into this one (D-58): a file in the projects folder (form field «name») or an uploaded one («file»)
		app.post("/api/projects/{id}/insert-plan/preview", ctx -> withPlanFile(ctx, (file, name) -> ctx.json(planInsert.preview(id(ctx), file, name))));
		app.post("/api/projects/{id}/insert-plan", ctx -> withPlanFile(ctx, (file, name) -> {
			String options = ctx.formParam("options");
			Dto.PlanInsertRequest req = options == null || options.isBlank() ? new Dto.PlanInsertRequest("new", null, null, null, true, null)
					: ctx.jsonMapper().fromJsonString(options, Dto.PlanInsertRequest.class);
			ctx.json(planInsert.apply(id(ctx), file, name, req));
		}));

		// integration settings: tokens are stored by the server and never sent back (only hasToken)
		app.get("/api/settings", ctx -> ctx.json(settings.publicView()));
		app.put("/api/settings/jira", ctx -> {
			Map<?, ?> b = body(ctx);
			settings.setJira(str(b, "baseUrl"), b.containsKey("token") ? String.valueOf(b.get("token") == null ? "" : b.get("token")) : null,
					b.containsKey("user") ? str(b, "user") : settings.jira().user());
			ctx.json(settings.publicView());
		});
		// which issue dates the plan is compared with (D-38)
		app.put("/api/settings/jira/fields", ctx -> {
			Map<?, ?> b = body(ctx);
			settings.setJiraDateFields(str(b, "startField"), str(b, "endField"));
			ctx.json(settings.publicView());
		});
		app.put("/api/settings/ai", ctx -> {
			Map<?, ?> b = body(ctx);
			settings.setAi(str(b, "baseUrl"), b.containsKey("token") ? String.valueOf(b.get("token") == null ? "" : b.get("token")) : null,
					str(b, "model"), str(b, "provider"), str(b, "integrationId"));
			ctx.json(settings.publicView());
		});

		// Jira (read only): search with JQL and preview against a plan, then import as one undo step
		app.post("/api/jira/test", ctx -> ctx.json(Map.of("user", jira.test())));
		app.get("/api/jira/fields", ctx -> ctx.json(jira.dateFields()));
		// the plan's dates against its tickets' (D-38): read only, nothing changes in the plan or in Jira
		app.post("/api/projects/{id}/jira/dates", ctx -> {
			Map<?, ?> b = ctx.body().isBlank() ? Map.of() : body(ctx);
			String jql = str(b, "jql");
			boolean roadmap = jql != null && !jql.isBlank();
			List<String> keys = jiraDates.keys(id(ctx));
			if (keys.isEmpty() && !roadmap)
				throw new EngineException("No task in the plan starts with a Jira key (e.g. «WEB-123 …»). Write the roadmap query to bring its tickets.");
			List<Dto.JiraIssue> issues = keys.isEmpty() ? List.of() : jira.byKeys(keys);
			List<Dto.JiraIssue> found = roadmap ? jira.search(jql, JiraClient.MAX) : List.of();
			Settings.Jira j = settings.jira();
			ctx.json(jiraDates.compare(id(ctx), issues, found, j.startField(), j.end(), System.currentTimeMillis()));
		});
		app.post("/api/projects/{id}/jira/search", ctx -> {
			Map<?, ?> b = body(ctx);
			Long max = num(b, "max");
			ctx.json(jiraSync.preview(id(ctx), jira.search(str(b, "jql"), max == null ? 200 : max.intValue())));
		});
		app.post("/api/projects/{id}/jira/import", ctx -> ctx.json(jiraSync.apply(id(ctx), ctx.bodyAsClass(Dto.JiraImport.class))));
		app.post("/api/projects/{id}/jira/epic", ctx -> { // an epic and its issues (GET only), as a preview
			JiraClient.Epic e = jira.epic(str(body(ctx), "key"));
			ctx.json(jiraSync.epicPreview(id(ctx), e.epic(), e.children()));
		});
		// refresh the plan's Jira tasks: read their issues (GET only), preview, then apply
		app.post("/api/projects/{id}/jira/progress", ctx -> {
			List<String> keys = jiraSync.keys(id(ctx));
			if (keys.isEmpty()) throw new EngineException("The plan has no Jira tasks (those starting with their key, «WEB-12 · …»). Use Import from Jira first.");
			ctx.json(jiraSync.progressPreview(id(ctx), jira.byKeys(keys)));
		});
		app.post("/api/projects/{id}/jira/progress/apply", ctx -> ctx.json(jiraSync.applyProgress(id(ctx), ctx.bodyAsClass(Dto.JiraProgressRequest.class))));

		// planning assistant: proposals on a scenario copy, applied to the plan as one undo step
		app.post("/api/ai/test", ctx -> ctx.json(Map.of("reply", new AiClient(settings).test())));
		app.get("/api/ai/models", ctx -> ctx.json(new AiClient(settings).models()));
		app.post("/api/projects/{id}/assistant", ctx -> ctx.json(chat.start(id(ctx), str(body(ctx), "message"))));
		app.post("/api/assistant/{session}", ctx -> ctx.json(chat.say(ctx.pathParam("session"), str(body(ctx), "message"))));
		app.post("/api/assistant/{session}/accept", ctx -> ctx.json(assistant.accept(ctx.pathParam("session"))));
		app.delete("/api/assistant/{session}", ctx -> ctx.json(assistant.discard(ctx.pathParam("session"))));

		// filters and groupings defined by the engine (view.xml), evaluated on demand
		app.get("/api/views", ctx -> ctx.json(views.options()));
		app.get("/api/projects/{id}/tracking", ctx -> ctx.json(tracking.compute(id(ctx))));
		// Mi equipo: each person's work per period across the open plans (D-36)
		app.get("/api/team", ctx -> ctx.json(team.load(Long.parseLong(ctx.queryParam("start")), Long.parseLong(ctx.queryParam("end")),
				Long.parseLong(ctx.queryParamAsClass("step", String.class).getOrDefault(String.valueOf(7 * 86_400_000L))))));
		app.get("/api/projects/{id}/view", ctx -> ctx.json(views.evaluate(id(ctx), ctx.queryParam("filter"), ctx.queryParam("group"))));

		// calendars (keys: c<n> base, r<resourceUid> resource)
		app.get("/api/projects/{id}/calendars", ctx -> ctx.json(calendars.list(id(ctx))));
		app.post("/api/projects/{id}/calendars", ctx -> {
			Map<?, ?> b = body(ctx);
			ctx.status(201).json(calendars.create(id(ctx), str(b, "name"), str(b, "copyFrom")));
		});
		app.put("/api/projects/{id}/calendar", ctx -> ctx.json(calendars.setProjectCalendar(id(ctx), str(body(ctx), "key"))));
		app.patch("/api/projects/{id}/calendars/{key}", ctx -> ctx.json(calendars.rename(id(ctx), ctx.pathParam("key"), str(body(ctx), "name"))));
		app.get("/api/projects/{id}/calendars/{key}/days", ctx -> ctx.json(calendars.days(id(ctx), ctx.pathParam("key"),
				Long.parseLong(ctx.queryParam("start")), Long.parseLong(ctx.queryParam("end")))));
		app.put("/api/projects/{id}/calendars/{key}/week", ctx -> {
			WeekBody b = ctx.bodyAsClass(WeekBody.class);
			ctx.json(calendars.setWeekDays(id(ctx), ctx.pathParam("key"), b.days(), b.mode(), b.hours()));
		});
		app.put("/api/projects/{id}/calendars/{key}/days", ctx -> {
			DaysBody b = ctx.bodyAsClass(DaysBody.class);
			ctx.json(calendars.setDays(id(ctx), ctx.pathParam("key"), b.start(), b.end(), b.mode(), b.hours()));
		});
		app.post("/api/projects/{id}/calendars/{key}/holidays", ctx -> { // from an .ics file (D-52)
			List<Long> days = new ArrayList<>();
			if (body(ctx).get("days") instanceof List<?> l) for (Object o : l) days.add(o instanceof Number n ? n.longValue() : Long.valueOf(o.toString()));
			ctx.json(calendars.addHolidays(id(ctx), ctx.pathParam("key"), days));
		});
		app.put("/api/projects/{id}/resources/calendar", ctx -> ctx.json(calendars.setResourcesBase(id(ctx), uids(ctx), str(body(ctx), "base"))));
		app.put("/api/projects/{id}/resources/{uid}/calendar", ctx ->
				ctx.json(calendars.setResourceBase(id(ctx), uid(ctx), str(body(ctx), "base"))));

		app.get("/api/projects/{id}/assignments", ctx -> ctx.json(ops.snapshot(id(ctx)).assignments()));
	}

	record ScenarioBody(String name, List<Dto.ResourceChange> changes, boolean level) {
	}

	record WeekBody(List<Integer> days, String mode, List<Dto.TimeRange> hours) {
	}

	record DaysBody(long start, long end, String mode, List<Dto.TimeRange> hours) {
	}

	private void save(Context ctx) {
		OpenProject p = engine.find(id(ctx));
		String name = ctx.body().isBlank() ? null : str(body(ctx), "file");
		Path target;
		if (name != null) {
			if (!name.toLowerCase().endsWith(".pod")) name = name + ".pod";
			target = Engine.resolveInside(projects, name);
		} else if (p.file() != null && p.file().startsWith(projects)) {
			target = p.file();
		} else {
			target = Engine.resolveInside(projects, safeName(p.project().getName()) + ".pod");
		}
		engine.save(p, target);
		ctx.json(ops.snapshot(p.id()));
	}

	private void upload(Context ctx) throws IOException {
		UploadedFile f = ctx.uploadedFile("file");
		if (f == null) throw new EngineException("Missing the 'file' upload");
		String name = Path.of(f.filename()).getFileName().toString();
		String lower = name.toLowerCase();
		if (!lower.endsWith(".pod") && !lower.endsWith(".xml") && !lower.endsWith(".mpp"))
			throw new EngineException("Only .pod, .mpp or .xml (MS Project) are accepted");
		Path target = Engine.resolveInside(projects, name);
		for (OpenProject o : engine.list())
			if (target.equals(o.file()))
				throw new EngineException("«" + name + "» is open; close it before replacing it with an upload.");
		try (InputStream in = f.content()) {
			Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
		}
		ctx.json(ops.snapshot(engine.open(target).id()));
	}

	@FunctionalInterface
	private interface PlanFileAction {
		void run(Path file, String name) throws Exception;
	}

	/** The plan file a request names: uploaded (kept in a temporary file while it is read) or in the projects folder. */
	private void withPlanFile(Context ctx, PlanFileAction action) throws Exception {
		UploadedFile f = ctx.uploadedFile("file");
		if (f != null) {
			String name = Path.of(f.filename()).getFileName().toString();
			String lower = name.toLowerCase();
			if (!lower.endsWith(".pod") && !lower.endsWith(".xml") && !lower.endsWith(".mpp"))
				throw new EngineException("Only .pod, .mpp or .xml (MS Project) are accepted");
			Path tmp = Files.createTempFile("cadence-insert-", lower.substring(lower.lastIndexOf('.')));
			try {
				try (InputStream in = f.content()) {
					Files.copy(in, tmp, StandardCopyOption.REPLACE_EXISTING);
				}
				action.run(tmp, withoutExtension(name));
			} finally {
				Files.deleteIfExists(tmp);
			}
			return;
		}
		String name = ctx.formParam("name");
		if (name == null || name.isBlank()) throw new EngineException("Choose a plan file");
		Path file = Engine.resolveInside(projects, name);
		if (!Files.isRegularFile(file)) throw new EngineException.NotFound("File not found: " + name);
		action.run(file, withoutExtension(file.getFileName().toString()));
	}

	private static String withoutExtension(String name) {
		return name.replaceFirst("(?i)\\.(pod|mpp|xml)$", "");
	}

	private void download(Context ctx, String ext, String type) throws IOException {
		OpenProject p = engine.find(id(ctx));
		byte[] data = engine.bytes(p, ext);
		String base = p.file() != null ? p.file().getFileName().toString().replaceFirst("(?i)\\.pod$", "")
				: safeName(p.project().getName());
		ctx.header("Content-Disposition", "attachment; filename=\"" + base + ext + "\"");
		ctx.contentType(type).result(data);
	}

	private static List<Dto.FileEntry> files(Path dir) throws IOException {
		List<Dto.FileEntry> out = new ArrayList<>();
		if (!Files.isDirectory(dir)) return out;
		// filter in code: on case-insensitive file systems "*.{pod,POD}" would list each file twice
		try (DirectoryStream<Path> ds = Files.newDirectoryStream(dir,
				f -> f.getFileName().toString().toLowerCase().matches(".*\\.(pod|xml|mpp)"))) {
			for (Path f : ds)
				out.add(new Dto.FileEntry(f.getFileName().toString(), Files.size(f), Files.getLastModifiedTime(f).toMillis()));
		}
		out.sort(Comparator.comparing(Dto.FileEntry::modified).reversed());
		return out;
	}

	private static String safeName(String s) {
		String n = s == null ? "" : s.replaceAll("[^\\p{L}\\p{N} ._-]", "").trim();
		return n.isEmpty() ? "plan" : n;
	}

	private static String id(Context ctx) {
		return ctx.pathParam("id");
	}

	private static long uid(Context ctx) {
		return Long.parseLong(ctx.pathParam("uid"));
	}

	private static Map<?, ?> body(Context ctx) {
		if (ctx.body().isBlank()) return Map.of();
		return ctx.bodyAsClass(Map.class);
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> changes(Context ctx) {
		return (Map<String, Object>) ctx.bodyAsClass(Map.class);
	}

	private static String str(Map<?, ?> m, String k) {
		Object v = m.get(k);
		return v == null ? null : v.toString();
	}

	private static List<Long> uids(Context ctx) {
		Object v = body(ctx).get("uids");
		if (!(v instanceof List<?> l) || l.isEmpty()) throw new EngineException("Missing 'uids'");
		List<Long> out = new ArrayList<>();
		for (Object o : l) out.add(o instanceof Number n ? n.longValue() : Long.valueOf(o.toString()));
		return out;
	}

	private static Long num(Map<?, ?> m, String k) {
		Object v = m.get(k);
		return v instanceof Number n ? n.longValue() : v == null ? null : Long.valueOf(v.toString());
	}

	private static void error(Context ctx, int status, String message) {
		ctx.status(status).json(Map.of("error", message == null ? "Error" : message));
	}
}
