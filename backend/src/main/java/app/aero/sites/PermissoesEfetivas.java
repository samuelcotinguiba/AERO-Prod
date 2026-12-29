package app.aero.sites;

import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/** O que uma pessoa pode fazer num site: o papel, ajustado pelas concessões e revogações. */
public final class PermissoesEfetivas {

	private PermissoesEfetivas() {
	}

	/** A ordem vai na resposta e é a mesma do Node: primeiro as do papel, depois as concedidas. */
	public static Set<Permissao> calcular(Papel papel, Collection<Permissao> concessoes,
			Collection<Permissao> revogacoes) {
		var efetivas = new LinkedHashSet<>(papel.obterPermissoes());
		for (var concedida : concessoes) {
			// Editar e excluir o site só vem do papel.
			if (concedida != Permissao.GERENCIAR_SITE) {
				efetivas.add(concedida);
			}
		}
		efetivas.removeAll(revogacoes);
		// Sem ver o site, nada funciona.
		if (!efetivas.contains(Permissao.VER_SITE)) {
			return Set.of();
		}
		return Collections.unmodifiableSet(efetivas);
	}

}
