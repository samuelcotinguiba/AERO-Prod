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

/** Banco com os papéis do Supabase: o afterMigrate.sql tem de trancar o esquema "public". */
@SpringBootTest
@Import(BloqueioSupabaseTests.BancoComoNoSupabase.class)
class BloqueioSupabaseTests {

	/** Tabelas de "public" sem RLS ou que anon/authenticated ainda alcançam. */
	private static final String ABERTAS = """
			select c.relname
			from pg_class c
			where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
			  and (not c.relrowsecurity
			       or has_table_privilege('anon', c.oid, 'select, insert, update, delete')
			       or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'))
			""";

	@Autowired
	JdbcClient jdbc;

	@Autowired
	Flyway flyway;

	@Test
	void deveTrancarTabelasSemMigracaoNova() {
		assertThat(listarTabelasAbertas()).isEmpty();

		jdbc.sql("create table criada_depois (id int)").update();
		jdbc.sql("grant all on criada_depois to anon, authenticated").update();
		assertThat(listarTabelasAbertas()).containsExactly("criada_depois");

		assertThat(flyway.migrate().migrationsExecuted).isZero();
		assertThat(listarTabelasAbertas()).isEmpty();
	}

	private Iterable<String> listarTabelasAbertas() {
		return jdbc.sql(ABERTAS).query(String.class).list();
	}

	@TestConfiguration(proxyBeanMethods = false)
	static class BancoComoNoSupabase {

		@Bean
		@ServiceConnection
		PostgreSQLContainer postgres() {
			// Postgres puro, como o Supabase: sem TimescaleDB, `metrics` é uma tabela comum.
			var postgres = new PostgreSQLContainer("postgres:17").withTmpFs(TestcontainersConfiguration.DADOS_NA_MEMORIA);
			postgres.start();

			var sql = JdbcClient.create(
					new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
			sql.sql("create role anon").update();
			sql.sql("create role authenticated").update();
			// No Supabase, toda tabela nova de "public" já nasce liberada para os dois.
			sql.sql("alter default privileges in schema public grant all on tables to anon, authenticated").update();

			return postgres;
		}

	}

}
