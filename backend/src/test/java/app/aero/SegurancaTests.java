package app.aero;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class SegurancaTests {

	@LocalServerPort
	int porta;

	@Test
	void healthELiberado() throws Exception {
		var resposta = chamar("GET", "/health");

		assertThat(resposta.statusCode()).isEqualTo(200);
		assertThat(resposta.body()).isEqualTo("{\"ok\":true}");
		assertThat(resposta.headers().allValues("set-cookie")).isEmpty();
	}

	@Test
	void erroEmRotaLiberadaNaoViraFaltaDeLogin() throws Exception {
		assertThat(chamar("POST", "/health").statusCode()).isEqualTo(405);
	}

	@Test
	void oRestoResponde401SemCriarSessao() throws Exception {
		for (String metodo : new String[] { "GET", "POST" }) {
			for (String rota : new String[] { "/api/me", "/logout", "/qualquer", "/error" }) {
				var resposta = chamar(metodo, rota);

				assertThat(resposta.statusCode()).as(metodo + " " + rota).isEqualTo(401);
				assertThat(resposta.body()).isEqualTo("{\"error\":\"UNAUTHORIZED\"}");
				assertThat(resposta.headers().allValues("set-cookie")).isEmpty();
			}
		}
	}

	private HttpResponse<String> chamar(String metodo, String rota) throws IOException, InterruptedException {
		var pedido = HttpRequest.newBuilder(URI.create("http://localhost:" + porta + rota))
				.method(metodo, HttpRequest.BodyPublishers.noBody())
				.build();
		try (var cliente = HttpClient.newHttpClient()) {
			return cliente.send(pedido, HttpResponse.BodyHandlers.ofString());
		}
	}

}
