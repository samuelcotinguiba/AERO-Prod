package app.aero.relatorios.interno;

import static org.assertj.core.api.Assertions.assertThat;

import app.aero.relatorios.interno.TextoDeBusca.CodigoDeCartao;

import org.junit.jupiter.api.Test;

class TextoDeBuscaTests {

	@Test
	void deveLerCodigoDeCartao() {
		assertThat(TextoDeBusca.lerCodigo("TARC-12")).contains(new CodigoDeCartao("TARC", 12));
		assertThat(TextoDeBusca.lerCodigo("loja 3")).contains(new CodigoDeCartao("LOJA", 3));
		assertThat(TextoDeBusca.lerCodigo("loja3")).contains(new CodigoDeCartao("LOJA", 3));
		// Com espaço não quebrável em volta e no meio.
		assertThat(TextoDeBusca.lerCodigo("\u00a0loja\u00a03\u00a0")).contains(new CodigoDeCartao("LOJA", 3));
	}

	@Test
	void deveRecusarOQueNaoECodigo() {
		// Sem número, prefixo curto ou longo demais, começando por número, número longo demais e dois separadores.
		for (var busca : new String[] { "checkout", "", "a-1", "abcdefg-1", "1abc-2", "loja 1234567", "loja - 3" }) {
			assertThat(TextoDeBusca.lerCodigo(busca)).as(busca).isEmpty();
		}
	}

	@Test
	void deveTratarCuringasComoTexto() {
		assertThat(TextoDeBusca.montarPadrao(" 100%_ok ")).isEqualTo("%100\\%\\_ok%");
		assertThat(TextoDeBusca.montarPadrao("C:\\temp")).isEqualTo("%C:\\\\temp%");
	}

}
