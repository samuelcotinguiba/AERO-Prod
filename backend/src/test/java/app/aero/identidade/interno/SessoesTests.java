package app.aero.identidade.interno;

import static org.assertj.core.api.Assertions.assertThat;

import app.aero.TestcontainersConfiguration;
import app.aero.identidade.Pessoa;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
@Transactional
class SessoesTests {

	/** tokenDeTeste003 assinado com o segredo de src/test/resources/config/application.yaml. */
	private static final String COOKIE = "tokenDeTeste003.caZ47paTmACAbV%2BbjTOMbhRo0y%2FWDTe3S2EjmXUFnRE%3D";

	@Autowired
	Sessoes sessoes;

	@Autowired
	JdbcClient jdbc;

	@BeforeEach
	void criarPessoa() {
		jdbc.sql("""
				insert into "user" (id, name, email, email_verified)
				values ('pessoa-1', 'Maria Teste', 'maria@exemplo.test', true)
				""").update();
	}

	@Test
	void deveDevolverPessoaDaSessao() {
		criarSessao("tokenDeTeste003", "1 hour");

		assertThat(sessoes.buscarPessoa(COOKIE))
				.contains(new Pessoa("pessoa-1", "Maria Teste", "maria@exemplo.test", true));
	}

	@Test
	void deveIgnorarSessaoVencida() {
		criarSessao("tokenDeTeste003", "-1 second");

		assertThat(sessoes.buscarPessoa(COOKIE)).isEmpty();
	}

	@Test
	void deveIgnorarTokenSemSessao() {
		criarSessao("outro-token", "1 hour");

		assertThat(sessoes.buscarPessoa(COOKIE)).isEmpty();
	}

	@Test
	void deveRecusarAssinaturaInvalida() {
		criarSessao("tokenDeTeste003", "1 hour");

		assertThat(sessoes.buscarPessoa("tokenDeTeste003.assinatura-falsa")).isEmpty();
		assertThat(sessoes.buscarPessoa("tokenDeTeste003")).isEmpty();
		assertThat(sessoes.buscarPessoa(null)).isEmpty();
	}

	private void criarSessao(String token, String validade) {
		jdbc.sql("""
				insert into session (id, token, user_id, expires_at)
				values ('sessao-1', :token, 'pessoa-1', now() + cast(:validade as interval))
				""").param("token", token).param("validade", validade).update();
	}

}
