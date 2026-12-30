package app.aero.relatorios.interno;

import static java.util.stream.Collectors.toSet;

import java.time.Instant;

import app.aero.identidade.Pessoa;
import app.aero.sites.Acesso;
import app.aero.sites.Acessos;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** A linha da conta e a última coleta, com a mesma resposta do Node ({@code apps/api/src/routes/overview.ts}). */
@RestController
class ResumoController {

	private final Acessos acessos;

	private final ResumoConsultas consultas;

	ResumoController(Acessos acessos, ResumoConsultas consultas) {
		this.acessos = acessos;
		this.consultas = consultas;
	}

	@GetMapping("/api/me/summary")
	Resposta resumir(@AuthenticationPrincipal Pessoa pessoa) {
		var sites = acessos.listarPorPessoa(pessoa.id());
		var organizacoes = sites.stream().map(Acesso::organizacaoId).collect(toSet());
		var dados = consultas.buscarDados(pessoa.id(), organizacoes);

		var conta = dados.organizacao() != null ? dados.organizacao() : sites.isEmpty() ? "Sem conta" : "Convidado";
		// Convidado não vê as integrações de quem é dono: null, e não 0.
		var integracoes = sites.stream().anyMatch(Acesso::donoDaOrganizacao) ? dados.integracoes() : null;
		return new Resposta(conta, sites.size(), integracoes, new Coletor(dados.ultimaColeta()));
	}

	/** Em inglês porque são os nomes do JSON do Node, que o front já lê. */
	record Resposta(String account, int sites, Integer integrations, Coletor collector) {
	}

	record Coletor(Instant lastRunAt) {
	}

}
