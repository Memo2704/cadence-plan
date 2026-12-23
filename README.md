# Cadence Plan

A web interface for planning projects on top of the **ProjectLibre / OpenProj** engine. The Java backend starts from the terminal and the app is used in the browser. It reads and writes `.pod` files with the same classes as the desktop version.

> **This is a fork.** Cadence Plan derives from [smartqubit/projectlibre](https://github.com/smartqubit/projectlibre), a copy of the ProjectLibre 1.6.2 code, which in turn updates Projity's OpenProj. It is not affiliated with or endorsed by ProjectLibre, Inc. or Projity, Inc. The original code is distributed under the **CPAL 1.0**. See [NOTICE.md](NOTICE.md) and [docs/DECISIONS.md](docs/DECISIONS.md) (D-01).

## What changed from the original

| Area | Change |
|---|---|
| `openproj_*`, `projectlibre_*` | `build.xml` and `build.properties`: `source/target=1.8`, `encoding=ISO-8859-1` and JAXB on the classpath, to build with current JDKs. A single Java change: an optional observer in `com.projity.util.Alert` so the web receives the engine's alerts. Without an observer the desktop behaves exactly as before (D-13). No algorithm changed. |
| `backend/` | A new HTTP server (Javalin) that exposes the engine over REST. Includes `.pod` round-trip tests. Optional integrations, off by default: read-only Jira and a planning assistant (D-26, D-27). |
| `web/` | A new SPA with React, TypeScript and Vite: plans, WBS table, Gantt, people and histogram. Light and dark themes. |
| `tools/` | A minimal Ant wrapper and dependencies pinned by SHA-1 (`tools/deps.txt`). |
| `dev.*`, `run.*` | Scripts for development mode and run mode. |
| `docs/` | [AUDIT.md](docs/AUDIT.md) (audit of the original repository) and [DECISIONS.md](docs/DECISIONS.md) (in Spanish up to D-48; later entries in English). |
| `README.md` | Replaced. The original was marketing text for the commercial product. |

## Requirements

- **Java JDK 17 or later.** Tested with Temurin 21. `java` must be on the `PATH`, or `JAVA_HOME` set.
- **Node.js 18 or later** with npm. Tested with Node 24.
- An internet connection the first time, to download from Maven Central and npm: Ant, JAXB, Javalin and the npm packages. They are kept in `.tools/` and `web/node_modules/`.
- You do **not** need to install Ant or Maven.

## Quick start

### Run mode (to use the app without touching code)

Builds the frontend, serves it from the backend and opens http://localhost:8080.

```bash
./run.sh
```

```bat
run.bat
```

### Development mode

Backend on http://localhost:8080 and Vite with hot reload on http://localhost:3000 (it forwards `/api` to the backend). Opens the browser.

```bash
./dev.sh
```

```bat
dev.bat
```

`Ctrl+C` stops both processes.

### Single commands

```bash
tools/ant.sh -f backend/build.xml dist    # original engine + backend → backend/build/dist/
tools/ant.sh -f backend/build.xml test    # original tests + .pod round trip
tools/ant.sh -f backend/build.xml run     # just the API on :8080
cd web && npm ci && npm run build         # frontend → web/dist/
```

On Windows, use `tools\ant.cmd` instead of `tools/ant.sh`.

Backend options (flag or environment variable): `--host`/`CADENCE_HOST` (default `127.0.0.1`), `--port`/`CADENCE_PORT` (`8080`), `--projects`/`CADENCE_PROJECTS` (`./projects`), `--static`/`CADENCE_STATIC` (folder of the built frontend), `--samples`/`CADENCE_SAMPLES`, `--autosave`/`CADENCE_AUTOSAVE` (seconds between recovery copies, `60`; `0` turns them off) and `--settings`/`CADENCE_SETTINGS` (the integrations' settings file, `~/.cadence-plan/settings.json` by default).

## Setting up Jira and the assistant

Both integrations are optional and stay off until you set them up. They are set up in **Integration settings**, the sliders button at the right of the top bar. "Import from Jira…" and the assistant panel also lead there while they are not set up.

**Jira (read-only)**

1. In the settings, write the **Jira address**, the same one you open it with in the browser (for example `https://jira.company.com`, `https://company.com/jira` or `https://company.atlassian.net`).
2. Choose how to sign in:
   - **Jira Data Center / Server with a personal token:** in Jira, open your profile → **Personal access tokens** → **Create token**. Leave **User or email** empty and paste the token.
   - **Data Center without personal tokens:** write your user name and password.
   - **Jira Cloud (`*.atlassian.net`):** your email as the user and an **API token** (id.atlassian.com → Security → API tokens). The account password does not work.
3. Press **Test connection**: it saves the details and shows who you are connected as. If it fails, the message says what to try: credentials rejected, a CAPTCHA after failed attempts (sign in once from the browser), or a company sign-in page (SSO) instead of Jira (D-38).
4. The **Jira** section of the sidebar compares the plan's dates with its tickets' dates: a task goes with its ticket when its name starts with the key (`WEB-123 …`, also with tabs, as it comes when pasted from Jira). It lists separately the **dates that differ** (in days, + when Jira is later), the tasks where **days have passed** (the plan's finish or the Jira date overdue and not done), tickets with no date, tickets not found and, if you write the roadmap's JQL query, the tickets that are **only in Jira**. You choose which ticket date to compare with (due date, *Target end*, *Target start*…). **It changes no date in the plan** and nothing in Jira.
5. Use **File → Import from Jira…**: in the **Epic** tab paste an epic's key or link, or in **JQL query** write a query, and press **Search**. An epic's issues go inside the task that stands for it in the plan (for example a placeholder with its name), which becomes a phase, or into a new phase (D-42). A task with sub-tasks becomes a section with them inside (D-59).
6. Later, **File → Update from Jira…** (or the button of the same name in **Tracking**) reads the status and logged hours of the issues already in the plan and updates their tasks' progress. It shows what will change first:
   - Done in Jira: 100 %.
   - With logged hours: logged ÷ (logged + remaining), like Jira's progress bar (99 % at most while not done).
   - To do with no hours: 0 %. In progress with no hours: no change.
   - Optional: set the task's work to logged + remaining, and the status date to today. It is all one undo step (D-34).

**Assistant: GitHub Copilot or an OpenAI-compatible service**

In the settings, choose the **Provider**.

*With your GitHub Copilot licence:*

1. Choose **GitHub Copilot**. The address fills itself in (`https://api.githubcopilot.com`). With Copilot Business or Enterprise your plan may use `https://api.business.githubcopilot.com` or `https://api.enterprise.githubcopilot.com`; if your company uses GHE.com, `https://copilot-api.SUBDOMAIN.ghe.com`.
2. In **Token**, paste a GitHub token from an account with a Copilot licence. The simplest is the one `gh auth token` prints in a terminal with GitHub CLI (it starts with `gho_`). Classic personal tokens (`ghp_`) do not work.
3. Press **See models** and choose one that uses tools. Then **Test connection**.

It is the same API that n8n, LiteLLM or Docker use for Copilot. GitHub does not publish it for other apps, so it may change without notice, and each message counts against your Copilot quota. Use an account and a use your company allows (D-35).

*With an OpenAI-compatible service* (`/chat/completions` with tool calls):

1. Choose **OpenAI-compatible** and write the base address, the key or token and the model (or press **See models**). For example:
   - Your company's Azure OpenAI or Azure AI Foundry: `https://RESOURCE.openai.azure.com/openai/v1`, with the resource key and the deployment name as the model.
   - OpenAI: `https://api.openai.com/v1`.
   - A local model with [Ollama](https://ollama.com): `http://localhost:11434/v1`. The token can be any text, and nothing leaves your computer.
2. Press **Test connection**: it saves the details and sends a minimal message to the model.

GitHub Models (`models.github.ai`) was retired on 30 July 2026; if you still have that address, the app says so.

Then open the panel with the **Assistant** button in the top bar.

**About tokens**

- They are typed once in the settings. The backend keeps them in `~/.cadence-plan/settings.json` (on Windows, `C:\Users\<user>\.cadence-plan\settings.json`), outside the project and the repository. For another location: `--settings`/`CADENCE_SETTINGS`.
- The browser never gets them back: the field only says a token is saved. To change it, type another one. To delete it, press **Remove token**.
- Never paste them into project files or push them to the repository. As a safety net, `.gitignore` excludes `settings.json`, `.cadence-plan/`, `*.token` and `.env*`.
- Requests use the system proxy and the Windows root certificates. If a certificate error shows up, install your company's root certificate in Windows.

## Where files are kept

- **Save** writes the `.pod` to `./projects/` (configurable). **Save as…** asks for a name inside that folder.
- **Download .pod** downloads it from the browser. **Export MS Project XML** produces an MSPDI file.
- **Open** accepts files from `./projects/`, `.pod`, `.mpp` or `.xml` uploads (MS Project, read with the engine's `MicrosoftImporter`) and copies of the samples in `openproj_build/resources/samples/`. The originals are never changed. An imported `.mpp` or `.xml` is saved as `.pod`.
- **Recovery copies:** every 60 s, plans with new unsaved changes are copied to `./projects/.recuperacion/`, never over your file. Stopping the backend with Ctrl+C makes one last copy. Saving or closing the plan deletes its copy. If the backend crashes, the Plans page shows "Unsaved work you can recover": **Recover** opens the copy as `Name (recovered).pod` and **Discard** deletes it.
- **Integration settings** (Jira address, the assistant's endpoint and their tokens): in `~/.cadence-plan/settings.json`, outside the project and the repository. The browser never gets the tokens back (D-27).
- The engine does not allow two open plans with the same name. New plans are numbered ("New project 2"), and opening the same plan from another file gives a warning.

## .pod compatibility

The backend has no format of its own. To open and save it calls `ProjectFactory.openProject` and `saveProject` with `LocalFileImporter`, like the desktop File menu. To check it:

1. **Automated tests:**

   ```bash
   tools/ant.sh -f backend/build.xml test
   ```

   - `PodRoundTripTest.samplesSurviveRoundTrip`: opens each sample, saves it, opens it again and compares tasks (hierarchy, dates, durations, % complete, milestones, critical path, dependencies with type and lag, assignments with units and work, cost, baseline, notes) and resources. It also checks the file's structure (Java serialization + XML recovery section) and that `LocalFileImporter`, the class the desktop uses, reads it.
   - `PodRoundTripTest.projectBuiltFromApiSurvivesRoundTrip`: builds a plan through the API with a summary, subtasks, two resources, assignments and a dependency, and runs the same check.
   - `LegacySuiteTest`: runs the original `MicrosoftImporterTest` unchanged.
   - `UndoTest`, `EngineMessagesTest`, `ImportTest`: undo and redo, engine alerts, unique names and `.mpp` and `.xml` import.
   - `LevelingTest`: automatic leveling puts two tasks that share a person in sequence, only delays in the sample (never brings forward or moves started tasks), leaves no solvable conflicts, ignores finished tasks and undoes in one step.
   - `ViewsTest`: the filters match the flags the engine works out (critical, milestone, summary…) and each grouping spreads all work tasks without repeating any.
   - `ProjectEditingTest`: changing the plan's start reschedules and is saved; moving tasks (before, after, inside a summary) keeps links and assignments and can be undone; a summary cannot be moved inside itself; several tasks are deleted and indented at once; deleting a person and assigning people in bulk keep the work.
   - `DataSafetyTest`: the unsaved-changes flag follows real changes (downloading does not count as saving). Recovery copies are only written when there are new changes, hold the edit and go away on save or close.
   - `WebMatchesReloadTest`: what the web shows after an edit matches what the engine works out when it reopens the `.pod` in another Java process.
   - `CalendarTest`: working week, a person's time off, validation, undo, persistence, imported holidays and holidays reaching people after save and reopen. The calendars' round trip is checked by reading the `.pod` in **another Java process**, because base calendars live in shared memory.
   - `PlanInsertTest`, `NewerPodTest`: another plan inserted as a phase or into a task (outline, links, people and their days off, dates moved, one undo step), and a .pod from a newer ProjectLibre read in full.
   - `CompareTest`, `JiraTest`, `AssistantTest`: comparison against the last save and the baseline, Jira against a fake local server, and the assistant against a scripted model.

2. **With the real desktop window:**

   ```bash
   tools/ant.sh -f backend/build.xml desktop-check                          # a sample plan built through the web API
   tools/ant.sh -f backend/build.xml desktop-check -Dpod="projects/My plan.pod"
   ```

   It starts the ProjectLibre desktop app (`com.projity.main.Main`, with its Swing GUI) with the file, along the same path as File > Open. It reads what the window shows, compares it field by field with what the web backend returns and saves a picture of the Gantt and Resources views. The result of the last run, with the differences found and how they were fixed, is in [docs/VERIFICACION-ESCRITORIO.md](docs/VERIFICACION-ESCRITORIO.md) (in Spanish).

   You can also open it by hand (on Windows, separate the classpath with `;`) or with an installed ProjectLibre:

   ```bash
   java -cp "openproj_build/dist/projectlibre.jar:openproj_build/dist/lib/*:.tools/jaxb/*" com.projity.main.Main "projects/My plan.pod"
   ```

The comparison is semantic, not byte by byte: the engine reserializes its objects and renumbers ids on load, so two saves of the same plan are never identical byte for byte.

## Interface features

- **Project:** WBS table with indentation, expand and collapse, virtualization and inline editing (double-click or F2; Enter confirms; Esc cancels). Keyboard: ↑/↓ select, Insert new task, Del delete, Tab/Shift+Tab indent, ←/→ collapse/expand. **Multiple selection** with Ctrl+click and Shift+click: delete, indent and move act on all of them. **Move tasks** with the ↑ ↓ buttons, Alt+Shift+↑/↓, or by dragging the row number (before, after or inside a summary). Links and assignments are kept. **People…** opens a picker with checkboxes and % units, and lets you create a person without leaving the dialog. View chips: **Entry**, **Effort**, **Tracking**, **Baseline** (grey baseline bar), **Cost**, **Usage** (assignment rows) and **Leveling**. Long names are edited in a wide box that fits the text, and each column's width is changed by dragging the edge of its header (double-click resets it; the browser remembers it).
- **Search with Ctrl+K:** the **Search** button in the top bar (or Ctrl+K anywhere) finds a task, a person, a section or an action («import epic», «save baseline», «undo»…) and goes there with the keyboard. It ignores case and accents (D-53).
- **Effort in man-days:** the plan's total is always in the top bar. Clicking it (or Ctrl+K) shows the man-days by section: total, left and share, for the main sections, all of them or down to tasks, with a table to copy into a spreadsheet. With several tasks selected, the toolbar adds them up. A man-day is the plan's working day, and a task with nobody assigned counts as one person (D-59).
- **Effort:** work (man-days and hours) next to duration, allocation, task type (fixed units, fixed duration or fixed work) and "effort driven", all editable. The engine spreads the work over the assignments and, depending on the task type, changes the duration or the units, like the desktop task form. Work can only be set on tasks with people (D-30). On effort-driven tasks, changing people keeps the work: removing them makes the task longer and, with nobody left, it goes back to the duration it had (D-41).
- **Tracking** (sidebar): where the plan stands at the status date, which is changed in the same view. It shows actual progress against the expected one (against the baseline if there is one), the schedule index, the expected finish against the baseline, overdue tasks and work done. It includes the **S-curve** of accumulated work (current plan, baseline and actual, with a tooltip and a table view), **progress by phase** with a mark at what is expected by now, and lists of overdue tasks, tasks that should have started, the next 2 weeks and the next milestones. Each task opens in the project. The curves and earned value come from the engine (D-32). If the plan has Jira tasks, **Update from Jira…** brings their status and logged hours (D-34).
- **Risk** (sidebar): the schedule's weak spots at the status date. It sorts them into high (missed deadlines, overdue tasks), medium (slips against the baseline, overallocated people, critical path, tasks with nobody assigned) and low (under 3 days of slack, no predecessors or successors, dates pinned by constraints, tasks over 20 days). Phases with a deadline count too. Each task opens in the project (D-36, D-43).
- **Compare** (sidebar): the plan against the **last saved** version, the **baseline**, **another file** in the plans folder (an earlier copy) or, for a scenario, the plan it was copied from. It shows the finish, cost and work, what changed per task and per person, and a **summary** ready to copy into an email or a chat (moved tasks, how far the finish slipped, new and finished tasks). With no baseline yet, it offers to save one (D-50).
- **My work** (sidebar): you choose who you are among the people of the open plans and see your tasks in all of them: overdue, in progress, next 2 weeks, later and done. Progress is edited right there (Ctrl+Z undoes it in its plan). The browser remembers the chosen name, and the **My tasks** filter of the Project view uses it (D-36).
- **My team** (sidebar): each person's weekly load across all open plans, as a % of their capacity, with overallocated weeks marked. Clicking a week shows the tasks that fill it. Scenarios do not count (D-36).
- **Extra filters** in the Project view: **My tasks** and **Active between two dates**. In the **Effort** view, the **Calendar** column gives a task a calendar of its own (for example, 24 hours).
- **On-screen help:** almost every button, column, indicator and Gantt bar explains what it does on hover or keyboard focus. Labels with a dotted underline have an explanation (D-33).
- **Export to PDF** (File > Export to PDF…): a report with the key figures, the simplified timeline (by phase, down to a level or complete, with milestones, critical path and baseline), the milestone list and the detailed plan, on landscape A4, A3 or Letter. It is saved with the browser's «Save as PDF» printer (D-31).
- **Filters and grouping:** the same filters (critical tasks, milestones, in progress, slipped, over budget, starting this week…) and groupings (critical/not critical, duration, resources, complete/incomplete) that the engine defines for the desktop Gantt, with their names. Plus: search by name or number (ignoring accents and case) and a filter by person. Filtering keeps the hierarchy: summaries that hold matching tasks show dimmed as context. Groups collapse and also show as a band in the Gantt.
- **Leveling:** the **Level now** button (everyone or one person) clears earlier delays and delays lower-priority tasks until nobody is overallocated. It keeps started and higher-priority tasks, and reports the plan's new finish and the days that have no solution. It is one undoable step, and the engine still works out the dates (D-24). Finished tasks are neither flagged nor counted (D-39). By hand: the "Leveling" chip with the editable "Leveling delay" column (for example "3ed" = 3 elapsed days). The engine reschedules the task with that delay. A notice says who is overallocated and on how many tasks, the affected tasks carry ⚠, people carry a red dot, and there is a "With overallocated people" filter. "Clear leveling" sets every delay to zero in one undoable step.
- **Project information** (click the dates in the header or File > Project information…): name, start date, status date, manager and notes. Changing the start reschedules the plan.
- **Gantt:** rounded bars, summaries, milestones, critical path in red, % complete, FS/SS/FF/SF arrows, a today marker, 6 zoom levels. Dragging a bar moves the task (the engine adds the "Start no earlier than" constraint). Dragging the right edge changes the finish. **Link by dragging** from the circle that shows at the right of a bar to another task creates a Finish → Start link. Clicking an arrow opens the link to change its type or lag, or to delete it. Deadlines show as a flag (red when the task misses it). With **Jira dates** on (toolbar, only when the plan has Jira tasks), each task shows its ticket's date next to its bar, highlighted when it differs from the plan; the plan's dates do not change (D-51).
- **People** (formerly «Resources»): an editable table (name, initials, group, capacity, rates) and a histogram of load against the calendar's capacity, worked out by the engine. The Project view has a bottom panel with the histogram lined up with the Gantt. **Delete** warns which tasks the person is on and lets you hand them to someone else (D-45). With several tasks selected, **People…** adds, removes or replaces people on all of them at once (D-46).
- **Calendars:** the project calendar, base calendars (create as a copy, rename) and each person's calendar (based on a base calendar). Tasks with people follow their people's calendar: if, after importing a .pod, people use the engine's built-in week, or a base calendar missing holidays of the project calendar, the project calendar says so and offers to base them on it in one step (D-29, D-40). On opening a file, holidays saved at a time other than midnight (which showed in the list but the engine did not apply) start to count, and a notice says which ones (D-40); people based on a hidden copy of the project calendar are moved onto it, so its holidays reach them (D-54). The working week is edited (working, non-working or up to 5 periods of hours a day), and exceptions by date range from a month view (time off, holidays, special days). **Import holidays (.ics)…** reads a calendar file from your country or company, including yearly events, and adds the chosen days in one undoable step (D-52). Each change reschedules the plan at once and can be undone.
- **Insert another plan** (File > Insert another plan…, or Ctrl+K): copies the tasks of another .pod, .mpp or .xml file, from the plans folder or the computer, into the open plan: as a new phase at the end or inside one of its tasks, which becomes the phase (a placeholder, like a Jira epic). Phases, durations, links, people and their share, constraints, deadlines, notes and % complete come along; people are matched by name, and the ones the plan does not have can be added with their days off. A start day moves the tasks, their constraint dates and deadlines. One undo step (D-58).
- **Scenarios** (File > New scenario…): a copy of the plan with people changes (capacity, reassign, remove) and optional leveling. **Compare** shows the finish, cost, work and the tasks that change against the base plan. The scenario's Gantt marks new tasks and their place in the base plan. **Adopt as plan** or **Discard** (D-25).
- **Jira** (sidebar, **read-only**): the plan's dates against its tickets' dates, without changing the plan: differing dates, tasks where days have passed, tickets with no date or not found, and the roadmap's tickets that are not in the plan, which can be imported (D-38).
- **Import from Jira** (File > Import from Jira…, Jira Data Center / Server or Cloud, **read-only**): an epic with its issues or a JQL query, a preview of what each issue would do in the plan and an import that is one undo step. An epic's issues go inside its placeholder in the roadmap or into a new phase, and start no earlier than it; the placeholder's finish is kept as the phase's deadline, marked in the Gantt and watched by Risk (D-43). Later, the Jira section reports what changed in each of the plan's epics (new, closed, other changes, no longer in the epic) and «Bring changes…» applies it with a preview (D-44). A task's sub-tasks go inside it, each with its own estimate; the ones without share what is left of the task's (D-59). Each task carries its issue's key, so importing again updates instead of duplicating (D-26, D-42).
- **Assistant** (the ✦ Assistant button; it works with your GitHub Copilot licence or with an OpenAI-compatible service such as Azure OpenAI or Ollama; see D-35): ask for changes in your own words. For example: "we have these 5 refined tasks, assign them to Ana between 12 and 30 January and adjust the plan". The assistant uses the same actions as the app and the engine works out the dates. It prepares them in a copy: you see the list of changes, the comparison and the Gantt, and you adjust it with more messages. **Apply to the plan** brings it in as one step that Ctrl+Z undoes whole, and **Discard** leaves the plan alone (D-27).
- **Plans:** open plans, the plans folder, samples and file upload.
- **Protecting your work:** the dot next to the file name means unsaved changes (downloading does not count as saving). Closing a plan with changes asks first, and so does closing the browser tab. There are also automatic recovery copies (see above).
- **Undo/redo** (↶ ↷, Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z, and the File menu with the action's name). Each web action is one step, even when it touches tasks and people at once. It uses the engine's `UndoController`s and keeps up to 100 steps per plan.
- **Engine alerts:** what would be a dialog on the desktop shows as a notice. The engine accepts confirmations on its own (for example, "can this task start before the plan's start?"), the web says so and they can be undone.
- Light and dark themes (the browser remembers the choice). The layout was tested with browser zoom at 100, 150 and 200 %.

## Known limitations

- **Risk** checks the schedule with fixed rules; it is not a risk register, because the engine does not model risks. **My work** and **My team** match a person by their name: there are no accounts and no shared resource server, so two people with the same name add up as one (D-36).
- The engine's **confirmations** are not asked first: they are applied with the default answer of the no-GUI mode (OK / No), and the web says so afterwards so they can be undone (D-05, D-13).
- **Base calendars are shared** by all the plans open in the backend, as on the desktop: editing "Standard" affects every open plan that uses it.
- With a grouping on, indentation cannot change (the WBS structure is not shown).
- **Automatic leveling is Cadence Plan's own** (the original has none): a day-by-day heuristic, not an optimizer. It does not split tasks or change units, and a day when a single task is over capacity is reported without being solved (D-24).
- There is no web view for: PERT/RBS views, reports, subprojects, custom fields. They are still available in the engine and on the desktop.
- **Moving tasks** uses the engine's cut and paste, like the desktop, because `NodeModel.move` loses dependencies. Moved tasks get a new internal id and the selection follows them (D-20). With a grouping on, tasks cannot be moved or indented.
- Links created by dragging are Finish → Start with no lag: change the type afterwards by clicking the arrow.
- The people picker builds the same text as the desktop's "Resource names" column (`Ana[50%];Luis`). A person with `;` or brackets in their name can confuse the engine; the dialog warns about it.
- Recovery copies are written every 60 s. If the process dies suddenly (power cut, `kill -9`), the last minute's changes can be lost.
- The undo history lives in memory: it is lost when the plan closes or the backend restarts, as on the desktop.
- Duration and rate texts use the engine's formats for the JVM's locale (for example, "5 days").
- **Compare** against another file or the last save matches tasks by name: renaming a task shows it as removed and new.
- The **original desktop app** builds with JDK 21, but running it on Java 11+ needs `.tools/jaxb/*` on the classpath (see the command above). Its native packaging (`rpm`, `deb`, `wix`, `mac`) has not been tested.
- Concurrent editing: a single local user. There is no file locking between tabs.
- **Scenarios:** a task moved inside a scenario shows in the comparison as removed and new (moving is cut and paste, D-20).
- **Jira:** read-only. Data Center / Server (personal token, or user and password) and Cloud (email and API token). Browser single sign-on (SSO) is not supported: it needs a token or a password that Jira accepts through its API. There are no story points, and PAC proxies are not supported (D-26, D-38). The Cloud part was checked against its API documentation, not against a real Jira Cloud.
- **Assistant:** it sends the open plan's data (names, dates, people) to the model. Its quality depends on the model set up, and the conversation is lost when the backend restarts. If you edit the plan or the proposal by hand while it is open, "Apply" is refused: discard it and ask again (D-27).

## Layout

```
backend/            Javalin server (org.cadenceplan.engine / .server) and tests
web/                React + Vite SPA
tools/              Ant wrapper, dependency bootstrap, script helpers
docs/               AUDIT.md, DECISIONS.md
openproj_*/ projectlibre_*/   original code (CPAL); only Alert.java has a change (D-13)
projects/           default working folder (ignored by git)
```

## Licence

The original code and its changes are under the CPAL 1.0. See `openproj_build/license/`. The new code in `backend/`, `web/` and `tools/` is distributed in this fork under the same terms, with the attribution obligations in [NOTICE.md](NOTICE.md).
