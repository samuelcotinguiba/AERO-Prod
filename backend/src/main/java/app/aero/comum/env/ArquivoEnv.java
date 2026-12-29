package app.aero.comum.env;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.boot.env.PropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.Resource;

/**
 * Lê o .env como o Node lê ({@code --env-file}), para os dois backends verem o mesmo valor: tira as aspas,
 * ignora "export" e o comentário no fim da linha e não trata a barra invertida como escape.
 * Registrado em META-INF/spring.factories.
 */
class ArquivoEnv implements PropertySourceLoader {

	/** NOME=valor. Entre aspas o valor pode ocupar várias linhas; aspas sem par ficam no valor. */
	private static final Pattern LINHA = Pattern.compile(
			"^[ \\t]*(?:export[ \\t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \\t]*=[ \\t]*"
					+ "(?:\"([^\"]*)\"|'([^']*)'|`([^`]*)`|([^#\\r\\n]*))[^\\r\\n]*$",
			Pattern.MULTILINE);

	@Override
	public String[] getFileExtensions() {
		return new String[] { "env" };
	}

	@Override
	public List<PropertySource<?>> load(String nome, Resource arquivo) throws IOException {
		return List.of(new MapPropertySource(nome, ler(arquivo.getContentAsString(StandardCharsets.UTF_8))));
	}

	private static Map<String, Object> ler(String conteudo) {
		var valores = new LinkedHashMap<String, Object>();
		var linha = LINHA.matcher(conteudo.replace("\r\n", "\n"));
		while (linha.find()) {
			String valor;
			if (linha.group(2) != null) {
				// Só entre aspas duplas o Node transforma \n em quebra de linha.
				valor = linha.group(2).replace("\\n", "\n");
			}
			else if (linha.group(3) != null) {
				valor = linha.group(3);
			}
			else if (linha.group(4) != null) {
				valor = linha.group(4);
			}
			else {
				valor = linha.group(5).strip();
			}
			valores.put(linha.group(1), valor);
		}
		return valores;
	}

}
