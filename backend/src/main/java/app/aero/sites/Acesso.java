package app.aero.sites;

import java.util.Set;
import java.util.UUID;

/** Um site que a pessoa pode ver e o que ela pode fazer nele. */
public record Acesso(UUID siteId, String nome, String slug, String url, String organizacaoId,
		boolean donoDaOrganizacao, Set<Permissao> permissoes) {
}
