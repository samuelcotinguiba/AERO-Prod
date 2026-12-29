package app.aero.identidade.interno;

import java.io.IOException;
import java.util.List;
import java.util.Optional;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Autentica o pedido pelo cookie de sessão do Better Auth. Sem sessão válida, o pedido segue anônimo.
 * Não é um bean: assim o Spring Boot não o registra também fora da cadeia de segurança.
 */
class FiltroDeSessao extends OncePerRequestFilter {

	/** Em ordem de prioridade: em HTTPS o nome ganha o prefixo. */
	private static final List<String> NOMES = List.of("__Secure-better-auth.session_token",
			"better-auth.session_token");

	private final Sessoes sessoes;

	FiltroDeSessao(Sessoes sessoes) {
		this.sessoes = sessoes;
	}

	@Override
	protected void doFilterInternal(HttpServletRequest pedido, HttpServletResponse resposta, FilterChain cadeia)
			throws ServletException, IOException {
		lerCookie(pedido).flatMap(sessoes::buscarPessoa).ifPresent(pessoa -> {
			var contexto = SecurityContextHolder.createEmptyContext();
			// Pré-autenticado: quem conferiu a senha foi o Better Auth, no login. Sem senha e sem papéis.
			contexto.setAuthentication(new PreAuthenticatedAuthenticationToken(pessoa, null, List.of()));
			SecurityContextHolder.setContext(contexto);
		});
		cadeia.doFilter(pedido, resposta);
	}

	/** O primeiro nome presente decide: com o __Secure-, o outro é ignorado, mesmo que o primeiro não valha. */
	private static Optional<String> lerCookie(HttpServletRequest pedido) {
		Cookie[] cookies = pedido.getCookies();
		if (cookies == null) {
			return Optional.empty();
		}
		return NOMES.stream()
				.flatMap(nome -> List.of(cookies).stream().filter(cookie -> cookie.getName().equals(nome)))
				.map(Cookie::getValue)
				.findFirst();
	}

}
