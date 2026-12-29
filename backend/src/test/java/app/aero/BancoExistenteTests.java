package app.aero;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Banco que o Node já migrou até a 0024: o Flyway tem de assumir sem refazer nada. */
@SpringBootTest
@Import(BancoExistenteTests.BancoMigradoPeloNode.class)
class BancoExistenteTests {

	@Autowired
	JdbcClient jdbc;

	@Test
	void assumeOBancoSemRefazerAsMigracoesNemMexerNosDados() {
		var historico = jdbc.sql("select type || ' ' || version from flyway_schema_history order by installed_rank")
				.query(String.class)
				.list();

		assertThat(historico).first().isEqualTo("BASELINE 0024");
		// Depois do baseline só podem vir migrações novas (0025 em diante).
		assertThat(historico.stream().skip(1))
				.allSatisfy(linha -> assertThat(linha).startsWith("SQL ").matches(l -> l.substring(4).compareTo("0024") > 0));
		assertThat(jdbc.sql("select id || '|' || name || '|' || slug from organization").query(String.class).list())
				.containsExactly("org-1|Já existia|ja-existia");
	}

	@TestConfiguration(proxyBeanMethods = false)
	static class BancoMigradoPeloNode {

		@Bean
		@ServiceConnection
		PostgreSQLContainer postgres() {
			var postgres = new TestcontainersConfiguration().postgres();
			postgres.start();

			var banco = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
			// Os arquivos até a 0024 são cópias dos do Drizzle. Sem o histórico, fica como o Node deixa.
			Flyway.configure().dataSource(banco).target("0024").load().migrate();
			var sql = JdbcClient.create(banco);
			sql.sql("drop table flyway_schema_history").update();
			sql.sql("insert into organization (id, name, slug) values ('org-1', 'Já existia', 'ja-existia')").update();

			return postgres;
		}

	}

}
