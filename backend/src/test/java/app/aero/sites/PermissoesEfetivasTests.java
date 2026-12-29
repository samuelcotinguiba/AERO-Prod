package app.aero.sites;

import static app.aero.sites.Permissao.APROVAR_ACOES;
import static app.aero.sites.Permissao.COMENTAR_INCIDENTES;
import static app.aero.sites.Permissao.DISPARAR_DEPLOY;
import static app.aero.sites.Permissao.EDITAR_CARTOES;
import static app.aero.sites.Permissao.GERENCIAR_INCIDENTES;
import static app.aero.sites.Permissao.GERENCIAR_QUADRO;
import static app.aero.sites.Permissao.GERENCIAR_SITE;
import static app.aero.sites.Permissao.MOVER_CARTOES;
import static app.aero.sites.Permissao.VER_CODIGO;
import static app.aero.sites.Permissao.VER_CUSTOS;
import static app.aero.sites.Permissao.VER_INCIDENTES;
import static app.aero.sites.Permissao.VER_LOGS;
import static app.aero.sites.Permissao.VER_METRICAS;
import static app.aero.sites.Permissao.VER_QUADRO;
import static app.aero.sites.Permissao.VER_SITE;
import static app.aero.sites.Permissao.VER_VARIAVEIS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;

/** Os sete primeiros vêm do index.test.ts do Node; os demais conferem a ordem e a proteção do papel. */
class PermissoesEfetivasTests {

	@Test
	void deveIncluirObservadorNoOperador() {
		assertThat(calcularSemAjustes(Papel.OPERADOR)).contains(VER_INCIDENTES, GERENCIAR_INCIDENTES)
			.doesNotContain(APROVAR_ACOES);
	}

	@Test
	void deveSomarConcessoesERetirarRevogacoes() {
		assertThat(PermissoesEfetivas.calcular(Papel.OBSERVADOR, List.of(VER_CUSTOS), List.of(COMENTAR_INCIDENTES)))
			.contains(VER_CUSTOS)
			.doesNotContain(COMENTAR_INCIDENTES);
	}

	@Test
	void deveRecusarConcessaoDeGerenciarSite() {
		assertThat(PermissoesEfetivas.calcular(Papel.OBSERVADOR, List.of(GERENCIAR_SITE), List.of()))
			.doesNotContain(GERENCIAR_SITE);
	}

	@Test
	void deveFicarVazioSemVerOSite() {
		assertThat(PermissoesEfetivas.calcular(Papel.DONO, List.of(), List.of(VER_SITE))).isEmpty();
		assertThat(PermissoesEfetivas.calcular(Papel.OBSERVADOR, List.of(VER_CUSTOS), List.of(VER_SITE))).isEmpty();
	}

	@Test
	void deveSomarQuadroCodigoELogsNoDesenvolvedor() {
		assertThat(calcularSemAjustes(Papel.DESENVOLVEDOR)).contains(GERENCIAR_INCIDENTES, EDITAR_CARTOES, MOVER_CARTOES,
				VER_CODIGO, VER_LOGS);
	}

	@Test
	void deveExigirConcessaoParaPermissoesSensiveis() {
		assertThat(calcularSemAjustes(Papel.DESENVOLVEDOR)).doesNotContain(DISPARAR_DEPLOY, VER_VARIAVEIS,
				GERENCIAR_QUADRO, VER_CUSTOS, APROVAR_ACOES);
		assertThat(PermissoesEfetivas.calcular(Papel.DESENVOLVEDOR, List.of(DISPARAR_DEPLOY), List.of()))
			.contains(DISPARAR_DEPLOY);
	}

	@Test
	void deveMostrarQuadroAoOperadorSemEdicao() {
		assertThat(calcularSemAjustes(Papel.OPERADOR)).contains(VER_QUADRO).doesNotContain(EDITAR_CARTOES);
	}

	/** A ordem esperada é a saída do effectivePermissions do Node para os mesmos casos. */
	@Test
	void deveManterAOrdemDoNodeEmCadaPapel() {
		assertThat(listarCodigos(Papel.OBSERVADOR, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view");
		assertThat(listarCodigos(Papel.OPERADOR, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "incidents.manage",
				"claude.ask", "board.view");
		assertThat(listarCodigos(Papel.DESENVOLVEDOR, List.of(), List.of())).containsExactly("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "incidents.manage",
				"claude.ask", "board.view", "board.edit", "board.move", "code.view", "logs.view");
		assertThat(calcularSemAjustes(Papel.DONO)).containsExactly(Permissao.values());
	}

	@Test
	void deveManterAOrdemAoAjustarPermissoes() {
		var concessoes = List.of(DISPARAR_DEPLOY, VER_CUSTOS, VER_SITE, GERENCIAR_SITE);

		assertThat(listarCodigos(Papel.OBSERVADOR, concessoes, List.of(VER_METRICAS))).containsExactly("site.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view", "deploy.trigger",
				"costs.view");
	}

	@Test
	void deveRevogarMesmoOQueFoiConcedido() {
		assertThat(PermissoesEfetivas.calcular(Papel.OPERADOR, List.of(VER_CUSTOS), List.of(VER_CUSTOS)))
			.doesNotContain(VER_CUSTOS)
			.contains(COMENTAR_INCIDENTES);
	}

	@Test
	void deveDevolverListaSomenteLeituraSemAlterarOPapel() {
		Set<Permissao> efetivas = PermissoesEfetivas.calcular(Papel.OBSERVADOR, List.of(VER_CUSTOS), List.of());

		assertThatThrownBy(() -> efetivas.add(GERENCIAR_SITE)).isInstanceOf(UnsupportedOperationException.class);
		assertThat(Papel.OBSERVADOR.obterPermissoes()).doesNotContain(VER_CUSTOS);
	}

	private static Set<Permissao> calcularSemAjustes(Papel papel) {
		return PermissoesEfetivas.calcular(papel, List.of(), List.of());
	}

	private static List<String> listarCodigos(Papel papel, List<Permissao> concessoes, List<Permissao> revogacoes) {
		return PermissoesEfetivas.calcular(papel, concessoes, revogacoes).stream().map(Permissao::obterCodigo).toList();
	}

}
