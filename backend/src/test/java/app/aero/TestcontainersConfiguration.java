package app.aero;

import java.util.Map;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/** Postgres descartável para os testes, com a mesma imagem do docker-compose.yml. */
@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfiguration {

	/** Os dados ficam na memória: o banco é descartável, e no disco ele pode levar dezenas de segundos para subir. */
	static final Map<String, String> DADOS_NA_MEMORIA = Map.of("/var/lib/postgresql/data", "rw");

	@Bean
	@ServiceConnection
	PostgreSQLContainer postgres() {
		return new PostgreSQLContainer(
				DockerImageName.parse("timescale/timescaledb:latest-pg16").asCompatibleSubstituteFor("postgres"))
				.withTmpFs(DADOS_NA_MEMORIA);
	}

}
