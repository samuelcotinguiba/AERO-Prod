package app.aero.sites;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.exc.InvalidFormatException;
import tools.jackson.databind.json.JsonMapper;

class PermissaoTests {

	private final JsonMapper json = JsonMapper.builder().build();

	@Test
	void deveTerOsCodigosNaOrdemDoNode() {
		assertThat(Arrays.stream(Permissao.values()).map(Permissao::obterCodigo)).containsExactly("site.view",
				"metrics.view", "incidents.view", "notifications.receive", "incidents.comment", "incidents.manage",
				"claude.ask", "claude.approve", "costs.view", "board.view", "board.edit", "board.move",
				"board.manage", "code.view", "deploy.trigger", "logs.view", "env.view", "activity.view",
				"integrations.manage", "members.invite", "site.manage");
	}

	@Test
	void deveUsarOCodigoNoJson() {
		assertThat(json.writeValueAsString(Permissao.VER_SITE)).isEqualTo("\"site.view\"");
		assertThat(json.readValue("\"site.view\"", Permissao.class)).isEqualTo(Permissao.VER_SITE);
	}

	@Test
	void deveRecusarNomeDaConstanteNoJson() {
		assertThatThrownBy(() -> json.readValue("\"VER_SITE\"", Permissao.class))
			.isInstanceOf(InvalidFormatException.class);
	}

}
