package app.aero.comum.web;

import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SaudeController {

	@GetMapping("/health")
	Map<String, Boolean> verificarSaude() {
		return Map.of("ok", true);
	}

}
