package app.aero.relatorios.interno;

import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;

/** O que se entende do texto digitado na busca, como no Node ({@code apps/api/src/overview-view.ts}). */
class TextoDeBusca {

	/** O {@code \s} do JavaScript inclui o espaço não quebrável, comum em texto colado; o do Java, não. */
	private static final String ESPACO = "[\\p{IsWhite_Space}\\x{FEFF}]";

	private static final Pattern PONTAS = Pattern.compile("^" + ESPACO + "+|" + ESPACO + "+$");

	/** Prefixo do quadro e número do cartão, juntos ou separados por um hífen ou um espaço. */
	private static final Pattern CODIGO = Pattern.compile("([A-Za-z][A-Za-z0-9]{1,5})(?:-|" + ESPACO + ")?([0-9]{1,6})");

	/** "TARC-12" ou "tarc 12" levam direto ao cartão. Vazio se o texto não for um código. */
	static Optional<CodigoDeCartao> lerCodigo(String busca) {
		var codigo = CODIGO.matcher(aparar(busca));
		if (!codigo.matches()) {
			return Optional.empty();
		}
		return Optional.of(new CodigoDeCartao(codigo.group(1).toUpperCase(Locale.ROOT), Integer.parseInt(codigo.group(2))));
	}

	/** Para o ILIKE: o trecho em qualquer posição, com %, _ e \ valendo como texto comum. */
	static String montarPadrao(String busca) {
		return "%" + aparar(busca).replaceAll("[\\\\%_]", "\\\\$0") + "%";
	}

	/** Como o {@code trim()} do JavaScript. */
	static String aparar(String texto) {
		return PONTAS.matcher(texto).replaceAll("");
	}

	record CodigoDeCartao(String prefixo, int numero) {
	}

}
