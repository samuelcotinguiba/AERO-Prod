package app.aero;

import org.junit.jupiter.api.Test;
import org.springframework.modulith.core.ApplicationModules;

/** Falha se um módulo usar o que não está na sua lista ou o interno de outro. */
class ModulosTests {

	@Test
	void deveRespeitarFronteiras() {
		ApplicationModules modules = ApplicationModules.of(BackendApplication.class);
		modules.forEach(System.out::println);
		modules.verify();
	}

}
