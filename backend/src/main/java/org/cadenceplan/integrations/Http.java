/*
 * Cadence Plan - web front end for the ProjectLibre/OpenProj engine.
 * New code; see README.md and NOTICE.md for licensing and attribution.
 */
package org.cadenceplan.integrations;

import java.io.IOException;
import java.net.ConnectException;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.cadenceplan.engine.EngineException;

/**
 * HTTP for the integrations, set up for a company network: certificates trusted by Windows
 * (where the company's own root usually lives) on top of Java's, and the system proxy
 * ({@code java.net.useSystemProxies}, set by App at startup). Tokens go only in the
 * Authorization header and never into messages or logs.
 */
final class Http {
	static final ObjectMapper JSON = new ObjectMapper();
	private static volatile HttpClient client;

	private Http() {
	}

	static HttpClient client() {
		HttpClient c = client;
		if (c == null) synchronized (Http.class) {
			if (client == null)
				client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).proxy(ProxySelector.getDefault())
						.followRedirects(HttpClient.Redirect.NORMAL).sslContext(sslContext()).build();
			c = client;
		}
		return c;
	}

	static JsonNode get(String url, String token, String service) {
		return get(url, token, service, Map.of());
	}

	/** headers: extra request headers (never the token) */
	static JsonNode get(String url, String token, String service, Map<String, String> headers) {
		HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(60))
				.header("Authorization", "Bearer " + token).header("Accept", "application/json");
		headers.forEach(b::header);
		return send(b.GET().build(), service);
	}

	static JsonNode post(String url, String token, Object body, String service, Duration timeout) {
		return post(url, token, body, service, timeout, Map.of());
	}

	static JsonNode post(String url, String token, Object body, String service, Duration timeout, Map<String, String> headers) {
		String json;
		try {
			json = JSON.writeValueAsString(body);
		} catch (IOException e) {
			throw new EngineException("No se pudo preparar la petición: " + e.getMessage(), e);
		}
		HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(timeout)
				.header("Authorization", "Bearer " + token).header("Accept", "application/json")
				.header("Content-Type", "application/json");
		headers.forEach(b::header);
		return send(b.POST(HttpRequest.BodyPublishers.ofString(json)).build(), service);
	}

	private static JsonNode send(HttpRequest req, String service) {
		HttpResponse<String> res;
		try {
			res = client().send(req, HttpResponse.BodyHandlers.ofString());
		} catch (HttpConnectTimeoutException | ConnectException e) {
			throw new EngineException(service + ": no se pudo conectar con " + req.uri().getHost()
					+ " (¿VPN o proxy?)", e);
		} catch (HttpTimeoutException e) {
			throw new EngineException(service + ": no respondió a tiempo", e);
		} catch (SSLHandshakeException e) {
			throw new EngineException(service + ": certificado no confiable para " + req.uri().getHost()
					+ ". Instala el certificado raíz de la empresa en Windows.", e);
		} catch (IOException e) {
			throw new EngineException(service + ": error de red (" + e.getMessage() + ")", e);
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new EngineException(service + ": petición interrumpida", e);
		}
		int s = res.statusCode();
		if (s == 401) throw new EngineException(service + " rechazó el token (401). Revísalo o genera uno nuevo.");
		if (s == 403) throw new EngineException(service + ": sin permiso (403)." + detail(res.body()));
		if (s == 404) throw new EngineException(service + ": dirección no encontrada (404): " + req.uri().getPath());
		if (s >= 400) throw new EngineException(service + " respondió " + s + "." + detail(res.body()));
		try {
			return res.body() == null || res.body().isBlank() ? JSON.nullNode() : JSON.readTree(res.body());
		} catch (IOException e) {
			throw new EngineException(service + ": la respuesta no es JSON (¿la dirección es correcta?)", e);
		}
	}

	/** First error message in a JSON error body (Jira errorMessages, OpenAI error.message), short. */
	private static String detail(String body) {
		if (body == null || body.isBlank()) return "";
		try {
			JsonNode n = JSON.readTree(body);
			String m = n.path("errorMessages").path(0).asText(null);
			if (m == null) m = n.path("error").path("message").asText(null);
			if (m == null) m = n.path("message").asText(null);
			if (m == null && n.path("error").isTextual()) m = n.path("error").asText();
			if (m == null) return "";
			return " " + (m.length() > 300 ? m.substring(0, 300) + "…" : m);
		} catch (IOException e) {
			return "";
		}
	}

	/** Java's trusted roots plus, on Windows, the machine's (company CAs are installed there). */
	private static SSLContext sslContext() {
		try {
			List<X509TrustManager> managers = new ArrayList<>();
			managers.add(trustManager(null));
			if (System.getProperty("os.name", "").toLowerCase().contains("win")) {
				try {
					KeyStore ks = KeyStore.getInstance("Windows-ROOT");
					ks.load(null, null);
					managers.add(trustManager(ks));
				} catch (Exception e) {
					System.err.println("Certificados de Windows no disponibles: " + e.getMessage());
				}
			}
			X509TrustManager any = new X509TrustManager() {
				@Override
				public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
					managers.get(0).checkClientTrusted(chain, authType);
				}

				@Override
				public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
					CertificateException last = null;
					for (X509TrustManager m : managers) {
						try {
							m.checkServerTrusted(chain, authType);
							return;
						} catch (CertificateException e) {
							last = e;
						}
					}
					throw last;
				}

				@Override
				public X509Certificate[] getAcceptedIssuers() {
					List<X509Certificate> all = new ArrayList<>();
					for (X509TrustManager m : managers) all.addAll(List.of(m.getAcceptedIssuers()));
					return all.toArray(new X509Certificate[0]);
				}
			};
			SSLContext ctx = SSLContext.getInstance("TLS");
			ctx.init(null, new TrustManager[] { any }, null);
			return ctx;
		} catch (Exception e) {
			throw new IllegalStateException("No se pudo preparar TLS", e);
		}
	}

	private static X509TrustManager trustManager(KeyStore ks) throws Exception {
		TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
		f.init(ks);
		for (TrustManager m : f.getTrustManagers())
			if (m instanceof X509TrustManager x) return x;
		throw new IllegalStateException("Sin X509TrustManager");
	}
}
