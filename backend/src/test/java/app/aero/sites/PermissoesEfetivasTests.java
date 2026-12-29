package app.aero.sites;

import static app.aero.sites.Permissao.APROVAR_ACOES;
import static app.aero.sites.Permissao.COMENTAR_INCIDENTES;
import static app.aero.sites.Permissao.DISPARAR_DEPLOY;
import static app.aero.sites.Permissao.GERENCIAR_SITE;
import static app.aero.sites.Permissao.VER_CUSTOS;
import static app.aero.sites.Permissao.VER_METRICAS;
import static app.aero.sites.Permissao.VER_SITE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;

/** As ordens esperadas são a saída do effectivePermissions do Node para os mesmos casos. */
class PermissoesEfetivasTests {

	@Test
	void deveManterAOrdemDoNodeEmCadaPapel() {
		assertThat(listarCodigos(Papel.VIEWER, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view");
		assertThat(listarCodigos(Papel.OPERATOR, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "incidents.manage",
				"claude.ask", "board.view");
		assertThat(listarCodigos(Papel.DEVELOPER, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "incidents.manage",
				"claude.ask", "board.view", "board.edit", "board.move", "code.view", "logs.view");
		assertThat(PermissoesEfetivas.calcular(Papel.OWNER, List.of(), List.of()))
			.containsExactly(Permissao.values());
	}

	@Test
	void deveSomarConcessoesNoFimERetirarRevogacoes() {
		var concessoes = List.of(DISPARAR_DEPLOY, VER_CUSTOS, VER_SITE, GERENCIAR_SITE);

		assertThat(listarCodigos(Papel.VIEWER, concessoes, List.of(VER_METRICAS))).containsExactly("site.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "deploy.trigger",
				"costs.view");
	}

	@Test
	void deveRecusarConcessaoDeGerenciarOSite() {
		assertThat(PermissoesEfetivas.calcular(Papel.VIEWER, List.of(GERENCIAR_SITE), List.of()))
			.doesNotContain(GERENCIAR_SITE);
	}

	@Test
	void deveRevogarMesmoOQueFoiConcedido() {
		assertThat(PermissoesEfetivas.calcular(Papel.OPERATOR, List.of(VER_CUSTOS), List.of(VER_CUSTOS)))
			.doesNotContain(VER_CUSTOS, APROVAR_ACOES)
			.contains(COMENTAR_INCIDENTES);
	}

	@Test
	void deveFicarVazioSemVerOSite() {
		assertThat(PermissoesEfetivas.calcular(Papel.OWNER, List.of(), List.of(VER_SITE))).isEmpty();
		assertThat(PermissoesEfetivas.calcular(Papel.VIEWER, List.of(VER_CUSTOS), List.of(VER_SITE))).isEmpty();
	}

	@Test
	void deveDevolverListaSomenteLeituraSemAlterarOPapel() {
		Set<Permissao> efetivas = PermissoesEfetivas.calcular(Papel.VIEWER, List.of(VER_CUSTOS), List.of());

		assertThatThrownBy(() -> efetivas.add(GERENCIAR_SITE)).isInstanceOf(UnsupportedOperationException.class);
		assertThat(Papel.VIEWER.obterPermissoes()).doesNotContain(VER_CUSTOS);
	}

	private static List<String> listarCodigos(Papel papel, List<Permissao> concessoes, List<Permissao> revogacoes) {
		return PermissoesEfetivas.calcular(papel, concessoes, revogacoes).stream().map(Permissao::obterCodigo).toList();
	}

}
