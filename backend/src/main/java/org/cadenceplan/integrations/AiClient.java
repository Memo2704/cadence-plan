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
 * OpenAI, a local Ollama, GitHub Copilot's API (api.githubcopilot.com, with the
 * Copilot-Integration-Id header it requires) or any service with the same API. GitHub Models was
 * retired on 30 July 2026. Base URL, token (sent as Bearer) and
 * model come from the user's settings; nothing is sent until they are filled in.
 */
public final class AiClient {
	private static final Duration TIMEOUT = Duration.ofSeconds(180);
	/** the integration id Copilot accepts for personal tokens outside an editor (D-35) */
	public static final String COPILOT_INTEGRATION_ID = "copilot-developer-cli";
	public static final String COPILOT_URL = "https://api.githubcopilot.com";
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
		JsonNode res;
		try {
			res = Http.post(url(ai.baseUrl()), ai.token(), body, service(ai), TIMEOUT, headers(ai));
		} catch (EngineException e) {
			throw explained(ai, e);
		}
		JsonNode m = res.path("choices").path(0).path("message");
		if (!m.isObject())
			throw new EngineException("El modelo no devolvió una respuesta. ¿La dirección es un endpoint compatible con OpenAI (/chat/completions)?");
		return m;
	}

	/**
	 * The models the service offers for chat (GET {base}/models), to pick one: needs the address
	 * and the token only. For Copilot, the ones the user's plan and organization policy allow.
	 */
	public List<Map<String, Object>> models() {
		Settings.Ai ai = settings.ai();
		if (!Settings.notBlank(ai.baseUrl()) || !Settings.notBlank(ai.token()))
			throw new EngineException("Escribe la dirección y el token del asistente primero");
		String retired = retired(ai.baseUrl());
		if (retired != null) throw new EngineException(retired);
		String b = url(ai.baseUrl());
		String modelsUrl = b.substring(0, b.length() - "/chat/completions".length()) + "/models";
		JsonNode res;
		try {
			res = Http.get(modelsUrl, ai.token(), service(ai), headers(ai));
		} catch (EngineException e) {
			throw explained(ai, e);
		}
		List<Map<String, Object>> out = new java.util.ArrayList<>();
		java.util.Set<String> seen = new java.util.HashSet<>();
		for (JsonNode m : res.path("data").isArray() ? res.path("data") : res.path("models")) {
			String id = m.path("id").asText(m.path("name").asText(""));
			JsonNode caps = m.path("capabilities");
			String type = caps.path("type").asText("chat");
			// Copilot lists embeddings models and ones the organization's policy turns off
			if (id.isEmpty() || !"chat".equals(type) || "disabled".equals(m.path("policy").path("state").asText("")) || !seen.add(id)) continue;
			Map<String, Object> e = new LinkedHashMap<>();
			e.put("id", id);
			e.put("name", m.path("name").asText(id));
			JsonNode tools = caps.path("supports").path("tool_calls");
			e.put("tools", tools.isBoolean() ? tools.asBoolean() : null);
			out.add(e);
		}
		out.sort(java.util.Comparator.comparing(e -> e.get("id").toString()));
		return out;
	}

	private static String service(Settings.Ai ai) {
		return ai.copilot() ? "GitHub Copilot" : "Asistente";
	}

	/** Copilot refuses requests without an integration id */
	static Map<String, String> headers(Settings.Ai ai) {
		if (!ai.copilot()) return Map.of();
		return Map.of("Copilot-Integration-Id", Settings.notBlank(ai.integrationId()) ? ai.integrationId() : COPILOT_INTEGRATION_ID);
	}

	/** Copilot's refusals usually mean the account or its organization, so say where to look. */
	private static EngineException explained(Settings.Ai ai, EngineException e) {
		String m = e.getMessage() == null ? "" : e.getMessage();
		if (!ai.copilot() || !(m.contains("(401)") || m.contains("(403)") || m.contains(" 400") || m.contains(" 421"))) return e;
		return new EngineException(m + " Comprueba que el token es de una cuenta con licencia de Copilot (por ejemplo, el que muestra «gh auth token»)"
				+ " y que tu organización permite usar Copilot fuera del editor. Con Copilot Business o Enterprise prueba también la dirección"
				+ " de tu plan (api.business.githubcopilot.com o api.enterprise.githubcopilot.com), o la de tu empresa si usa GHE.com.", e);
	}

	/** Why an address cannot work, or null. */
	static String retired(String base) {
		String b = base == null ? "" : base.toLowerCase(java.util.Locale.ROOT);
		if (b.contains("models.github.ai") || b.contains("models.inference.ai.azure.com"))
			return "GitHub Models se retiró el 30 de julio de 2026: esa dirección ya no responde. Para usar tu licencia de Copilot elige el proveedor «GitHub Copilot».";
		return null;
	}

	/** base URL up to the API version; /chat/completions is added unless already there */
	static String url(String base) {
		String b = base.trim();
		while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
		return b.endsWith("/chat/completions") ? b : b + "/chat/completions";
	}
}
