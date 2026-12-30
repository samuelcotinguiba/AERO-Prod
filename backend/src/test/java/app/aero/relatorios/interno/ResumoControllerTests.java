package app.aero.relatorios.interno;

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
class ResumoControllerTests {

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String COOKIE =
			"better-auth.session_token=tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	@LocalServerPort
	int porta;

	@Autowired
	JdbcClient jdbc;

	@BeforeEach
	void criarDados() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-resumo', 'Maria Teste', 'resumo@exemplo.test', true)
				""").update();
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-resumo', 'tokenDeTeste003', 'pessoa-resumo', now() + interval '1 hour')
				""").update();
		jdbc.sql("""
				insert into organization (id, name, slug)
				values ('org-resumo', 'Org da Maria', 'org-resumo'), ('org-alheia', 'Org Alheia', 'org-alheia')
				""").update();
		// A organização alheia tem a coleta mais recente: não pode aparecer para quem não vê site dela.
		criarColeta("org-alheia", "2026-12-31T00:00:00Z", "2026-12-31T00:00:00Z");
	}

	@AfterEach
	void apagar() {
		// Membros, sites, integrações e recursos saem junto, pelas chaves estrangeiras.
		jdbc.sql("delete from organization where id in ('org-resumo', 'org-alheia')").update();
		jdbc.sql("delete from \"user\" where id = 'pessoa-resumo'").update();
	}

	@Test
	void deveResumirAContaDeQuemEDona() throws Exception {
		tornarDona();
		criarSite("org-resumo", "loja");
		criarSite("org-resumo", "blog");
		criarColeta("org-resumo", "2026-12-30T10:00:00.120999Z", "2026-12-30T09:00:00Z");
		criarColeta("org-resumo", null, null);

		var resposta = chamar(COOKIE);

		assertThat(resposta.statusCode()).isEqualTo(200);
		JSONAssert.assertEquals("""
				{"account":"Org da Maria","sites":2,"integrations":2,
					"collector":{"lastRunAt":"2026-12-30T10:00:00.120Z"}}
				""", resposta.body(), true);
	}

	@Test
	void deveEsconderAsIntegracoesDeQuemEConvidada() throws Exception {
		var site = criarSite("org-resumo", "loja");
		convidar(site);
		// Desta vez a data mais recente é a do recurso.
		criarColeta("org-resumo", "2026-12-30T08:00:00Z", "2026-12-30T11:00:00Z");

		JSONAssert.assertEquals("""
				{"account":"Convidado","sites":1,"integrations":null,
					"collector":{"lastRunAt":"2026-12-30T11:00:00.000Z"}}
				""", chamar(COOKIE).body(), true);
	}

	@Test
	void deveContarSoAsIntegracoesDeOndeEDona() throws Exception {
		tornarDona();
		criarSite("org-resumo", "loja");
		convidar(criarSite("org-alheia", "blog"));
		criarColeta("org-resumo", "2026-12-30T10:00:00Z", null);

		// A organização alheia entra na última coleta, porque a pessoa vê um site dela, mas não na contagem.
		JSONAssert.assertEquals("""
				{"account":"Org da Maria","sites":2,"integrations":1,
					"collector":{"lastRunAt":"2026-12-31T00:00:00.000Z"}}
				""", chamar(COOKIE).body(), true);
	}

	@Test
	void deveEnviarOsCamposNulosSemNenhumSite() throws Exception {
		var resposta = chamar(COOKIE);

		assertThat(resposta.statusCode()).isEqualTo(200);
		JSONAssert.assertEquals("""
				{"account":"Sem conta","sites":0,"integrations":null,"collector":{"lastRunAt":null}}
				""", resposta.body(), true);
	}

	@Test
	void deveMostrarAOrganizacaoMesmoSemSites() throws Exception {
		tornarDona();
		criarColeta("org-resumo", "2026-12-30T10:00:00Z", null);

		JSONAssert.assertEquals("""
				{"account":"Org da Maria","sites":0,"integrations":null,"collector":{"lastRunAt":null}}
				""", chamar(COOKIE).body(), true);
	}

	@Test
	void deveResponder401SemSessao() throws Exception {
		assertThat(chamar(null).statusCode()).isEqualTo(401);
	}

	private void tornarDona() {
		jdbc.sql("""
				insert into member (id, organization_id, user_id, role)
				values ('membro-resumo', 'org-resumo', 'pessoa-resumo', 'owner')
				""").update();
	}

	private String criarSite(String organizacao, String slug) {
		return jdbc.sql("insert into sites (organization_id, name, slug) values (:org, :slug, :slug) returning id::text")
				.param("org", organizacao)
				.param("slug", slug)
				.query(String.class)
				.single();
	}

	private void convidar(String site) {
		jdbc.sql("insert into site_members (site_id, user_id, role) values (:site::uuid, 'pessoa-resumo', 'viewer')")
				.param("site", site)
				.update();
	}

	/** Uma integração com um recurso, cada um com a sua última coleta. */
	private void criarColeta(String organizacao, String sincronizacao, String verificacao) {
		var integracao = jdbc.sql("""
				insert into integrations (organization_id, provider, name, credentials, last_sync_at)
				values (:org, 'aws', 'Teste', '{}', :data::timestamptz)
				returning id::text
				""")
				.param("org", organizacao)
				.param("data", sincronizacao)
				.query(String.class)
				.single();
		jdbc.sql("""
				insert into resources (organization_id, integration_id, external_id, kind, name, last_check_at)
				values (:org, :integracao::uuid, 'r-1', 'vm', 'Servidor', :data::timestamptz)
				""")
				.param("org", organizacao)
				.param("integracao", integracao)
				.param("data", verificacao)
				.update();
	}

	private HttpResponse<String> chamar(String cookie) throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + "/api/me/summary"));
		if (cookie != null) {
			pedido.header("Cookie", cookie);
		}
		try (var cliente = HttpClient.newHttpClient()) {
			return cliente.send(pedido.build(), HttpResponse.BodyHandlers.ofString());
		}
	}

}
