/*
 * Cadence Plan - manual compatibility check against the original desktop application.
 * Compiled and run with the desktop classpath only (projectlibre.jar + its libs): no backend
 * code is loaded in this process.
 */
package org.cadenceplan.desktopcheck;

import java.awt.Frame;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Iterator;

import javax.imageio.ImageIO;
import javax.swing.JFrame;
import javax.swing.SwingUtilities;

import com.projity.configuration.Configuration;
import com.projity.datatype.Duration;
import com.projity.field.Field;
import com.projity.grouping.core.Node;
import com.projity.grouping.core.model.NodeModel;
import com.projity.pm.assignment.Assignment;
import com.projity.pm.graphic.frames.DocumentFrame;
import com.projity.pm.graphic.frames.GraphicManager;
import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.task.NormalTask;
import com.projity.pm.task.Project;

/**
 * Starts the ProjectLibre desktop application with a .pod, the same way a double-click or
 * "projectlibre file.pod" does (Main -> StartupFactory.doStartupAction ->
 * GraphicManager.loadLocalDocument, the method behind File > Open). Once the desktop has
 * loaded it, writes what the desktop's own model holds to desktop.json and paints the window
 * (only the application window, never the screen) to PNG files, then exits without saving.
 *
 * args: file.pod outDir
 */
public final class DesktopCheck {
	public static void main(String[] args) throws Exception {
		// resolved here, not via Compare: this process must not load backend or Jackson classes
		java.nio.file.Path given = java.nio.file.Paths.get(args[0]);
		String file = (given.isAbsolute() ? given : java.nio.file.Paths.get(System.getProperty("cadence.base", ".")).resolve(given))
				.toAbsolutePath().normalize().toString();
		File out = new File(args[1]);
		out.mkdirs();
		com.projity.main.Main.main(new String[] { file });

		Project[] project = new Project[1];
		for (int i = 0; i < 240 && project[0] == null; i++) {
			Thread.sleep(500);
			SwingUtilities.invokeAndWait(() -> {
				GraphicManager gm = GraphicManager.getInstance();
				DocumentFrame df = gm == null ? null : gm.getCurrentFrame();
				if (df != null && df.getProject() != null) project[0] = df.getProject();
			});
		}
		if (project[0] == null) {
			System.out.println("DESKTOP-FAIL the desktop application did not load " + file);
			System.exit(2);
		}
		Thread.sleep(4000); // let the Gantt finish rendering

		StringBuilder json = new StringBuilder();
		SwingUtilities.invokeAndWait(() -> dump(project[0], json));
		try (Writer w = new OutputStreamWriter(Files.newOutputStream(new File(out, "desktop.json").toPath()), StandardCharsets.UTF_8)) {
			w.write(json.toString());
		}
		paint(new File(out, "desktop-gantt.png"));
		SwingUtilities.invokeAndWait(() -> GraphicManager.getInstance().getCurrentFrame().activateResourceView());
		Thread.sleep(2500);
		paint(new File(out, "desktop-resources.png"));
		System.out.println("DESKTOP-OK " + out.getAbsolutePath());
		System.exit(0);
	}

	/** Paints the application window into an image (no screen capture: other windows never appear). */
	private static void paint(File png) throws Exception {
		BufferedImage[] img = new BufferedImage[1];
		SwingUtilities.invokeAndWait(() -> {
			Frame f = GraphicManager.getInstance().getFrame();
			f.setExtendedState(Frame.NORMAL);
			f.setSize(1500, 880);
			f.validate();
		});
		Thread.sleep(1500);
		SwingUtilities.invokeAndWait(() -> {
			JFrame f = (JFrame) GraphicManager.getInstance().getFrame();
			java.awt.Container root = f.getRootPane();
			img[0] = new BufferedImage(root.getWidth(), root.getHeight(), BufferedImage.TYPE_INT_RGB);
			Graphics2D g = img[0].createGraphics();
			root.printAll(g);
			g.dispose();
		});
		ImageIO.write(img[0], "png", png);
	}

