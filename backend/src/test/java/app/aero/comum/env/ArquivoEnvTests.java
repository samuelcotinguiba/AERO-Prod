package app.aero.comum.env;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.io.ClassPathResource;

class ArquivoEnvTests {

	@Configuration(proxyBeanMethods = false)
	static class SemNada {
	}

	/** O esperado é o que o parseEnv do Node 26 devolve para o mesmo arquivo. */
	@Test
	void leComoONode() throws Exception {
		var fonte = (MapPropertySource) new ArquivoEnv().load("exemplo", new ClassPathResource("exemplo-env.txt"))
				.getFirst();

		assertThat(fonte.getSource()).containsExactlyInAnyOrderEntriesOf(Map.ofEntries(
				Map.entry("SEM_ASPAS", "abc+/def=="),
				Map.entry("COM_ESPACOS", "valor com espaços"),
				Map.entry("DUPLAS", "um-segredo-longo"),
				Map.entry("SIMPLES", "um-segredo-longo"),
				Map.entry("CRASES", "um-segredo-longo"),
				Map.entry("EXPORTADA", "sim"),
				Map.entry("COMENTADA", "valor"),
				Map.entry("ASPAS_COMENTADA", "valor # fica"),
				Map.entry("BARRA", "a\\tb\\c"),
				Map.entry("QUEBRA_DUPLAS", "linha1\nlinha2"),
				Map.entry("QUEBRA_SIMPLES", "linha1\\nlinha2"),
				Map.entry("VAZIA", ""),
				Map.entry("SEM_PAR", "\"aberta"),
				Map.entry("VARIAS_LINHAS", "primeira\nsegunda")));
	}

	@Test
	void oSpringUsaEsseLeitorEmArquivosEnv(@TempDir Path pasta) throws Exception {
		var arquivo = Files.writeString(pasta.resolve("exemplo.env"), "SEGREDO_DE_EXEMPLO=\"entre-aspas\"\r\n");

		try (var contexto = new SpringApplicationBuilder(SemNada.class).web(WebApplicationType.NONE)
				.run("--spring.config.import=" + arquivo.toUri())) {
			assertThat(contexto.getEnvironment().getProperty("SEGREDO_DE_EXEMPLO")).isEqualTo("entre-aspas");
		}
	}

}
