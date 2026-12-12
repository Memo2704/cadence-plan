package org.cadenceplan.engine;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.projity.pm.resource.ResourceImpl;
import com.projity.pm.resource.ResourceType;

/**
 * Mi equipo (DECISIONS D-36): each person's work per period in every open plan, from the
 * engine's own work distribution (the same as the resource histogram). There are no user
 * accounts or shared resource pool, so the same name in two plans is taken as the same person.
 * Scenarios are copies of a plan and are left out, or their work would count twice.
 */
public final class Team {
	private final Engine engine;

	public Team(Engine engine) {
		this.engine = engine;
	}

	public Dto.TeamLoad load(long start, long end, long step) {
		if (end <= start || step <= 0 || (end - start) / step > 260)
			throw new EngineException("Rango de semanas no válido");
		return engine.call(() -> {
			List<Long> starts = new ArrayList<>(), ends = new ArrayList<>();
			for (long s = start; s < end; s += step) {
				starts.add(s);
				ends.add(Math.min(end, s + step));
			}
			int n = starts.size();
			Map<String, Acc> people = new LinkedHashMap<>();
			Long dataStart = null, dataFinish = null;
			for (OpenProject p : engine.list()) {
				if (p.scenario() != null) continue;
				long ps = p.project().getStart(), pf = p.project().getEnd();
				dataStart = dataStart == null ? ps : Math.min(dataStart, ps);
				dataFinish = dataFinish == null ? pf : Math.max(dataFinish, pf);
				for (ResourceImpl r : Mapper.resources(p.project())) {
					String name = r.getName() == null ? "" : r.getName().trim();
					if (name.isEmpty() || r.getResourceType() == ResourceType.MATERIAL) continue;
					Dto.Histogram h = Mapper.histogram(r, start, end, step);
					Acc a = people.computeIfAbsent(name.toLowerCase(Locale.ROOT), k -> new Acc(name, n));
					List<Double> share = new ArrayList<>(n);
					for (int i = 0; i < n; i++) {
						Dto.Bucket b = h.buckets().get(i);
						a.work[i] += b.workHours();
						a.capacity[i] = Math.max(a.capacity[i], b.capacityHours());
						share.add(b.workHours());
					}
					a.projects.add(new Dto.TeamShare(p.id(), p.project().getName(), r.getUniqueId(), share));
				}
			}
			List<Dto.TeamMember> members = new ArrayList<>();
			for (Acc a : people.values())
				members.add(new Dto.TeamMember(a.name, list(a.work), list(a.capacity), a.projects));
			members.sort((x, y) -> x.name().compareToIgnoreCase(y.name()));
			return new Dto.TeamLoad(starts, ends, members, dataStart, dataFinish);
		});
	}

	private static List<Double> list(double[] v) {
		return Arrays.stream(v).boxed().toList();
	}

	private static final class Acc {
		final String name;
		final double[] work, capacity;
		final List<Dto.TeamShare> projects = new ArrayList<>();

		Acc(String name, int n) {
			this.name = name;
			this.work = new double[n];
			this.capacity = new double[n];
		}
	}
}