	private static void dump(Project p, StringBuilder j) {
		NodeModel model = p.getTaskOutline();
		int assignmentNodes = 0; // the desktop GUI adds assignment rows to the task outline for its usage views
		for (Iterator<?> i = model.iterator(); i.hasNext();) if (((Node) i.next()).getImpl() instanceof Assignment) assignmentNodes++;
		j.append("{\"project\":{\"name\":").append(q(p.getName())).append(",\"start\":").append(p.getStart())
				.append(",\"finish\":").append(p.getEnd()).append("},\"assignmentNodesInTaskOutline\":").append(assignmentNodes)
				.append(",\"tasks\":[");
		boolean first = true;
		for (Iterator<?> i = model.iterator(); i.hasNext();) {
			Node n = (Node) i.next();
			if (!(n.getImpl() instanceof NormalTask t)) continue;
			if (!first) j.append(',');
			first = false;
			Object cost = field("Field.cost").getValue(n, model, null); // node-aware: summaries roll up like the grid
			Object work = field("Field.work").getValue(n, model, null);
			j.append("{\"id\":").append(t.getId()).append(",\"name\":").append(q(t.getName()))
					.append(",\"start\":").append(t.getStart()).append(",\"finish\":").append(t.getEnd())
					.append(",\"durationText\":").append(q(text("Field.duration", t)))
					.append(",\"predecessorsText\":").append(q(text("Field.predecessors", t)))
					.append(",\"resourceNames\":").append(q(t.getResourceNames()))
					.append(",\"percentComplete\":").append(t.getPercentComplete())
					.append(",\"levelingDelay\":").append(Duration.millis(t.getLevelingDelay()))
					.append(",\"notes\":").append(q(t.getNotes()))
					.append(",\"milestone\":").append(t.isMilestone())
					.append(",\"summary\":").append(t.isWbsParent())
					.append(",\"critical\":").append(t.isCritical())
					.append(",\"cost\":").append(cost instanceof Number c ? c.doubleValue() : 0)
					.append(",\"workHours\":").append(work instanceof Duration d ? Duration.millis(d.getEncodedMillis()) / 3_600_000d : 0)
					.append(",\"assignments\":[");
			boolean fa = true;
			for (Object o : t.getAssignments()) {
				Assignment a = (Assignment) o;
				if (a.isDefault() || !(a.getResource() instanceof ResourceImpl r)) continue; // the "unassigned" placeholder
				if (!fa) j.append(',');
				fa = false;
				j.append("{\"resource\":").append(q(r.getName())).append(",\"units\":").append(a.getUnits())
						.append(",\"workHours\":").append(a.getWork(null) / 3_600_000d).append('}');
			}
			j.append("]}");
		}
		j.append("],\"resources\":[");
		first = true;
		for (Object o : p.getResourcePool().getResourceList()) {
			if (!(o instanceof ResourceImpl r) || r.isDefault()) continue;
			if (!first) j.append(',');
			first = false;
			j.append("{\"name\":").append(q(r.getName())).append(",\"initials\":").append(q(r.getInitials()))
					.append(",\"group\":").append(q(r.getGroup())).append(",\"maxUnits\":").append(r.getMaximumUnits())
					.append(",\"standardRateText\":").append(q(text("Field.standardRate", r)))
					.append(",\"cost\":").append(r.getCost(null)).append('}');
		}
		j.append("]}");
	}

	private static Field field(String id) {
		return Configuration.getFieldFromId(id);
	}

	private static String text(String id, Object o) {
		Field f = field(id);
		return f == null ? null : f.getText(o, null);
	}

	private static String q(String s) {
		if (s == null) return "null";
		StringBuilder b = new StringBuilder("\"");
		for (char c : s.toCharArray()) {
			if (c == '"' || c == '\\') b.append('\\').append(c);
			else if (c < 0x20 || c > 0x7e) b.append(String.format("\\u%04x", (int) c));
			else b.append(c);
		}
		return b.append('"').toString();
	}
}
