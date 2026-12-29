package app.aero.sites;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.json.JsonMapper;

class PapelTests {

	@Test
	void deveDarAoObservadorSoOAcompanhamento() {
		assertThat(listarCodigos(Papel.OBSERVADOR)).containsExactlyInAnyOrder("site.view", "metrics.view",
				"incidents.view", "notifications.receive", "incidents.comment", "activity.view");
	}

	@Test
	void deveSomarAsPermissoesDoOperador() {
		assertThat(Papel.OPERADOR.obterPermissoes()).containsAll(Papel.OBSERVADOR.obterPermissoes())
			.hasSize(9)
			.contains(Permissao.GERENCIAR_INCIDENTES, Permissao.PERGUNTAR_AO_CLAUDE, Permissao.VER_QUADRO);
	}

	@Test
	void deveSomarAsPermissoesDoDesenvolvedor() {
		assertThat(Papel.DESENVOLVEDOR.obterPermissoes()).containsAll(Papel.OPERADOR.obterPermissoes())
			.hasSize(13)
			.contains(Permissao.EDITAR_CARTOES, Permissao.MOVER_CARTOES, Permissao.VER_CODIGO, Permissao.VER_LOGS)
			.doesNotContain(Permissao.DISPARAR_DEPLOY, Permissao.VER_VARIAVEIS, Permissao.VER_CUSTOS);
	}

	@Test
	void deveDarTudoAoDono() {
		assertThat(Papel.DONO.obterPermissoes()).containsExactly(Permissao.values());
	}

	@Test
	void deveRecusarAlteracaoDasPermissoes() {
		assertThatThrownBy(() -> Papel.OBSERVADOR.obterPermissoes().add(Permissao.GERENCIAR_SITE))
			.isInstanceOf(UnsupportedOperationException.class);
	}

	@Test
	void deveUsarOCodigoNoJson() {
		JsonMapper json = JsonMapper.builder().build();

		assertThat(json.writeValueAsString(Papel.values())).isEqualTo("[\"viewer\",\"operator\",\"developer\",\"owner\"]");
	}

	private static String[] listarCodigos(Papel papel) {
		return papel.obterPermissoes().stream().map(Permissao::obterCodigo).toArray(String[]::new);
	}

}
