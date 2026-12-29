package app.aero.identidade.interno;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** O BETTER_AUTH_SECRET, que assina o cookie de sessão. Sem ele a aplicação não sobe. */
@Component
class SegredoDaSessao {

	private final String valor;

	// O @Value falha se a variável não existir; o @ConfigurationProperties deixaria o texto "${...}" passar.
	SegredoDaSessao(@Value("${aero.auth-secret}") String valor) {
		if (valor.isBlank()) {
			throw new IllegalStateException("BETTER_AUTH_SECRET está vazio");
		}
		this.valor = valor;
	}

	String obterValor() {
		return valor;
	}

}
