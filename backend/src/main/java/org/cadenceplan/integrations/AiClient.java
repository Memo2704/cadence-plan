/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.integrations;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.cadenceplan.engine.EngineException;

/**
 * An OpenAI-compatible chat completions endpoint (DECISIONS D-27, D-35): Azure OpenAI / Foundry,
 * OpenAI, a local Ollama, or any service with the same API. GitHub Models, which offered this API
 * with a GitHub token, was retired on 30 July 2026, and Copilot has no such endpoint. Base URL, token (sent as Bearer) and
 * model come from the user's settings; nothing is sent until they are filled in.
 */
public final class AiClient {
	private static final Duration TIMEOUT = Duration.ofSeconds(180);
	private static final ObjectMapper JSON = new ObjectMapper();

	private final Settings settings;

	public AiClient(Settings settings) {
		this.settings = settings;
	}

	/** Fails with a friendly message when the assistant is not set up. */
	public void requireConfigured() {
		if (!settings.ai().configured())
			throw new EngineException("Configura el asistente primero (Ajustes de integraciones → Asistente): dirección, token y modelo");
	}

	/** A one-word round trip, to check address, token and model. */
	public String test() {
		JsonNode m = chat(List.of(JSON.createObjectNode().put("role", "user").put("content", "Responde solo con la palabra: ok")), null);
		String text = m.path("content").asText("").trim();
		return settings.ai().model() + (text.isEmpty() ? " respondió" : " respondió «" + (text.length() > 40 ? text.substring(0, 40) + "…" : text) + "»");
	}

	/** One completion: the model's message (content and/or tool_calls). */
	public JsonNode chat(List<JsonNode> messages, List<Map<String, Object>> tools) {
		requireConfigured();
		Settings.Ai ai = settings.ai();
		String retired = retired(ai.baseUrl());
		if (retired != null) throw new EngineException(retired);
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("model", ai.model());
		body.put("messages", messages);
		if (tools != null && !tools.isEmpty()) {
			body.put("tools", tools);
			body.put("tool_choice", "auto");
		}
		JsonNode res = Http.post(url(ai.baseUrl()), ai.token(), body, "Asistente", TIMEOUT);
		JsonNode m = res.path("choices").path(0).path("message");
		if (!m.isObject())
			throw new EngineException("El modelo no devolvió una respuesta. ¿La dirección es un endpoint compatible con OpenAI (/chat/completions)?");
		return m;
	}

	/** Why a GitHub address cannot work, or null. */
	static String retired(String base) {
		String b = base == null ? "" : base.toLowerCase(java.util.Locale.ROOT);
		if (b.contains("models.github.ai") || b.contains("models.inference.ai.azure.com"))
			return "GitHub Models se retiró el 30 de julio de 2026: esa dirección ya no responde. Usa otro servicio compatible con OpenAI (Azure OpenAI de tu empresa, OpenAI u Ollama).";
		if (b.contains("githubcopilot.com") || b.contains("api.github.com") || b.contains("ghe.com"))
			return "GitHub Copilot no ofrece una API compatible con OpenAI para otras apps, así que el asistente no puede usarlo con un token. Usa otro servicio compatible con OpenAI (Azure OpenAI de tu empresa, OpenAI u Ollama).";
		return null;
	}

	/** base URL up to the API version; /chat/completions is added unless already there */
	static String url(String base) {
		String b = base.trim();
		while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
		return b.endsWith("/chat/completions") ? b : b + "/chat/completions";
	}
}
