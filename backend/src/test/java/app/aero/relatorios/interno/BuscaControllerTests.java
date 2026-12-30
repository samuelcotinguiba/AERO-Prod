package app.aero.relatorios.interno;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;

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

import tools.jackson.databind.json.JsonMapper;

/** A pessoa é convidada como operadora no site "Loja"; o site "Alheio" ela não vê. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class BuscaControllerTests {

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String COOKIE =
			"better-auth.session_token=tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	private static final String LOJA = "00000000-0000-0000-0000-00000000000a";

	private static final String ALHEIO = "00000000-0000-0000-0000-00000000000b";

	@LocalServerPort
	int porta;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	JsonMapper json;

	private int posicao;

	@BeforeEach
	void criarDados() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-busca', 'Maria Teste', 'busca@exemplo.test', true)
				""").update();
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-busca', 'tokenDeTeste003', 'pessoa-busca', now() + interval '1 hour')
				""").update();
		jdbc.sql("insert into organization (id, name, slug) values ('org-busca', 'Org', 'org-busca')").update();
		criarSite(LOJA, "Loja", "LOJA");
		criarSite(ALHEIO, "Alheio pedido", "ALH");
		jdbc.sql("insert into site_members (site_id, user_id, role) values (:site::uuid, 'pessoa-busca', 'operator')")
				.param("site", LOJA)
				.update();
	}

	@AfterEach
	void apagar() {
		// Os cartões saem antes: a chave para a coluna não apaga em cascata.
		jdbc.sql("delete from cards where board_id in (select id from boards where site_id in (:a::uuid, :b::uuid))")
				.param("a", LOJA)
				.param("b", ALHEIO)
				.update();
		jdbc.sql("delete from organization where id = 'org-busca'").update();
		jdbc.sql("delete from \"user\" where id = 'pessoa-busca'").update();
	}

	@Test
	void deveResponderVazioComBuscaForaDoTamanho() throws Exception {
		criarCartao(LOJA, 1, "a".repeat(90), "1 hour", false);

		for (var consulta : List.of("", "?q=", "?q=a", "?q=%20%20a%20%20", "?q=" + "a".repeat(81),
				"?q=aa&q=aa", "?outro=aa")) {
			var resposta = chamar(consulta, COOKIE);

			assertThat(resposta.statusCode()).as(consulta).isEqualTo(200);
			assertThat(resposta.body()).as(consulta).isEqualTo("{\"results\":[]}");
		}
		// Os espaços das pontas não contam: com 80 caracteres e mais dois espaços, ainda busca.
		assertThat(listarTitulos("  " + "a".repeat(80) + "  ")).hasSize(1);
	}

	@Test
	void deveMontarCadaTipoComoONodeENaOrdem() throws Exception {
		var cartao = criarCartao(LOJA, 7, "Pedido atrasado", "1 hour", false);
		var incidente = criarIncidente(LOJA, "abcd1234-0000-0000-0000-000000000000", "Pedido sem resposta", "open",
				"1 day");
		var recurso = criarRecurso(LOJA, "api de pedido", "http.endpoint");
		jdbc.sql("update sites set name = 'Pedidos' where id = :site::uuid").param("site", LOJA).update();

		JSONAssert.assertEquals("""
				{"results":[
					{"type":"card","title":"Pedido atrasado","subtitle":"Pedidos · LOJA-7",
						"href":"/quadro?site=%1$s&cartao=%2$s"},
					{"type":"incident","title":"Pedido sem resposta","subtitle":"Pedidos · INC-ABCD · aberto",
						"href":"/incidentes/%3$s"},
					{"type":"resource","title":"api de pedido","subtitle":"endereço HTTP","href":"/recursos/%4$s"},
					{"type":"site","title":"Pedidos","subtitle":"site","href":"/?site=%1$s"}]}
				""".formatted(LOJA, cartao, incidente, recurso), chamar("?q=PEDIDO", COOKIE).body(), true);
	}

	@Test
	void deveTrazerPrimeiroOCartaoDoCodigoDigitado() throws Exception {
		criarCartao(LOJA, 3, "Cache do catálogo", "3 days", false);
		criarCartao(LOJA, 8, "Revisar loja 3", "1 hour", false);
		criarCartao(ALHEIO, 3, "De outro site", "1 hour", false);

		assertThat(listarTitulos("loja-3")).containsExactly("Cache do catálogo");
		assertThat(listarTitulos("loja 3")).containsExactly("Cache do catálogo", "Revisar loja 3");
	}

	@Test
	void deveAcharCartaoPeloPrefixoAntigo() throws Exception {
		criarCartao(LOJA, 3, "Cache do catálogo", "1 hour", false);
		jdbc.sql("update boards set prefix = 'NOVA', prefix_history = '[\"LOJA\"]' where site_id = :site::uuid")
				.param("site", LOJA)
				.update();

		assertThat(listarTitulos("loja3")).containsExactly("Cache do catálogo");
		assertThat(listarTitulos("nova3")).containsExactly("Cache do catálogo");
		assertThat(listarTitulos("velha3")).isEmpty();
	}

	@Test
	void deveDeixarDeForaCartaoArquivadoELimitarASeis() throws Exception {
		criarCartao(LOJA, 1, "Tarefa arquivada", "1 minute", true);
		for (int i = 2; i <= 8; i++) {
			criarCartao(LOJA, i, "Tarefa " + i, i + " hours", false);
		}

		assertThat(listarTitulos("tarefa"))
				.containsExactly("Tarefa 2", "Tarefa 3", "Tarefa 4", "Tarefa 5", "Tarefa 6", "Tarefa 7");
	}

	@Test
	void deveListarCincoIncidentesDosUltimos90Dias() throws Exception {
		criarIncidente(LOJA, "10000000-0000-0000-0000-000000000000", "Queda antiga", "resolved", "91 days");
		for (int i = 1; i <= 6; i++) {
			var situacao = i == 1 ? "acknowledged" : "resolved";
			criarIncidente(LOJA, "2000000" + i + "-0000-0000-0000-000000000000", "Queda " + i, situacao, i + " days");
		}
		criarIncidente(ALHEIO, "30000000-0000-0000-0000-000000000000", "Queda alheia", "open", "1 hour");

		var corpo = chamar("?q=queda", COOKIE).body();

		assertThat(listarTitulos("queda")).containsExactly("Queda 1", "Queda 2", "Queda 3", "Queda 4", "Queda 5");
		assertThat(corpo).contains("Loja · INC-2000 · visto", "Loja · INC-2000 · resolvido");
	}

	@Test
	void deveEsconderCartoesSemBoardView() throws Exception {
		criarUmDeCada(LOJA, "50000000-0000-0000-0000-000000000000");
		revogar("board.view");

		assertThat(listarTitulos("alerta")).containsExactly("Alerta de queda", "alerta.exemplo.test");
	}

	@Test
	void deveEsconderIncidentesSemIncidentsView() throws Exception {
		criarUmDeCada(LOJA, "50000000-0000-0000-0000-000000000000");
		revogar("incidents.view");

		assertThat(listarTitulos("alerta")).containsExactly("Alerta no quadro", "alerta.exemplo.test");
	}

	@Test
	void deveIgnorarTudoDeUmSiteQueAPessoaNaoVe() throws Exception {
		criarUmDeCada(ALHEIO, "60000000-0000-0000-0000-000000000000");
		jdbc.sql("update sites set name = 'Alerta alheio' where id = :site::uuid").param("site", ALHEIO).update();

		// Nem pelo texto, nem pelo código do cartão.
		assertThat(listarTitulos("alerta")).isEmpty();
		assertThat(listarTitulos("ALH-1")).isEmpty();
	}

	@Test
	void deveLimitarRecursosESitesSemRepetir() throws Exception {
		for (int i = 1; i <= 6; i++) {
			var id = "00000000-0000-0000-0000-00000000010" + i;
			criarSite(id, "Filial " + i, "F" + i);
			jdbc.sql("insert into site_members (site_id, user_id, role) values (:site::uuid, 'pessoa-busca', 'viewer')")
					.param("site", id)
					.update();
		}
		for (int i = 1; i <= 6; i++) {
			var recurso = criarRecurso(LOJA, "servidor filial " + i, "ec2.instance");
			jdbc.sql("insert into site_resources (site_id, resource_id) values (:site::uuid, :recurso::uuid)")
					.param("site", "00000000-0000-0000-0000-000000000101")
					.param("recurso", recurso)
					.update();
		}

		var titulos = listarTitulos("filial");

		assertThat(titulos.subList(0, 5)).doesNotHaveDuplicates().allMatch(t -> t.startsWith("servidor"));
		assertThat(titulos.subList(5, titulos.size())).containsExactly("Filial 1", "Filial 2", "Filial 3", "Filial 4");
	}

	@Test
	void deveTratarCuringasComoTexto() throws Exception {
		criarCartao(LOJA, 1, "Meta 100% batida", "1 hour", false);
		criarCartao(LOJA, 2, "Meta 1000 pedidos", "2 hours", false);
		criarCartao(LOJA, 3, "Ajustar a_b", "3 hours", false);
		criarCartao(LOJA, 4, "Ajustar axb", "4 hours", false);

		assertThat(listarTitulos("100%")).containsExactly("Meta 100% batida");
		assertThat(listarTitulos("a_b")).containsExactly("Ajustar a_b");
	}

	@Test
	void deveResponder401SemSessao() throws Exception {
		assertThat(chamar("?q=loja", null).statusCode()).isEqualTo(401);
	}

	/** Um cartão, um incidente e um recurso, todos achados por "alerta". */
	private void criarUmDeCada(String site, String incidente) {
		criarCartao(site, 1, "Alerta no quadro", "1 hour", false);
		criarIncidente(site, incidente, "Alerta de queda", "open", "1 hour");
		criarRecurso(site, "alerta.exemplo.test", "gcp.instance");
	}

	private void revogar(String permissao) {
		jdbc.sql("update site_members set revokes = jsonb_build_array(:permissao::text) where user_id = 'pessoa-busca'")
				.param("permissao", permissao)
				.update();
	}

	private void criarSite(String id, String nome, String prefixo) {
		jdbc.sql("insert into sites (id, organization_id, name, slug) values (:id::uuid, 'org-busca', :nome, :id)")
				.param("id", id)
				.param("nome", nome)
				.update();
		jdbc.sql("""
				with quadro as (insert into boards (site_id, prefix) values (:id::uuid, :prefixo) returning id)
				insert into board_columns (board_id, name, kind, position) select id, 'A fazer', 'todo', 1 from quadro
				""")
				.param("id", id)
				.param("prefixo", prefixo)
				.update();
	}

	/** {@code atualizado} é há quanto tempo, como "3 days". */
	private String criarCartao(String site, int numero, String titulo, String atualizado, boolean arquivado) {
		return jdbc.sql("""
				insert into cards (board_id, column_id, number, title, position, updated_at, archived_at)
				select b.id, c.id, :numero, :titulo, :posicao, now() - :atualizado::interval,
					case when :arquivado then now() end
				from boards b
				join board_columns c on c.board_id = b.id
				where b.site_id = :site::uuid
				returning id::text
				""")
				.param("numero", numero)
				.param("titulo", titulo)
				.param("posicao", ++posicao)
				.param("atualizado", atualizado)
				.param("arquivado", arquivado)
				.param("site", site)
				.query(String.class)
				.single();
	}

	private String criarIncidente(String site, String id, String titulo, String situacao, String aberto) {
		jdbc.sql("""
				insert into incidents (id, organization_id, site_id, fingerprint, title, severity, status, opened_at)
				values (:id::uuid, 'org-busca', :site::uuid, :id, :titulo, 'warning', :situacao::incident_status,
					now() - :aberto::interval)
				""")
				.param("id", id)
				.param("site", site)
				.param("titulo", titulo)
				.param("situacao", situacao)
				.param("aberto", aberto)
				.update();
		return id;
	}

	private String criarRecurso(String site, String nome, String tipo) {
		var recurso = jdbc.sql("""
				with integracao as (
					insert into integrations (organization_id, provider, name, credentials)
					values ('org-busca', 'aws', 'Teste', '{}')
					returning id
				)
				insert into resources (organization_id, integration_id, external_id, kind, name)
				select 'org-busca', id, :nome, :tipo, :nome from integracao
				returning id::text
				""")
				.param("nome", nome)
				.param("tipo", tipo)
				.query(String.class)
				.single();
		jdbc.sql("insert into site_resources (site_id, resource_id) values (:site::uuid, :recurso::uuid)")
				.param("site", site)
				.param("recurso", recurso)
				.update();
		return recurso;
	}

	private List<String> listarTitulos(String busca) throws IOException, InterruptedException {
		var consulta = "?q=" + URLEncoder.encode(busca, StandardCharsets.UTF_8);
		return json.readTree(chamar(consulta, COOKIE).body()).get("results").valueStream()
				.map(resultado -> resultado.get("title").asString())
				.toList();
	}

	private HttpResponse<String> chamar(String consulta, String cookie) throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + "/api/me/search" + consulta));
		if (cookie != null) {
			pedido.header("Cookie", cookie);
		}
		try (var cliente = HttpClient.newHttpClient()) {
			return cliente.send(pedido.build(), HttpResponse.BodyHandlers.ofString());
		}
	}

}
