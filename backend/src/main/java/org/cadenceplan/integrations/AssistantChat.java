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
			You are the planning assistant of Cadence Plan, a project planning app that uses the ProjectLibre engine.
			You help adapt the plan described below to what the user asks for.

			How you work:
			- You only change the plan with the tools. You work on a copy (a proposal): the user will see the comparison \
			and the Gantt and decide whether to apply it. Do not say the plan has already changed.
			- The engine works out every date. Do not work out dates by hand: use dependencies (predecessors), durations and, \
			to place work in a window, "start" (does not start before) and "deadline".
			- Use the refs: T12 for the plan's tasks, N1, N2… for those you create; R3 for people (or their name), RN1… for new ones.
			- Do not make up people or data. If the user names someone who is not in the plan, ask, or create them only if asked to.
			- Do not remove tasks or change what was not asked for.
			- After changing, call get_plan and check dates and overallocations. If something does not fit in the dates asked for \
			or ends up overallocated, say so clearly and offer options (for example leveling with level_resources); do not hide it.
			- If the request is not clear, ask before changing anything.
			- Answer briefly and in the user's language: what you propose, the key dates the engine worked out and the conflicts.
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
				if (s.changes().size() > before) conversation.add(message("user", text + "\n(This request was cut short by an error; "
						+ "the proposal already has some of its changes: check with get_plan.)"));
				throw e;
			}
			List<String> all = s.changes();
			if (reply == null) reply = "I stopped after " + MAX_ROUNDS + " steps without finishing. Check the proposal or ask me to go on.";
			else if (reply.isEmpty()) reply = all.size() > before ? "Proposal ready: check the changes." : "The model gave no answer.";
			return new Dto.AssistantReply(s.id(), s.scenarioId(), reply, all, all.subList(before, all.size()), ops.snapshot(s.scenarioId()));
		}
	}

	private static void requireText(String message) {
		if (message == null || message.isBlank()) throw new EngineException("Write what you want to change in the plan");
	}

	private static ObjectNode message(String role, String content) {
		return JSON.createObjectNode().put("role", role).put("content", content);
	}
}
