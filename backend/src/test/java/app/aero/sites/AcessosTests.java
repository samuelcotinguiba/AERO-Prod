package app.aero.sites;

import static app.aero.sites.Permissao.RECEBER_AVISOS;
import static app.aero.sites.Permissao.VER_ATIVIDADE;
import static app.aero.sites.Permissao.VER_CUSTOS;
import static app.aero.sites.Permissao.VER_INCIDENTES;
import static app.aero.sites.Permissao.VER_METRICAS;
import static app.aero.sites.Permissao.VER_SITE;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;

import app.aero.TestcontainersConfiguration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
@Transactional
class AcessosTests {

	@Autowired
	Acessos acessos;

	@Autowired
	JdbcClient jdbc;

	@BeforeEach
	void criarDados() {
		criarPessoa("maria");
		criarPessoa("joao");
		criarOrganizacao("org-maria");
		criarOrganizacao("org-joao");
		criarMembro("org-maria", "maria", "owner");
		criarMembro("org-joao", "joao", "owner");
	}

	@Test
	void deveListarTodosOsSitesDaDona() {
		var loja = criarSite("org-maria", "Loja");
		var blog = criarSite("org-maria", "Blog");
		criarSite("org-joao", "De outra pessoa");

		var lista = acessos.listarPorPessoa("maria");

		assertThat(lista).containsExactly(
				new Acesso(blog, "Blog", "blog", "https://blog.exemplo.test", "org-maria", true,
						Papel.OWNER.obterPermissoes()),
				new Acesso(loja, "Loja", "loja", "https://loja.exemplo.test", "org-maria", true,
						Papel.OWNER.obterPermissoes()));
		assertThat(lista).allSatisfy(acesso -> assertThat(acesso.permissoes()).hasSize(21));
	}

	@Test
	void deveListarSoOSiteDoMembro() {
		var blog = criarSite("org-joao", "Blog");
		criarSite("org-joao", "Sem convite");
		criarAcesso(blog, "maria", "operator", "[]", "[]");

		assertThat(acessos.listarPorPessoa("maria")).containsExactly(new Acesso(blog, "Blog", "blog",
				"https://blog.exemplo.test", "org-joao", false, Papel.OPERATOR.obterPermissoes()));
	}

	@Test
	void deveDarTudoAoDonoDaOrganizacaoMesmoComRevogacao() {
		var site = criarSite("org-maria", "Loja");
		criarAcesso(site, "maria", "viewer", "[]", "[\"site.view\"]");

		assertThat(acessos.listarPorPessoa("maria")).singleElement()
			.satisfies(acesso -> assertThat(acesso.permissoes()).containsExactly(Permissao.values()));
	}

	@Test
	void deveAplicarConcessoesERevogacoesDoMembro() {
		var site = criarSite("org-joao", "Blog");
		criarAcesso(site, "maria", "viewer", "[\"costs.view\"]", "[\"incidents.comment\"]");

		assertThat(acessos.listarPorPessoa("maria")).singleElement().satisfies(acesso -> {
			assertThat(acesso.donoDaOrganizacao()).isFalse();
			assertThat(acesso.permissoes()).containsExactly(VER_SITE, VER_METRICAS, VER_INCIDENTES, RECEBER_AVISOS,
					VER_ATIVIDADE, VER_CUSTOS);
		});
	}

	@Test
	void deveReconhecerCadaPapelDoBanco() {
		for (var papel : Papel.values()) {
			var site = criarSite("org-joao", papel.obterCodigo());
			criarAcesso(site, "maria", papel.obterCodigo(), "[]", "[]");
		}

		assertThat(acessos.listarPorPessoa("maria")).hasSize(Papel.values().length)
			.allSatisfy(acesso -> assertThat(acesso.permissoes())
				.isEqualTo(Papel.buscarPorCodigo(acesso.nome()).obterPermissoes()));
	}

