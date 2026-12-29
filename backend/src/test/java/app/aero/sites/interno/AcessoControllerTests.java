package app.aero.sites.interno;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import app.aero.TestcontainersConfiguration;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.skyscreamer.jsonassert.JSONAssert;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class AcessoControllerTests {

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String COOKIE =
			"better-auth.session_token=tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	@LocalServerPort
	int porta;

	@Autowired
	JdbcClient jdbc;

	@BeforeEach
	void criarSessao() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-rota', 'Maria Teste', 'rota@exemplo.test', true)
				""").update();
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-rota', 'tokenDeTeste003', 'pessoa-rota', now() + interval '1 hour')
				""").update();
		jdbc.sql("insert into organization (id, name, slug) values ('org-rota', 'Org', 'org-rota')").update();
	}

	@AfterEach
	void apagar() {
		// Sessão, acessos e sites saem junto, pelas chaves estrangeiras.
		jdbc.sql("delete from organization where id = 'org-rota'").update();
		jdbc.sql("delete from \"user\" where id = 'pessoa-rota'").update();
	}

	@Test
	void deveResponderNoFormatoDoNode() throws Exception {
		jdbc.sql("""
				insert into sites (id, organization_id, name, slug, url)
				values ('00000000-0000-0000-0000-000000000001', 'org-rota', 'Loja', 'loja', null)
				""").update();
		jdbc.sql("""
				insert into site_members (site_id, user_id, role)
				values ('00000000-0000-0000-0000-000000000001', 'pessoa-rota', 'viewer')
				""").update();

		var resposta = chamar(COOKIE);

		assertThat(resposta.statusCode()).isEqualTo(200);
		// Modo estrito: nenhum campo a mais, e a lista de permissões na mesma ordem.
		JSONAssert.assertEquals("""
				{"userId":"pessoa-rota","name":"Maria Teste","sites":[{
					"siteId":"00000000-0000-0000-0000-000000000001","name":"Loja","slug":"loja","url":null,
					"organizationId":"org-rota","isOrgOwner":false,
					"permissions":["site.view","metrics.view","incidents.view","notifications.receive",
						"incidents.comment","activity.view"]}]}
				""", resposta.body(), true);
		// Sem valor, o campo vai como null em vez de sumir.
		assertThat(resposta.body()).contains("\"url\":null");
	}

	@Test
	void deveDevolverUrlEDonaDaOrganizacao() throws Exception {
		jdbc.sql("""
				insert into member (id, organization_id, user_id, role)
				values ('membro-rota', 'org-rota', 'pessoa-rota', 'owner')
				""").update();
		jdbc.sql("""
				insert into sites (organization_id, name, slug, url)
				values ('org-rota', 'Blog', 'blog', 'https://blog.exemplo.test')
				""").update();

		JSONAssert.assertEquals("""
				{"sites":[{"url":"https://blog.exemplo.test","isOrgOwner":true}]}
				""", chamar(COOKIE).body(), false);
	}

	@Test
	void deveDevolverListaVaziaSemSites() throws Exception {
		var resposta = chamar(COOKIE);

		assertThat(resposta.statusCode()).isEqualTo(200);
		JSONAssert.assertEquals("""
				{"userId":"pessoa-rota","name":"Maria Teste","sites":[]}
				""", resposta.body(), true);
	}

	@Test
	void deveResponder401SemSessao() throws Exception {
		var resposta = chamar(null);

		assertThat(resposta.statusCode()).isEqualTo(401);
		assertThat(resposta.body()).isEqualTo("{\"error\":\"UNAUTHORIZED\"}");
	}

	private HttpResponse<String> chamar(String cookie) throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + "/api/me/access"));
		if (cookie != null) {
			pedido.header("Cookie", cookie);
		}
		try (var cliente = HttpClient.newHttpClient()) {
			return cliente.send(pedido.build(), HttpResponse.BodyHandlers.ofString());
		}
	}

}
