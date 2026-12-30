package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;

import jakarta.servlet.http.Cookie;

import app.aero.TestcontainersConfiguration;

import org.assertj.core.api.InstanceOfAssertFactories;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/** Cada teste HTTP usa o próprio X-Forwarded-For, para não dividir a contagem com os outros. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "aero.limite-de-leituras=3")
@Import(TestcontainersConfiguration.class)
class FiltroDeLimiteTests {

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String COOKIE =
			"better-auth.session_token=tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	@LocalServerPort
	int porta;

	@Autowired
	JdbcClient jdbc;

	@MockitoSpyBean
	Sessoes sessoes;

	@BeforeEach
	void criarSessao() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-limite', 'Maria Teste', 'limite@exemplo.test', true)
				""").update();
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-limite', 'tokenDeTeste003', 'pessoa-limite', now() + interval '1 hour')
				""").update();
	}

	@AfterEach
	void apagar() {
		// A sessão sai junto, pela chave estrangeira.
		jdbc.sql("delete from \"user\" where id = 'pessoa-limite'").update();
	}

	@Test
	void deveResponder429SemConsultarASessao() throws Exception {
		for (int i = 0; i < 3; i++) {
			assertThat(chamar("GET", "203.0.113.1", COOKIE).statusCode()).isEqualTo(200);
		}

		var barrado = chamar("GET", "203.0.113.1", COOKIE);

		assertThat(barrado.statusCode()).isEqualTo(429);
		assertThat(barrado.headers().firstValue("retry-after").map(Integer::parseInt))
			.hasValueSatisfying(segundos -> assertThat(segundos).isBetween(1, 60));
		assertThat(barrado.body()).startsWith("{\"error\":\"RATE_LIMITED\",\"message\":\"Muitas requisições seguidas.");
		verify(sessoes, times(3)).buscarPessoa(anyString());
	}

	@Test
	void deveContarClientesEEscritasSeparados() throws Exception {
		for (int i = 0; i < 3; i++) {
			chamar("GET", "203.0.113.2", null);
		}

		assertThat(chamar("GET", "203.0.113.2", null).statusCode()).isEqualTo(429);
		assertThat(chamar("GET", "203.0.113.3", null).statusCode()).isEqualTo(401);
		assertThat(chamar("POST", "203.0.113.2", null).statusCode()).isEqualTo(401);
	}

	@Test
	void deveContarOMcpComoLeitura() throws Exception {
		for (int i = 0; i < 3; i++) {
			assertThat(chamar("POST", "/api/mcp", "203.0.113.4", null).statusCode()).isEqualTo(401);
		}

		// Divide a contagem com as leituras e não gasta a das escritas.
		assertThat(chamar("POST", "/api/mcp", "203.0.113.4", null).statusCode()).isEqualTo(429);
		assertThat(chamar("GET", "203.0.113.4", null).statusCode()).isEqualTo(429);
		assertThat(chamar("POST", "203.0.113.4", null).statusCode()).isEqualTo(401);
	}

	@Test
	void deveContarOutroPostComoEscrita() throws Exception {
		// Passa das 3 leituras e só para nas 60 escritas.
		for (int i = 0; i < 60; i++) {
			assertThat(chamar("POST", "203.0.113.5", null).statusCode()).isEqualTo(401);
		}

		assertThat(chamar("POST", "203.0.113.5", null).statusCode()).isEqualTo(429);
		assertThat(chamar("POST", "/api/mcp", "203.0.113.5", null).statusCode()).isEqualTo(401);
	}

	@Test
	void deveEnviarCabecalhosDeSegurancaNo200No401ENo429() throws Exception {
		var aceito = chamar("GET", "203.0.113.6", COOKIE);
		var semSessao = chamar("GET", "203.0.113.6", null);
		chamar("GET", "203.0.113.6", null);
		var barrado = chamar("GET", "203.0.113.6", null);

		assertThat(List.of(aceito, semSessao, barrado)).extracting(HttpResponse::statusCode)
				.containsExactly(200, 401, 429);
		for (var resposta : List.of(aceito, semSessao, barrado)) {
			var cabecalhos = resposta.headers();
			var status = "status " + resposta.statusCode();
			assertThat(cabecalhos.allValues("x-content-type-options")).as(status).containsExactly("nosniff");
			assertThat(cabecalhos.allValues("x-frame-options")).as(status).containsExactly("DENY");
			assertThat(cabecalhos.allValues("referrer-policy")).as(status).containsExactly("no-referrer");
			assertThat(cabecalhos.allValues("cache-control")).as(status)
					.singleElement(InstanceOfAssertFactories.STRING)
					.contains("no-store");
		}
	}

	@Test
	void deveUsarOEnderecoEncaminhadoPelaRedeLocal() {
		for (var proxy : new String[] { "127.0.0.1", "0:0:0:0:0:0:0:1", "172.18.0.5", "::ffff:10.0.0.7" }) {
			var pedido = montarPedido(proxy);
			pedido.addHeader("X-Forwarded-For", "200.1.2.3, 172.18.0.2");

			assertThat(FiltroDeLimite.montarChave(pedido)).as(proxy).isEqualTo("200.1.2.3");
		}
	}

	@Test
	void deveIgnorarEnderecoEncaminhadoVindoDeFora() {
		for (var endereco : new String[] { "8.8.8.8", "172.32.0.1" }) {
			var pedido = montarPedido(endereco);
			pedido.addHeader("X-Forwarded-For", "1.1.1.1");
			pedido.setCookies(new Cookie("better-auth.session_token", "qualquer"));

			assertThat(FiltroDeLimite.montarChave(pedido)).isEqualTo(endereco);
		}
	}

	@Test
	void deveContarPaginasDoServidorWebPorSessao() {
		var ana = montarPedido("172.18.0.5");
		ana.setCookies(new Cookie("__Secure-better-auth.session_token", "ana"));
		var bia = montarPedido("172.18.0.5");
		bia.setCookies(new Cookie("__Secure-better-auth.session_token", "bia"));
		// O cookie que conta é o mesmo que autentica: um segundo cookie inventado não muda a chave.
		var anaComOutro = montarPedido("127.0.0.1");
		anaComOutro.setCookies(new Cookie("better-auth.session_token", "inventado"),
				new Cookie("__Secure-better-auth.session_token", "ana"));

		var chave = FiltroDeLimite.montarChave(ana);

		assertThat(chave).startsWith("sessao:").doesNotContain("ana");
		assertThat(FiltroDeLimite.montarChave(anaComOutro)).isEqualTo(chave);
		assertThat(FiltroDeLimite.montarChave(bia)).isNotEqualTo(chave);
		assertThat(FiltroDeLimite.montarChave(montarPedido("172.18.0.5"))).isEqualTo("172.18.0.5");
	}

	private static MockHttpServletRequest montarPedido(String endereco) {
		var pedido = new MockHttpServletRequest();
		pedido.setRemoteAddr(endereco);
		return pedido;
	}

	private HttpResponse<String> chamar(String metodo, String cliente, String cookie)
			throws IOException, InterruptedException {
		return chamar(metodo, "/api/me/access", cliente, cookie);
	}

	private HttpResponse<String> chamar(String metodo, String caminho, String cliente, String cookie)
			throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + caminho))
				.method(metodo, HttpRequest.BodyPublishers.noBody())
				.header("X-Forwarded-For", cliente);
		if (cookie != null) {
			pedido.header("Cookie", cookie);
		}
		try (var http = HttpClient.newHttpClient()) {
			return http.send(pedido.build(), HttpResponse.BodyHandlers.ofString());
		}
	}

}
