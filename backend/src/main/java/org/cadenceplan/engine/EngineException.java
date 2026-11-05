package org.cadenceplan.engine;

/** Error raised while driving the engine; mapped to HTTP 400 (or 404 for {@link NotFound}). */
public class EngineException extends RuntimeException {
	public EngineException(String message) {
		super(message);
	}

	public EngineException(String message, Throwable cause) {
		super(message, cause);
	}

	public static class NotFound extends EngineException {
		public NotFound(String message) {
			super(message);
		}
	}
}
