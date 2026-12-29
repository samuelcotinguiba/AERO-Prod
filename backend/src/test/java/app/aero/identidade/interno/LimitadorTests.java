package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class LimitadorTests {

	@Test
	void deveBarrarAcimaDoLimiteEDizerQuandoTentarDeNovo() {
		var limitador = new Limitador(3, 10);

		for (int i = 0; i < 3; i++) {
			assertThat(limitador.contarPedido("ana", 1_000_000)).isEmpty();
		}

		assertThat(limitador.contarPedido("ana", 1_020_000)).hasValue(40);
		assertThat(limitador.contarPedido("bia", 1_020_000)).isEmpty();
	}

	@Test
	void deveZerarAContagemAposUmMinuto() {
		var limitador = new Limitador(1, 10);

		assertThat(limitador.contarPedido("ana", 0)).isEmpty();
		assertThat(limitador.contarPedido("ana", 59_999)).hasValue(1);
		assertThat(limitador.contarPedido("ana", 60_000)).isEmpty();
	}

	@Test
	void deveEsquecerAChaveMaisAntigaAcimaDoMaximo() {
		var limitador = new Limitador(1, 2);
		limitador.contarPedido("primeira", 0);
		limitador.contarPedido("segunda", 0);
		limitador.contarPedido("terceira", 0);

		assertThat(limitador.contarPedido("terceira", 0)).isPresent();
		assertThat(limitador.contarPedido("primeira", 0)).isEmpty();
	}

}
