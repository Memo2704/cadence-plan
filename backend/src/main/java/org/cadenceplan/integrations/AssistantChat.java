/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.integrations;

import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import org.cadenceplan.engine.Assistant;
import org.cadenceplan.engine.Dto;
import org.cadenceplan.engine.EngineException;
import org.cadenceplan.engine.Ops;

/**
 * The conversation with the model: send the plan and the request, run the tools it calls on
 * the proposal, send back what happened, until it answers in words. Network calls happen here,
 * outside the engine lock; every tool runs through {@link Assistant}.
 */
public final class AssistantChat {
	static final int MAX_ROUNDS = 16;
	private static final ObjectMapper JSON = new ObjectMapper();

	static final String RULES = """
			Eres el asistente de planificación de Cadence Plan, una aplicación de proyectos que usa el motor de ProjectLibre.
			Ayudas a adaptar el plan que se describe abajo a lo que pide el usuario.

			Cómo trabajas:
			- Solo cambias el plan con las herramientas. Trabajas sobre una copia (una propuesta): el usuario verá la comparación \
			y el Gantt y decidirá si la aplica. No digas que el plan ya cambió.
			- El motor calcula todas las fechas. No calcules fechas a mano: usa dependencias (predecessors), duraciones y, \
			para colocar trabajo en una ventana, "start" (no empieza antes de) y "deadline" (fecha límite).
			- Usa las refs: T12 para tareas del plan, N1, N2… para las que crees; R3 para recursos (o su nombre), RN1… para los nuevos.
			- No inventes personas ni datos. Si el usuario nombra a alguien que no es recurso, pregúntale o créalo solo si lo pide.
			- No quites tareas ni cambies lo que no se pidió.
			- Después de cambiar, llama a get_plan y comprueba fechas y sobreasignaciones. Si algo no cabe en las fechas pedidas \
			o queda sobreasignado, dilo con claridad y propone opciones (por ejemplo redistribuir con level_resources); no lo ocultes.
			- Si la petición no está clara, pregunta antes de cambiar nada.
			- Responde breve y en el idioma del usuario: qué propones, las fechas clave que calculó el motor y los conflictos.
			""";

	private final Assistant assistant;
	private final AiClient ai;
	private final Ops ops;

	public AssistantChat(Settings settings, Assistant assistant, Ops ops) {
		this.assistant = assistant;
		this.ai = new AiClient(settings);
		this.ops = ops;
	}

	/** A new proposal for {@code baseId}. If the first exchange fails, nothing is left behind. */
	public Dto.AssistantReply start(String baseId, String message) {
		ai.requireConfigured();
		requireText(message);
		Assistant.Session s = assistant.start(baseId);
		try {
			s.conversation().add(message("system", RULES + "\n" + assistant.describe(s, 0)));
			return say(s, message);
		} catch (RuntimeException e) {
			assistant.discard(s.id());
			throw e;
		}
	}

	/** Another message in the same proposal ("mejor que empiece el lunes"). */
	public Dto.AssistantReply say(String sessionId, String message) {
		requireText(message);
		return say(assistant.session(sessionId), message);
	}

	private Dto.AssistantReply say(Assistant.Session s, String text) {
		synchronized (s) {
			List<JsonNode> conversation = s.conversation();
			int mark = conversation.size();
			int before = s.changes().size();
			conversation.add(message("user", text));
			String reply = null;
			try {
				for (int round = 0; round < MAX_ROUNDS && reply == null; round++) {
					JsonNode m = ai.chat(conversation, Assistant.TOOLS);
					JsonNode calls = m.path("tool_calls");
					ObjectNode kept = JSON.createObjectNode().put("role", "assistant");
					String content = m.path("content").isTextual() ? m.path("content").asText() : null;
					if (calls.isArray() && !calls.isEmpty()) {
						kept.put("content", content);
						kept.set("tool_calls", calls);
					} else {
						kept.put("content", content == null ? "" : content);
						reply = content == null ? "" : content.trim();
					}
					conversation.add(kept);
					if (reply != null) break;
					for (JsonNode c : calls) {
						String result = assistant.call(s, c.path("function").path("name").asText(), c.path("function").path("arguments").asText("{}"));
						conversation.add(JSON.createObjectNode().put("role", "tool").put("tool_call_id", c.path("id").asText()).put("content", result));
					}
				}
			} catch (RuntimeException e) {
				// keep the history valid for the next message; changes already made stay in the proposal
				while (conversation.size() > mark) conversation.remove(conversation.size() - 1);
				if (s.changes().size() > before) conversation.add(message("user", text + "\n(Esta petición se interrumpió por un error; "
						+ "la propuesta ya tiene algunos de sus cambios: revisa con get_plan.)"));
				throw e;
			}
			List<String> all = s.changes();
			if (reply == null) reply = "Me detuve tras " + MAX_ROUNDS + " pasos sin terminar. Revisa la propuesta o pídeme que continúe.";
			else if (reply.isEmpty()) reply = all.size() > before ? "Propuesta lista: revisa los cambios." : "El modelo no respondió nada.";
			return new Dto.AssistantReply(s.id(), s.scenarioId(), reply, all, all.subList(before, all.size()), ops.snapshot(s.scenarioId()));
		}
	}

	private static void requireText(String message) {
		if (message == null || message.isBlank()) throw new EngineException("Escribe qué quieres cambiar en el plan");
	}

	private static ObjectNode message(String role, String content) {
		return JSON.createObjectNode().put("role", role).put("content", content);
	}
}