	@Test
	void deveIgnorarPermissaoDesconhecida() {
		var site = criarSite("org-joao", "Blog");
		criarAcesso(site, "maria", "viewer", "[\"nao.existe\", \"costs.view\", null]", "[\"outra.coisa\"]");

		assertThat(acessos.listarPorPessoa("maria")).singleElement()
			.satisfies(acesso -> assertThat(acesso.permissoes()).contains(VER_CUSTOS).hasSize(7));
	}

	@Test
	void deveEsconderSiteComVerSiteRevogado() {
		var site = criarSite("org-joao", "Blog");
		criarAcesso(site, "maria", "operator", "[]", "[\"site.view\"]");

		assertThat(acessos.listarPorPessoa("maria")).isEmpty();
	}

	@Test
	void deveIgnorarMembroDaOrganizacaoSemAcessoAoSite() {
		criarSite("org-joao", "Blog");
		criarMembro("org-joao", "maria", "member");

		assertThat(acessos.listarPorPessoa("maria")).isEmpty();
	}

	@Test
	void deveDeixarDeListarAssimQueOAcessoERemovido() {
		var site = criarSite("org-joao", "Blog");
		criarAcesso(site, "maria", "viewer", "[]", "[]");
		assertThat(acessos.listarPorPessoa("maria")).hasSize(1);

		jdbc.sql("delete from site_members where site_id = :site").param("site", site).update();

		assertThat(acessos.listarPorPessoa("maria")).isEmpty();
	}

	/** A ordem esperada é a do sort com localeCompare("pt-BR") no Node para os mesmos nomes. */
	@Test
	void deveOrdenarPorNomeComoONode() {
		for (var nome : new String[] { "Zebra", "água", "Agenda", "Loja Z", "Lojaa", "blog", "Blog", "Ábaco", "loja-2",
				"Loja 10", "_teste", "Ça va", "cz", "Órbita", "ovo" }) {
			criarSite("org-maria", nome, UUID.randomUUID().toString());
		}

		assertThat(acessos.listarPorPessoa("maria")).extracting(Acesso::nome).containsExactly("_teste", "Ábaco",
				"Agenda", "água", "blog", "Blog", "Ça va", "cz", "Loja 10", "Loja Z", "loja-2", "Lojaa", "Órbita",
				"ovo", "Zebra");
	}

	private void criarPessoa(String id) {
		jdbc.sql("insert into \"user\" (id, name, email) values (:id, :id, :email)")
				.param("id", id)
				.param("email", id + "@exemplo.test")
				.update();
	}

	private void criarOrganizacao(String id) {
		jdbc.sql("insert into organization (id, name, slug) values (:id, :id, :id)").param("id", id).update();
	}

	private void criarMembro(String organizacaoId, String pessoaId, String papel) {
		jdbc.sql("""
				insert into member (id, organization_id, user_id, role)
				values (:id, :organizacao, :pessoa, :papel)
				""")
				.param("id", organizacaoId + "-" + pessoaId)
				.param("organizacao", organizacaoId)
				.param("pessoa", pessoaId)
				.param("papel", papel)
				.update();
	}

	private UUID criarSite(String organizacaoId, String nome) {
		return criarSite(organizacaoId, nome, nome.toLowerCase());
	}

	private UUID criarSite(String organizacaoId, String nome, String slug) {
		return jdbc.sql("""
				insert into sites (organization_id, name, slug, url)
				values (:organizacao, :nome, :slug, :url)
				returning id
				""")
				.param("organizacao", organizacaoId)
				.param("nome", nome)
				.param("slug", slug)
				.param("url", "https://" + slug + ".exemplo.test")
				.query(UUID.class)
				.single();
	}

	private void criarAcesso(UUID siteId, String pessoaId, String papel, String concessoes, String revogacoes) {
		jdbc.sql("""
				insert into site_members (site_id, user_id, role, grants, revokes)
				values (:site, :pessoa, cast(:papel as site_role), cast(:concessoes as jsonb), cast(:revogacoes as jsonb))
				""")
				.param("site", siteId)
				.param("pessoa", pessoaId)
				.param("papel", papel)
				.param("concessoes", concessoes)
				.param("revogacoes", revogacoes)
				.update();
	}

}
