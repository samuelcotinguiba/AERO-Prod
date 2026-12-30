package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class SegurancaConfigTests {

	@Test
	void deveUsar300ComLimiteVazioOuZero() {
		for (var valor : new String[] { "", "   ", "0" }) {
			assertThat(SegurancaConfig.lerLimite(valor)).as("'" + valor + "'").isEqualTo(300);
		}
	}

	@Test
	void deveLerLimiteInformado() {
		assertThat(SegurancaConfig.lerLimite(" 120 ")).isEqualTo(120);
	}

	@Test
	void deveRecusarLimiteInvalido() {
		assertThatThrownBy(() -> SegurancaConfig.lerLimite("muitas")).isInstanceOf(NumberFormatException.class);
	}

}
