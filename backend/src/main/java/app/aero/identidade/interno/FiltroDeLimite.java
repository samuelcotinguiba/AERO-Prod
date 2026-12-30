package app.aero.identidade.interno;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.IOException;
import java.net.InetAddress;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Limite de pedidos por cliente e por minuto, com as regras do Node ({@code apps/api/src/rate-limit.ts}). Fica antes do
 * {@link FiltroDeSessao}: quem passa do limite não chega a consultar o banco. Vale para todas as rotas, porque a sessão
 * é consultada em todas.
 */
class FiltroDeLimite extends OncePerRequestFilter {

	private static final int ESCRITAS_POR_MINUTO = 60;

	private static final int MAXIMO_DE_CHAVES = 50_000;

	private static final List<String> METODOS_DE_LEITURA = List.of("GET", "HEAD", "OPTIONS");

	private final Limitador leituras;

	private final Limitador escritas = new Limitador(ESCRITAS_POR_MINUTO, MAXIMO_DE_CHAVES);

	FiltroDeLimite(int leiturasPorMinuto) {
		this.leituras = new Limitador(leiturasPorMinuto, MAXIMO_DE_CHAVES);
	}

	@Override
	protected void doFilterInternal(HttpServletRequest pedido, HttpServletResponse resposta, FilterChain cadeia)
			throws ServletException, IOException {
		// O MCP manda tudo por POST, mas quase só consulta: conta como leitura, como no Node.
		var leitura = METODOS_DE_LEITURA.contains(pedido.getMethod()) || pedido.getRequestURI().startsWith("/api/mcp");
		var limitador = leitura ? leituras : escritas;
		// nanoTime não volta atrás se o relógio do servidor for ajustado.
		var espera = limitador.contarPedido(montarChave(pedido), System.nanoTime() / 1_000_000);
		if (espera.isEmpty()) {
			cadeia.doFilter(pedido, resposta);
			return;
		}
		resposta.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
		resposta.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(espera.getAsLong()));
		resposta.setContentType(MediaType.APPLICATION_JSON_VALUE);
		resposta.setCharacterEncoding(UTF_8);
		resposta.getWriter().write("""
				{"error":"RATE_LIMITED","message":"Muitas requisições seguidas. Tente de novo em %d s."}"""
				.formatted(espera.getAsLong()));
	}

	/**
	 * Quem está pedindo. O X-Forwarded-For só vale vindo do proxy, na mesma máquina ou na rede do Docker; de fora ele
	 * pode ser forjado, e conta o endereço da conexão.
	 */
	static String montarChave(HttpServletRequest pedido) {
		var endereco = InetAddress.ofLiteral(pedido.getRemoteAddr());
		if (!endereco.isLoopbackAddress() && !endereco.isSiteLocalAddress()) {
			return pedido.getRemoteAddr();
		}
		var encaminhado = pedido.getHeader("X-Forwarded-For");
		if (encaminhado != null && !encaminhado.isBlank()) {
			return encaminhado.split(",", 2)[0].strip();
		}
		// Páginas renderizadas pelo servidor web chegam sem o cabeçalho: contam por sessão, senão todo mundo dividiria
		// um limite só. Um cookie inventado ganha contagem própria, mas é recusado pela assinatura, sem ir ao banco.
		return FiltroDeSessao.lerCookie(pedido)
				.map(cookie -> "sessao:" + resumir(cookie))
				.orElse(pedido.getRemoteAddr());
	}

	/** A chave guarda um resumo, e não o token da sessão. */
	private static String resumir(String cookie) {
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cookie.getBytes(UTF_8)), 0, 8);
		}
		catch (NoSuchAlgorithmException impossivel) {
			// Todo Java tem o SHA-256.
			throw new IllegalStateException(impossivel);
		}
	}

}
