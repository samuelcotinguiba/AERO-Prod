package app.aero.identidade.interno;

import static java.nio.charset.StandardCharsets.UTF_8;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;

@Configuration(proxyBeanMethods = false)
class SegurancaConfig {

	@Bean
	SecurityFilterChain seguranca(HttpSecurity http, Sessoes sessoes,
			@Value("${aero.limite-de-leituras}") String leiturasPorMinuto) throws Exception {
		return http
				.addFilterBefore(new FiltroDeSessao(sessoes), AnonymousAuthenticationFilter.class)
				// Antes da sessão: quem passou do limite não chega a consultar o banco.
				.addFilterBefore(new FiltroDeLimite(lerLimite(leiturasPorMinuto)), FiltroDeSessao.class)
				.authorizeHttpRequests(rotas -> rotas
						// O Spring encaminha os erros para /error: bloqueado, um 405 ou 500 viraria 401.
						.dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
						.requestMatchers("/health").permitAll()
						.anyRequest().authenticated())
				.sessionManagement(sessao -> sessao.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
				// Sem isso, uma escrita sem login responderia 403 em vez de 401.
				.csrf(csrf -> csrf.disable())
				.logout(logout -> logout.disable())
				.requestCache(cache -> cache.disable())
				// Os demais cabeçalhos do Node o Spring Security já envia por padrão.
				.headers(cabecalhos -> cabecalhos
						.referrerPolicy(politica -> politica.policy(ReferrerPolicy.NO_REFERRER)))
				.exceptionHandling(erros -> erros.authenticationEntryPoint((pedido, resposta, erro) -> {
					resposta.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
					resposta.setContentType(MediaType.APPLICATION_JSON_VALUE);
					resposta.setCharacterEncoding(UTF_8);
					resposta.getWriter().write("{\"error\":\"UNAUTHORIZED\"}");
				}))
				.build();
	}

	/** Vazio ou 0 valem 300, como no Node. */
	static int lerLimite(String valor) {
		var limite = valor.isBlank() ? 0 : Integer.parseInt(valor.strip());
		return limite == 0 ? 300 : limite;
	}

}
