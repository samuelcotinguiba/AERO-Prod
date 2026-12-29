package app.aero.identidade.interno;

import java.util.Optional;

import app.aero.identidade.Pessoa;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Lê as sessões que o Better Auth grava no banco. */
@Repository
class Sessoes {

	private final JdbcClient jdbc;

	private final SegredoDaSessao segredo;

	Sessoes(JdbcClient jdbc, SegredoDaSessao segredo) {
		this.jdbc = jdbc;
		this.segredo = segredo;
	}

	/** A pessoa dona do cookie, ou vazio se ele for inválido ou a sessão não existir ou tiver vencido. */
	Optional<Pessoa> buscarPessoa(String cookie) {
		// Só chega ao banco um token com a assinatura conferida.
		return CookieAssinado.extrairToken(segredo.obterValor(), cookie).flatMap(this::buscarPorToken);
	}

	private Optional<Pessoa> buscarPorToken(String token) {
		return jdbc.sql("""
				select u.id, u.name as nome, u.email, u.email_verified as email_confirmado
				from session s
				join "user" u on u.id = s.user_id
				where s.token = :token and s.expires_at > now()
				""")
				.param("token", token)
				.query(Pessoa.class)
				.optional();
	}

}
