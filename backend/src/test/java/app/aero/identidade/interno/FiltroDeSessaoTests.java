package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import app.aero.TestcontainersConfiguration;
import app.aero.identidade.Pessoa;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.skyscreamer.jsonassert.JSONAssert;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import({ TestcontainersConfiguration.class, FiltroDeSessaoTests.QuemSouEu.class })
class FiltroDeSessaoTests {

	private static final String SEGURO = "__Secure-better-auth.session_token=";

	private static final String COMUM = "better-auth.session_token=";

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String VALIDO = "tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	private static final String FALSO = "tokenDeTeste003.assinatura-falsa";

	/** Rota que só existe neste teste, para ver quem o filtro autenticou. */
	@RestController
	static class QuemSouEu {

		@GetMapping("/teste/quem-sou-eu")
		Pessoa quemSouEu(@AuthenticationPrincipal Pessoa pessoa) {
			return pessoa;
		}

		@GetMapping("/teste/autenticacao")
		String autenticacao(Authentication autenticacao) {
			return autenticacao.getClass().getSimpleName() + " " + autenticacao.getCredentials() + " "
					+ autenticacao.getAuthorities();
		}

	}

	@LocalServerPort
	int porta;

	@Autowired
	JdbcClient jdbc;

	@BeforeEach
	void criarSessao() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-filtro', 'Maria Teste', 'filtro@exemplo.test', true)
				""").update();
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-filtro', 'tokenDeTeste003', 'pessoa-filtro', now() + interval '1 hour')
				""").update();
	}

	@AfterEach
	void apagar() {
		// A sessão sai junto, pela chave estrangeira.
		jdbc.sql("delete from \"user\" where id = 'pessoa-filtro'").update();
	}

	@Test
	void autenticaPelosDoisNomesDeCookie() throws Exception {
		for (String cookie : new String[] { COMUM + VALIDO, SEGURO + VALIDO }) {
			var resposta = chamar(cookie);

			assertThat(resposta.statusCode()).as(cookie).isEqualTo(200);
			JSONAssert.assertEquals("""
					{"id":"pessoa-filtro","nome":"Maria Teste","email":"filtro@exemplo.test","emailConfirmado":true}
					""", resposta.body(), true);
			assertThat(resposta.headers().allValues("set-cookie")).isEmpty();
		}
	}

	@Test
	void autenticaSemSenhaNemPapeis() throws Exception {
		assertThat(chamar("/teste/autenticacao", COMUM + VALIDO).body())
				.isEqualTo("PreAuthenticatedAuthenticationToken null []");
	}

	@Test
	void cookieVencidoResponde401() throws Exception {
		jdbc.sql("update session set expires_at = now() - interval '1 second' where id = 'sessao-filtro'").update();

		for (String cookie : new String[] { COMUM + VALIDO, SEGURO + VALIDO }) {
			assertThat(chamar(cookie).statusCode()).as(cookie).isEqualTo(401);
		}
	}

	@Test
	void oCookieSecureTemPrioridadeEmQualquerOrdem() throws Exception {
		assertThat(chamar(COMUM + FALSO + "; " + SEGURO + VALIDO).statusCode()).isEqualTo(200);
		assertThat(chamar(COMUM + VALIDO + "; " + SEGURO + FALSO).statusCode()).isEqualTo(401);
	}

	@Test
	void semCookieValidoResponde401MesmoDepoisDeUmPedidoAutenticado() throws Exception {
		assertThat(chamar(COMUM + VALIDO).statusCode()).isEqualTo(200);

		var alterado = VALIDO.replace("tokenDeTeste003", "tokenDeTeste004");

		for (String cookie : new String[] { null, COMUM + FALSO, COMUM + alterado, SEGURO + alterado, "outro=" + VALIDO }) {
			var resposta = chamar(cookie);

			assertThat(resposta.statusCode()).as(String.valueOf(cookie)).isEqualTo(401);
			assertThat(resposta.body()).isEqualTo("{\"error\":\"UNAUTHORIZED\"}");
		}
	}

	private HttpResponse<String> chamar(String cookie) throws IOException, InterruptedException {
		return chamar("/teste/quem-sou-eu", cookie);
	}

	private HttpResponse<String> chamar(String rota, String cookie) throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + rota));
		if (cookie != null) {
			pedido.header("Cookie", cookie);
		}
		try (var cliente = HttpClient.newHttpClient()) {
			return cliente.send(pedido.build(), HttpResponse.BodyHandlers.ofString());
		}
	}

}
