package app.aero.sites.interno;

import java.util.List;

import app.aero.identidade.Pessoa;
import app.aero.sites.Acesso;
import app.aero.sites.Acessos;

import com.fasterxml.jackson.annotation.JsonProperty;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Os sites de quem está logado, com a mesma resposta da rota do Node ({@code apps/api/src/routes/me.ts}). */
@RestController
class AcessoController {

	private final Acessos acessos;

	AcessoController(Acessos acessos) {
		this.acessos = acessos;
	}

	@GetMapping("/api/me/access")
	Resposta listarAcessos(@AuthenticationPrincipal Pessoa pessoa) {
		return new Resposta(pessoa.id(), pessoa.nome(), acessos.listarPorPessoa(pessoa.id()));
	}

	/** Os nomes no JSON são os do Node, que o front já lê. */
	record Resposta(@JsonProperty("userId") String pessoaId, @JsonProperty("name") String nome, List<Acesso> sites) {
	}

}
