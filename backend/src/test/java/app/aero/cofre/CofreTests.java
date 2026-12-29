package app.aero.cofre;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Base64;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** Chaves e segredos fictícios. Os envelopes em constante foram gerados pelo {@code packages/crypto} do Node. */
class CofreTests {

	private static final byte[] CHAVE = "chave-mestra-de-teste-32-bytes!!".getBytes(UTF_8);

	private static final byte[] OUTRA_CHAVE = "outra-chave-de-teste-com-32bytes".getBytes(UTF_8);

	private static final String CONTEXTO = ContextoDoSegredo.gerarDeIntegracao("org-a", "aws");

	private static final Envelope OBJETO_DO_NODE = new Envelope(2,
			"dcID9+0TvgQukP0j.Xf/9d8JS8r1tJtt2fhdTAg==.3K8oAGj0v2+lzpDbadRqoKGAne8zJBsDEC/aAUlihOc=",
			"fq/NCFknej8ZwPvs.b1aiEKM/pR3D7xs6WIpPjQ==.HEPhF2DioRF1VUghwdTS6XUlTkF0L9yb42Dv1SwKsLhX21wzUXVGHUpSOKsQ");

	private static final Envelope TEXTO_DO_NODE = new Envelope(2,
			"P+vUOnxhogbqyzn0.zkyKw31/LDgBYBHpq0UJIw==.HEyJxp86opd1dqbnHEqDqOxWkCdWPmwQCD2JhxVIAbM=",
			"a8MMVwfhp3yT5rP2.pWhuPbmbIoZbFHM8gqGCpQ==.n2ERfv9h0IaDerxRPM1X19kiOQ==");

	private static final Envelope ANTIGO_DO_NODE = new Envelope(1,
			"HDkoSp+Y6gbBs4/g.8S4P9B7NhDx51VzZzFsxDg==.TeHOuggLeLvEyFODa/keKeI8tQ/M2BbYj2kR65Hs9c4=",
			"mPX5SW2Oiz/UsLME.bHIT4YXCOxTeno5VSqlr8g==.QKqqG1jpSV53aQg0PiRY2gvF8rzlCZ1i");

	private final Cofre cofre = new Cofre(List.of(CHAVE));

	@Test
	void deveAbrirEnvelopesDoNode() {
		assertThat(cofre.abrir(OBJETO_DO_NODE, CONTEXTO, Map.class))
			.isEqualTo(Map.of("token", "token-ficticio", "nome", "João ☕"));
		assertThat(cofre.abrir(TEXTO_DO_NODE, ContextoDoSegredo.gerarDeChaveDeIa("pessoa-1"), String.class))
			.isEqualTo("sk-ficticia-ção");
	}

	@Test
	void deveAbrirEnvelopeAntigoSemContexto() {
		assertThat(cofre.abrir(ANTIGO_DO_NODE, CONTEXTO, Map.class)).isEqualTo(Map.of("token", "token-antigo"));
	}

	@Test
	void deveLacrarEAbrir() {
		var segredo = Map.of("token", "segredo-muito-reservado");

		var envelope = cofre.lacrar(segredo, CONTEXTO);

		assertThat(envelope.v()).isEqualTo(2);
		assertThat(cofre.abrir(envelope, CONTEXTO, Map.class)).isEqualTo(segredo);
		assertThat(JsonMapper.builder().build().writeValueAsString(envelope))
			.contains("\"v\":2", "\"wrappedKey\":", "\"data\":")
			.doesNotContain("segredo-muito-reservado",
					Base64.getEncoder().encodeToString("segredo-muito-reservado".getBytes(UTF_8)));
	}

	@Test
	void deveUsarUmaChaveEUmIvNovosACadaVez() {
		var um = cofre.lacrar("x", CONTEXTO);
		var outro = cofre.lacrar("x", CONTEXTO);

		assertThat(um.wrappedKey()).isNotEqualTo(outro.wrappedKey());
		assertThat(um.data()).isNotEqualTo(outro.data());
	}

