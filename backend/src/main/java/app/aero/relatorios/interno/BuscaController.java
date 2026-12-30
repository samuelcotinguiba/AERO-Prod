package app.aero.relatorios.interno;

import static java.util.stream.Collectors.toMap;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;

import jakarta.servlet.http.HttpServletRequest;

import app.aero.comum.TipoDeRecurso;
import app.aero.identidade.Pessoa;
import app.aero.relatorios.interno.BuscaConsultas.Cartao;
import app.aero.relatorios.interno.BuscaConsultas.Incidente;
import app.aero.relatorios.interno.BuscaConsultas.Recurso;
import app.aero.sites.Acesso;
import app.aero.sites.Acessos;
import app.aero.sites.Permissao;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** A busca do menu, com a mesma resposta do Node ({@code apps/api/src/routes/overview.ts}). */
@RestController
class BuscaController {

	private final Acessos acessos;

	private final BuscaConsultas consultas;

	BuscaController(Acessos acessos, BuscaConsultas consultas) {
		this.acessos = acessos;
		this.consultas = consultas;
	}

	@GetMapping("/api/me/search")
	Resposta buscar(@AuthenticationPrincipal Pessoa pessoa, HttpServletRequest pedido) {
		// O @RequestParam juntaria um q repetido com vírgula; o Node o recusa.
		var valores = pedido.getParameterValues("q");
		var texto = valores != null && valores.length == 1 ? TextoDeBusca.aparar(valores[0]) : "";
		if (texto.length() < 2 || texto.length() > 80) {
			return new Resposta(List.of());
		}

		var sites = acessos.listarPorPessoa(pessoa.id());
		var nomes = sites.stream().collect(toMap(Acesso::siteId, Acesso::nome));
		var padrao = TextoDeBusca.montarPadrao(texto);
		var codigo = TextoDeBusca.lerCodigo(texto);
		var comQuadro = filtrarSites(sites, Permissao.VER_QUADRO);
		var comIncidentes = filtrarSites(sites, Permissao.VER_INCIDENTES);
		var todos = sites.stream().map(Acesso::siteId).toList();

		// Independentes: vão juntas ao banco, como no Node.
		try (var paralelo = Executors.newVirtualThreadPerTaskExecutor()) {
			var cartoes = CompletableFuture
					.supplyAsync(() -> consultas.listarCartoes(comQuadro, padrao, codigo), paralelo);
			var incidentes = CompletableFuture
					.supplyAsync(() -> consultas.listarIncidentes(comIncidentes, padrao), paralelo);
			var recursos = CompletableFuture.supplyAsync(() -> consultas.listarRecursos(todos, padrao), paralelo);

			// O cartão com o número digitado vem primeiro; os demais mantêm a ordem.
			var numeroExato = Comparator.<Cartao, Boolean>comparing(
					cartao -> codigo.isPresent() && cartao.numero() == codigo.get().numero()).reversed();
			var resultados = new ArrayList<Resultado>();
			cartoes.join().stream().sorted(numeroExato).forEach(c -> resultados.add(converter(c, nomes)));
			incidentes.join().forEach(i -> resultados.add(converter(i, nomes)));
			recursos.join().forEach(r -> resultados.add(converter(r)));
			resultados.addAll(listarSites(sites, texto));
			return new Resposta(resultados);
		}
	}

	private static List<UUID> filtrarSites(List<Acesso> sites, Permissao permissao) {
		return sites.stream().filter(site -> site.permissoes().contains(permissao)).map(Acesso::siteId).toList();
	}

	/** Pelo nome, sem ir ao banco: os sites já vieram com os acessos. */
	private static List<Resultado> listarSites(List<Acesso> sites, String texto) {
		var trecho = texto.toLowerCase(Locale.ROOT);
		return sites.stream()
				.filter(site -> site.nome().toLowerCase(Locale.ROOT).contains(trecho))
				.limit(4)
				.map(site -> new Resultado("site", site.nome(), "site", "/?site=" + site.siteId()))
				.toList();
	}

	private static Resultado converter(Cartao cartao, Map<UUID, String> nomes) {
		return new Resultado("card", cartao.titulo(),
				nomes.get(cartao.siteId()) + " · " + cartao.prefixo() + "-" + cartao.numero(),
				"/quadro?site=" + cartao.siteId() + "&cartao=" + cartao.id());
	}

	private static Resultado converter(Incidente incidente, Map<UUID, String> nomes) {
		var codigo = "INC-" + incidente.id().toString().substring(0, 4).toUpperCase(Locale.ROOT);
		var situacao = switch (incidente.situacao()) {
			case "resolved" -> "resolvido";
			case "acknowledged" -> "visto";
			default -> "aberto";
		};
		return new Resultado("incident", incidente.titulo(),
				nomes.get(incidente.siteId()) + " · " + codigo + " · " + situacao, "/incidentes/" + incidente.id());
	}

	private static Resultado converter(Recurso recurso) {
		return new Resultado("resource", recurso.nome(), TipoDeRecurso.nomear(recurso.tipo()),
				"/recursos/" + recurso.id());
	}

	/** Em inglês porque são os nomes do JSON do Node, que o front já lê. */
	record Resposta(List<Resultado> results) {
	}

	record Resultado(String type, String title, String subtitle, String href) {
	}

}
