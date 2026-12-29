package app.aero.identidade.interno;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.net.URLDecoder;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Optional;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Cookie de sessão assinado pelo Better Auth: {@code token.assinatura}, codificado como URL. */
final class CookieAssinado {

	private static final String ALGORITMO = "HmacSHA256";

	private CookieAssinado() {
	}

	/** O token, ou vazio se o cookie for inválido. */
	static Optional<String> extrairToken(String segredo, String cookie) {
		if (cookie == null) {
			return Optional.empty();
		}
		String valor;
		try {
			// Em cookie o "+" é literal, mas o URLDecoder o trocaria por espaço.
			valor = URLDecoder.decode(cookie.replace("+", "%2B"), UTF_8);
		}
		catch (IllegalArgumentException malformado) {
			return Optional.empty();
		}
		int ponto = valor.lastIndexOf('.');
		if (ponto < 1) {
			return Optional.empty();
		}
		String token = valor.substring(0, ponto);
		byte[] recebida = valor.substring(ponto + 1).getBytes(UTF_8);
		byte[] esperada = Base64.getEncoder().encode(calcularHmac(segredo, token));
		// isEqual compara em tempo constante: a demora não revela quanto da assinatura acertou.
		return MessageDigest.isEqual(esperada, recebida) ? Optional.of(token) : Optional.empty();
	}

	private static byte[] calcularHmac(String segredo, String token) {
		try {
			Mac mac = Mac.getInstance(ALGORITMO);
			mac.init(new SecretKeySpec(segredo.getBytes(UTF_8), ALGORITMO));
			return mac.doFinal(token.getBytes(UTF_8));
		}
		catch (GeneralSecurityException impossivel) {
			// Todo Java tem o HmacSHA256.
			throw new IllegalStateException(impossivel);
		}
	}

}
