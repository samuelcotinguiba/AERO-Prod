package app.aero.sites.interno;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import app.aero.identidade.Pessoa;
import app.aero.sites.Acesso;
import app.aero.sites.Acessos;
import app.aero.sites.Permissao;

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
		var sites = acessos.listarPorPessoa(pessoa.id()).stream().map(Site::converter).toList();
		return new Resposta(pessoa.id(), pessoa.nome(), sites);
	}

	/** Em inglês porque são os nomes do JSON do Node, que o front já lê. */
	record Resposta(String userId, String name, List<Site> sites) {
	}

	record Site(UUID siteId, String name, String slug, String url, String organizationId, boolean isOrgOwner,
			Set<Permissao> permissions) {

		static Site converter(Acesso acesso) {
			return new Site(acesso.siteId(), acesso.nome(), acesso.slug(), acesso.url(), acesso.organizacaoId(),
					acesso.donoDaOrganizacao(), acesso.permissoes());
		}

	}

}