	@Test
	void deveRecusarOutroContexto() {
		var envelope = cofre.lacrar("x", CONTEXTO);

		for (var contexto : new String[] { ContextoDoSegredo.gerarDeIntegracao("org-b", "aws"),
				ContextoDoSegredo.gerarDeAcao("org-a", "aws"), "" }) {
			assertThatThrownBy(() -> cofre.abrir(envelope, contexto, String.class)).as(contexto)
				.isInstanceOf(IllegalStateException.class);
		}
		assertThatThrownBy(() -> cofre.abrir(envelope, null, String.class)).hasMessageContaining("contexto");
		assertThatThrownBy(() -> cofre.lacrar("x", null)).isInstanceOf(NullPointerException.class);
	}

	@Test
	void deveRecusarRebaixamentoParaEnvelopeAntigo() {
		var envelope = cofre.lacrar("x", CONTEXTO);
		var rebaixado = new Envelope(1, envelope.wrappedKey(), envelope.data());

		assertThatThrownBy(() -> cofre.abrir(rebaixado, CONTEXTO, String.class))
			.isInstanceOf(IllegalStateException.class);
	}

	@Test
	void deveAbrirComAChaveAnteriorERecusarChaveErrada() {
		var antigo = cofre.lacrar("x", CONTEXTO);
		var comTroca = new Cofre(List.of(OUTRA_CHAVE, CHAVE));
		var soANova = new Cofre(List.of(OUTRA_CHAVE));

		assertThat(comTroca.abrir(antigo, CONTEXTO, String.class)).isEqualTo("x");
		// A primeira da lista é a que lacra.
		assertThat(soANova.abrir(comTroca.lacrar("y", CONTEXTO), CONTEXTO, String.class)).isEqualTo("y");
		assertThatThrownBy(() -> soANova.abrir(antigo, CONTEXTO, String.class))
			.isInstanceOf(IllegalStateException.class);
	}

	@Test
	void deveRecusarEnvelopeAlterado() {
		var envelope = cofre.lacrar("x", CONTEXTO);

		for (var parte = 0; parte < 3; parte++) {
			var dados = new Envelope(2, envelope.wrappedKey(), alterar(envelope.data(), parte));
			var chave = new Envelope(2, alterar(envelope.wrappedKey(), parte), envelope.data());
			for (var alterado : List.of(dados, chave)) {
				assertThatThrownBy(() -> cofre.abrir(alterado, CONTEXTO, String.class)).as("parte " + parte)
					.isInstanceOf(IllegalStateException.class);
			}
		}
		for (var lixo : new String[] { "lixo", "a.b.c", "..", "%%.%%.%%" }) {
			var alterado = new Envelope(2, envelope.wrappedKey(), lixo);
			assertThatThrownBy(() -> cofre.abrir(alterado, CONTEXTO, String.class)).as(lixo)
				.isInstanceOf(IllegalStateException.class);
		}
	}

	@Test
	void deveRecusarOQueNaoEEnvelope() {
		for (var invalido : new Envelope[] { null, new Envelope(3, "a.b.c", "a.b.c"), new Envelope(2, null, "a.b.c"),
				new Envelope(2, "a.b.c", null) }) {
			assertThatThrownBy(() -> cofre.abrir(invalido, CONTEXTO, String.class)).as(String.valueOf(invalido))
				.isInstanceOf(IllegalArgumentException.class);
		}
	}

	@Test
	void deveRecusarChaveMestraDeTamanhoErrado() {
		assertThatThrownBy(() -> new Cofre(List.of())).isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new Cofre(List.of(CHAVE, new byte[16])))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	void deveOmitirOSegredoNoErroDeFormato() {
		var envelope = cofre.lacrar("sk-nao-pode-vazar", CONTEXTO);

		assertThatThrownBy(() -> cofre.abrir(envelope, CONTEXTO, Integer.class))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageNotContaining("sk-nao-pode-vazar")
			.hasNoCause();
	}

	private static String alterar(String lacrado, int parte) {
		var partes = lacrado.split("\\.");
		var bytes = Base64.getDecoder().decode(partes[parte]);
		bytes[0] ^= 1;
		partes[parte] = Base64.getEncoder().encodeToString(bytes);
		return String.join(".", partes);
	}

}
