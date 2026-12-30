package app.aero.cofre.interno;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.util.Base64;
import java.util.List;

import app.aero.cofre.Cofre;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.context.PropertyPlaceholderAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** Só chaves fictícias. */
class CofreConfigTests {

	private static final String ATUAL = "GpJMM1p0ezQdVJCCWLkLp+PRqOUpR5IrUopclWmmAEY=";

	private static final String ANTERIOR = codificar("outra-chave-de-teste-com-32bytes".getBytes(UTF_8));

	private static final String CONTEXTO = "integration:org-teste:aws";

	private final CofreConfig config = new CofreConfig();

	private final ApplicationContextRunner aplicacao = new ApplicationContextRunner()
		.withConfiguration(AutoConfigurations.of(PropertyPlaceholderAutoConfiguration.class))
		.withUserConfiguration(CofreConfig.class);

	@Test
	void deveRegistrarOCofre() {
		aplicacao.withPropertyValues("aero.master-key=" + ATUAL, "aero.master-key-anterior=")
			.run(contexto -> assertThat(contexto).hasSingleBean(Cofre.class));
	}

	/** Vazia é o normal fora de uma troca de chave, com a variável declarada em branco ou nem declarada. */
	@Test
	void deveTratarAnteriorVaziaComoSemChaveAnterior() {
		var daAnterior = new Cofre(List.of(decodificar(ANTERIOR))).lacrar("antigo", CONTEXTO);

		// A segunda forma é a do application.yaml, sem a variável no ambiente.
		for (var anterior : new String[] { "", "${VARIAVEL_QUE_NAO_EXISTE:}" }) {
			aplicacao.withPropertyValues("aero.master-key=" + ATUAL, "aero.master-key-anterior=" + anterior)
				.run(contexto -> {
					var cofre = contexto.getBean(Cofre.class);
					assertThat(cofre.abrir(cofre.lacrar("x", CONTEXTO), CONTEXTO, String.class)).isEqualTo("x");
					assertThatThrownBy(() -> cofre.abrir(daAnterior, CONTEXTO, String.class))
						.isInstanceOf(IllegalStateException.class);
				});
		}
	}

	@Test
	void deveRecusarSubirSemAChaveAtual() {
		aplicacao.withPropertyValues("aero.master-key-anterior=")
			.run(contexto -> assertThat(contexto).getFailure().hasStackTraceContaining("aero.master-key"));
		recusarSubida("", "", "MASTER_KEY está vazia");
		recusarSubida("", ANTERIOR, "MASTER_KEY está vazia");
	}

	@Test
	void deveRecusarSubirComChaveForaDoFormato() {
		for (var invalida : new String[] { "isto não é base64!", codificar(new byte[16]), codificar(new byte[31]),
				codificar(new byte[33]) }) {
			recusarSubida(invalida, "", "MASTER_KEY ");
			recusarSubida(ATUAL, invalida, "MASTER_KEY_PREVIOUS ");
		}
	}

	@Test
	void deveRecusarSubirComChaveDigitadaAMao() {
		for (var digitada : new String[] { gerarChave(1), gerarChave(15) }) {
			recusarSubida(digitada, "", "MASTER_KEY não parece aleatória");
			recusarSubida(ATUAL, digitada, "MASTER_KEY_PREVIOUS não parece aleatória");
		}
		// Com 16 bytes diferentes já passa.
		aplicacao.withPropertyValues("aero.master-key=" + gerarChave(16), "aero.master-key-anterior=")
			.run(contexto -> assertThat(contexto).hasSingleBean(Cofre.class));
	}

	@Test
	void deveRecusarSubirComAChaveAnteriorIgualAAtual() {
		recusarSubida(ATUAL, ATUAL, "MASTER_KEY_PREVIOUS é igual à MASTER_KEY");
	}

	@Test
	void deveLacrarComAAtualEAbrirComAsDuas() {
		var cofre = config.cofre(ATUAL, ANTERIOR);
		var soAtual = new Cofre(List.of(decodificar(ATUAL)));
		var soAnterior = new Cofre(List.of(decodificar(ANTERIOR)));

		var novo = cofre.lacrar("novo", CONTEXTO);

		assertThat(soAtual.abrir(novo, CONTEXTO, String.class)).isEqualTo("novo");
		assertThatThrownBy(() -> soAnterior.abrir(novo, CONTEXTO, String.class))
			.isInstanceOf(IllegalStateException.class);
		assertThat(cofre.abrir(soAnterior.lacrar("antigo", CONTEXTO), CONTEXTO, String.class)).isEqualTo("antigo");
	}

	@Test
	void deveAceitarBase64DeUrlEEspacosNasPontas() {
		var deUrl = " " + ATUAL.replace('+', '-').replace('/', '_') + "\n";

		var envelope = config.cofre(deUrl, "").lacrar("x", CONTEXTO);

		assertThat(config.cofre(ATUAL, "").abrir(envelope, CONTEXTO, String.class)).isEqualTo("x");
	}

	/** O contexto não sobe, pelo motivo dado, e nenhuma linha do erro traz o valor de uma chave. */
	private void recusarSubida(String atual, String anterior, String motivo) {
		aplicacao.withPropertyValues("aero.master-key=" + atual, "aero.master-key-anterior=" + anterior)
			.run(contexto -> {
				assertThat(contexto).getFailure()
					.rootCause()
					.isInstanceOf(IllegalStateException.class)
					.hasMessageStartingWith(motivo);
				var rastro = new StringWriter();
				contexto.getStartupFailure().printStackTrace(new PrintWriter(rastro));
				for (var chave : new String[] { atual, anterior }) {
					if (!chave.isEmpty()) {
						assertThat(rastro.toString()).doesNotContain(chave);
					}
				}
			});
	}

	/** 32 bytes com a quantidade pedida de valores diferentes. */
	private static String gerarChave(int distintos) {
		var chave = new byte[32];
		for (var i = 0; i < chave.length; i++) {
			chave[i] = (byte) (i % distintos);
		}
		return codificar(chave);
	}

	private static String codificar(byte[] chave) {
		return Base64.getEncoder().encodeToString(chave);
	}

	private static byte[] decodificar(String chave) {
		return Base64.getDecoder().decode(chave);
	}

}
