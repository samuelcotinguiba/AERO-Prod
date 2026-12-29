package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CookieAssinadoTests {

	private static final String SEGREDO = "segredo-so-para-teste-ção";

	/** Gerado pelo signCookieValue da better-call 1.4.6, a biblioteca que o Better Auth usa. */
	private static final String COOKIE = "tokenDeTeste2.P%2BTfd8NXbJyLms5qarI%2B%2F62jf2OOuWfkrEn94aGTkHc%3D";

	@Test
	void deveExtrairTokenDeCookieDoNode() {
		assertThat(CookieAssinado.extrairToken(SEGREDO, COOKIE)).contains("tokenDeTeste2");
	}

	@Test
	void deveExtrairTokenComSegredoLongo() {
		var cookie = "tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

		assertThat(CookieAssinado.extrairToken("segredo-de-teste-com-mais-de-32-caracteres", cookie))
				.contains("tokenDeTeste003");
	}

	@Test
	void deveAceitarCookieDecodificado() {
		var decodificado = "tokenDeTeste2.P+Tfd8NXbJyLms5qarI+/62jf2OOuWfkrEn94aGTkHc=";

		assertThat(CookieAssinado.extrairToken(SEGREDO, decodificado)).contains("tokenDeTeste2");
	}

	@Test
	void deveRecusarSegredoErrado() {
		assertThat(CookieAssinado.extrairToken("outro-segredo", COOKIE)).isEmpty();
	}

	@Test
	void deveRecusarCookieAlteradoOuMalFormado() {
		var invalidos = new String[] { null, "", "sem-ponto", ".so-assinatura", "tokenDeTeste2.", "%zz",
				COOKIE.replace("tokenDeTeste2", "tokenDeTeste3"), COOKIE.replace("P%2BTf", "Q%2BTf"),
				COOKIE.replace("%3D", ""), COOKIE + "x" };

		for (var cookie : invalidos) {
			assertThat(CookieAssinado.extrairToken(SEGREDO, cookie)).as(String.valueOf(cookie)).isEmpty();
		}
	}

}
