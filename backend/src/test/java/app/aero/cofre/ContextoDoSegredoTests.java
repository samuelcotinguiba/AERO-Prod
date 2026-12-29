package app.aero.cofre;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ContextoDoSegredoTests {

	/** Os textos esperados são a saída do secretContext do Node. */
	@Test
	void deveGerarOsMesmosTextosDoNode() {
		assertThat(ContextoDoSegredo.gerarDeIntegracao("org-a", "aws")).isEqualTo("integration:org-a:aws");
		assertThat(ContextoDoSegredo.gerarDeAcao("org-a", "render")).isEqualTo("integration-action:org-a:render");
		assertThat(ContextoDoSegredo.gerarDeCabecalhosDoUptime("org-a")).isEqualTo("uptime-headers:org-a");
		assertThat(ContextoDoSegredo.gerarDeChaveDeIa("pessoa-1")).isEqualTo("ai-key:pessoa-1");
		assertThat(ContextoDoSegredo.gerarDeAgenda("pessoa-1")).isEqualTo("calendar:pessoa-1");
	}

}
