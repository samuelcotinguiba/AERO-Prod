package app.aero.cofre.interno;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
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

	@Test
	void deveRecusarSubirSemChaveMestra() {
		aplicacao.withPropertyValues("aero.master-key-anterior=")
			.run(contexto -> assertThat(contexto).getFailure().hasStackTraceContaining("aero.master-key"));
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

	@Test
	void deveRecusarChaveInvalida() {
		var repetida = new byte[32];
		Arrays.fill(repetida, (byte) 7);
		for (var invalida : new String[] { "isto não é base64!", codificar(new byte[16]), codificar(new byte[33]),
				codificar(repetida) }) {
			assertThatThrownBy(() -> config.cofre(invalida, "")).as(invalida)
				.isInstanceOf(IllegalStateException.class)
				.hasMessageStartingWith("MASTER_KEY ")
				.hasMessageNotContaining(invalida)
				.hasNoCause();
			assertThatThrownBy(() -> config.cofre(ATUAL, invalida)).as(invalida)
				.isInstanceOf(IllegalStateException.class)
				.hasMessageStartingWith("MASTER_KEY_PREVIOUS ")
				.hasMessageNotContaining(invalida);
		}
	}

	@Test
	void deveRecusarChaveAtualVazia() {
		for (var vazia : new String[] { "", "   " }) {
			assertThatThrownBy(() -> config.cofre(vazia, ANTERIOR)).hasMessage("MASTER_KEY está vazia");
		}
	}

	@Test
	void deveRecusarChaveAnteriorIgualAAtual() {
		assertThatThrownBy(() -> config.cofre(ATUAL, ATUAL)).hasMessage("MASTER_KEY_PREVIOUS é igual à MASTER_KEY");
	}

	private static String codificar(byte[] chave) {
		return Base64.getEncoder().encodeToString(chave);
	}

	private static byte[] decodificar(String chave) {
		return Base64.getDecoder().decode(chave);
	}

}
