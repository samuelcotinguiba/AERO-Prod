package app.aero.comum.web;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.List;

import app.aero.TestcontainersConfiguration;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Passa por uma rota de verdade, para garantir que o formato vale no que o Spring MVC escreve. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({ TestcontainersConfiguration.class, JsonConfigTests.RotaDeDatas.class })
class JsonConfigTests {

	@Autowired
	MockMvc mvc;

	@Test
	void deveEscreverInstantEmUtcComTresCasas() throws Exception {
		mvc.perform(get("/teste/datas").with(user("maria")))
			.andExpect(status().isOk())
			.andExpect(content().json("""
					{"datas":["2026-12-30T10:00:00.120Z","2026-12-30T10:00:00.120Z",
						"2026-12-30T10:00:00.000Z","2026-12-30T23:59:59.999Z"]}""", JsonCompareMode.STRICT));
	}

	@TestConfiguration(proxyBeanMethods = false)
	@RestController
	static class RotaDeDatas {

		@GetMapping("/teste/datas")
		Datas listarDatas() {
			return new Datas(List.of(
					Instant.parse("2026-12-30T10:00:00.12Z"),
					// Seis casas, como vem do banco.
					Instant.parse("2026-12-30T10:00:00.120999Z"),
					Instant.parse("2026-12-30T07:00:00-03:00"),
					// Arredondando, viraria o dia seguinte.
					Instant.parse("2026-12-30T23:59:59.999999Z")));
		}

	}

	record Datas(List<Instant> datas) {
	}

}
