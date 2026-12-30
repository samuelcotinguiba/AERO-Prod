package app.aero.cofre;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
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

	/** Abre com o {@code decryptSecret} de verdade os envelopes que chegam pela entrada padrão. */
	private static final String ABRIR_NO_NODE = """
			import { readFileSync } from "node:fs";
			const { decryptSecret } = await import(process.argv[1]);
			const { chave, itens } = JSON.parse(readFileSync(0, "utf8"));
			const abertos = itens.map((i) => decryptSecret(Buffer.from(chave, "base64"), i.envelope, i.contexto));
			process.stdout.write(JSON.stringify(abertos));
			""";

	private final Cofre cofre = new Cofre(List.of(CHAVE));

	/** Envelopes de referência, lacrados pelo Node com outra chave fictícia e o contexto abaixo. */
	private static final byte[] CHAVE_DE_REFERENCIA = Base64.getDecoder()
		.decode("GpJMM1p0ezQdVJCCWLkLp+PRqOUpR5IrUopclWmmAEY=");

	private static final String CONTEXTO_DE_REFERENCIA = "integration:org-teste:aws";

	private static final Envelope REFERENCIA_V2 = new Envelope(2,
			"LFScYvupJJmrMomg.sNQzA+UjG2OOMJLWpJlZhA==.jaC4tZermLU6pijlhlATPP6ywX8PDMkDL+1XxYv+4gM=",
			"BGfmBtYZ7jqObD/6.50vAb4ngdUevTGmpdYFT1A==.i4PT+CThZ3YBIFqU1RyAgAbkeOlLPRujaUQ=");

	/** O conteúdo é o texto JSON "texto-ficticio", com as aspas. */
	private static final Envelope REFERENCIA_V1 = new Envelope(1,
			"J5glgEswX6hot/R+.JZl7Il6NiDMDeVqhGe+KCQ==.xKnDy/1IgH74LMlbNQwK+A0USiJPeJsxQ+SD2XOLvSk=",
			"IalgchnnGtKSWPDo.ZZbYyJkVw6vuthzX9znTKA==.xpgdnPIr2IU6aEpdl6GqMA==");

	private final Cofre cofreDeReferencia = new Cofre(List.of(CHAVE_DE_REFERENCIA));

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

	/** Lacra na hora: um envelope fixo continuaria abrindo mesmo que o {@code lacrar} mudasse de formato. */
	@Test
	void deveLacrarParaONodeAbrir() throws Exception {
		var texto = "sk-fictícia-ção ☕";
		var objeto = Map.of("token", "token-fictício", "nome", "João ☕", "regioes", List.of("sa-east-1", "us-east-1"));
		var contextoDoTexto = ContextoDoSegredo.gerarDeChaveDeIa("pessoa-1");

		var abertos = abrirNoNode(List.of(new Item(cofre.lacrar(texto, contextoDoTexto), contextoDoTexto),
				new Item(cofre.lacrar(objeto, CONTEXTO), CONTEXTO)));

		assertThat(abertos).isEqualTo(List.of(texto, objeto));
	}

	/** A ordem é iv.tag.texto, como no Node; o Java devolveria a tag no fim. */
	@Test
	void deveGravarIvDe12BytesETagDe16() {
		var envelope = cofre.lacrar("segredo", CONTEXTO);
		var base64 = Base64.getDecoder();
		// A chave do segredo tem 32 bytes, e o GCM não muda o tamanho do que cifra.
		var chave = envelope.wrappedKey().split("\\.");
		var dados = envelope.data().split("\\.");

		assertThat(List.of(chave, dados)).allSatisfy(partes -> {
			assertThat(partes).hasSize(3);
			assertThat(base64.decode(partes[0])).hasSize(12);
			assertThat(base64.decode(partes[1])).hasSize(16);
		});
		assertThat(base64.decode(chave[2])).hasSize(32);
		assertThat(base64.decode(dados[2])).hasSize("\"segredo\"".length());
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

	@Test
	void deveAbrirEnvelopesDeReferencia() {
		assertThat(cofreDeReferencia.abrir(REFERENCIA_V2, CONTEXTO_DE_REFERENCIA, Map.class))
			.isEqualTo(Map.of("token", "valor-ficticio"));
		assertThat(cofreDeReferencia.abrir(REFERENCIA_V1, CONTEXTO_DE_REFERENCIA, JsonNode.class))
			.hasToString("\"texto-ficticio\"");
		assertThat(cofreDeReferencia.abrir(REFERENCIA_V1, CONTEXTO_DE_REFERENCIA, String.class))
			.isEqualTo("texto-ficticio");
	}

	@Test
	void deveRecusarReferenciaComChaveOuContextoErrado() {
		for (var envelope : List.of(REFERENCIA_V2, REFERENCIA_V1)) {
			recusarSemVazar(cofre, envelope, CONTEXTO_DE_REFERENCIA);
		}
		recusarSemVazar(cofreDeReferencia, REFERENCIA_V2, "integration:org-outra:aws");
		// O v1 não é amarrado a contexto: abre com qualquer um, como no Node.
		assertThat(cofreDeReferencia.abrir(REFERENCIA_V1, "integration:org-outra:aws", String.class))
			.isEqualTo("texto-ficticio");
	}

	@Test
	void deveRecusarReferenciaComQualquerParteAlterada() {
		for (var envelope : List.of(REFERENCIA_V2, REFERENCIA_V1)) {
			for (var parte = 0; parte < 3; parte++) {
				recusarSemVazar(cofreDeReferencia,
						new Envelope(envelope.v(), alterar(envelope.wrappedKey(), parte), envelope.data()),
						CONTEXTO_DE_REFERENCIA);
				recusarSemVazar(cofreDeReferencia,
						new Envelope(envelope.v(), envelope.wrappedKey(), alterar(envelope.data(), parte)),
						CONTEXTO_DE_REFERENCIA);
			}
		}
	}

	@Test
	void deveRecusarReferenciaRebaixadaParaV1() {
		var rebaixado = new Envelope(1, REFERENCIA_V2.wrappedKey(), REFERENCIA_V2.data());

		recusarSemVazar(cofreDeReferencia, rebaixado, CONTEXTO_DE_REFERENCIA);
	}

	/** Um objeto que falha ao virar JSON não pode levar o próprio valor para a mensagem. */
	@Test
	void deveOmitirOSegredoAoFalharLacrando() {
		assertThatThrownBy(() -> cofre.lacrar(new SegredoQuebrado("sk-nao-pode-vazar"), CONTEXTO))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageNotContaining("sk-nao-pode-vazar")
			.hasNoCause();
	}

	record SegredoQuebrado(String token) {

		@Override
		public String token() {
			throw new IllegalStateException("falhou com " + token);
		}

	}

	record Item(Envelope envelope, String contexto) {
	}

	/** Exige o {@code node} no PATH. Os testes rodam em {@code backend/}, daí o caminho relativo. */
	private static List<?> abrirNoNode(List<Item> itens) throws IOException, InterruptedException {
		var json = JsonMapper.builder().build();
		var modulo = Path.of("../packages/crypto/src/index.ts").toRealPath().toUri().toString();
		var processo = new ProcessBuilder("node", "--input-type=module", "--eval", ABRIR_NO_NODE, modulo)
			// O erro do Node vai para o console do teste, fora do JSON lido abaixo.
			.redirectError(ProcessBuilder.Redirect.INHERIT)
			.start();
		try (var entrada = processo.getOutputStream()) {
			entrada.write(json.writeValueAsBytes(
					Map.of("chave", Base64.getEncoder().encodeToString(CHAVE), "itens", itens)));
		}
		var saida = processo.getInputStream().readAllBytes();

		assertThat(processo.waitFor()).as("saída do Node").isZero();
		return json.readValue(saida, List.class);
	}

	private static void recusarSemVazar(Cofre quem, Envelope envelope, String contexto) {
		assertThatThrownBy(() -> quem.abrir(envelope, contexto, String.class))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageNotContaining("valor-ficticio")
			.hasMessageNotContaining("texto-ficticio")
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
