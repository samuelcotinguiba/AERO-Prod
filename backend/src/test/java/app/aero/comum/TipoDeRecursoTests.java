package app.aero.comum;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class TipoDeRecursoTests {

	@Test
	void deveNomearTipoConhecido() {
		assertThat(TipoDeRecurso.nomear("ec2.instance")).isEqualTo("EC2");
		assertThat(TipoDeRecurso.nomear("http.endpoint")).isEqualTo("endereço HTTP");
		assertThat(TipoDeRecurso.nomear("atlas.cluster")).isEqualTo("cluster");
	}

	@Test
	void deveManterTipoDesconhecido() {
		// Maiúsculas também fazem um tipo ser outro.
		for (var tipo : new String[] { "gcp.instance", "EC2.instance", "" }) {
			assertThat(TipoDeRecurso.nomear(tipo)).isEqualTo(tipo);
		}
	}

}
