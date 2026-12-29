package app.aero.sites;

import static app.aero.sites.Permissao.COMENTAR_INCIDENTES;
import static app.aero.sites.Permissao.EDITAR_CARTOES;
import static app.aero.sites.Permissao.GERENCIAR_INCIDENTES;
import static app.aero.sites.Permissao.MOVER_CARTOES;
import static app.aero.sites.Permissao.PERGUNTAR_AO_CLAUDE;
import static app.aero.sites.Permissao.RECEBER_AVISOS;
import static app.aero.sites.Permissao.VER_ATIVIDADE;
import static app.aero.sites.Permissao.VER_CODIGO;
import static app.aero.sites.Permissao.VER_INCIDENTES;
import static app.aero.sites.Permissao.VER_LOGS;
import static app.aero.sites.Permissao.VER_METRICAS;
import static app.aero.sites.Permissao.VER_QUADRO;
import static app.aero.sites.Permissao.VER_SITE;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonValue;

/** Papel de uma pessoa num site. Cada um tem tudo do anterior e mais um pouco. */
public enum Papel {

	OBSERVADOR("viewer", List.of(VER_SITE, VER_METRICAS, VER_INCIDENTES, RECEBER_AVISOS, COMENTAR_INCIDENTES,
			VER_ATIVIDADE)),
	OPERADOR("operator", somar(OBSERVADOR, GERENCIAR_INCIDENTES, PERGUNTAR_AO_CLAUDE, VER_QUADRO)),
	/** Deploy e nomes de variáveis ficam de fora por serem sensíveis: só com concessão à parte. */
	DESENVOLVEDOR("developer", somar(OPERADOR, EDITAR_CARTOES, MOVER_CARTOES, VER_CODIGO, VER_LOGS)),
	DONO("owner", List.of(Permissao.values()));

	private final String codigo;

	private final Set<Permissao> permissoes;

	/** A ordem das listas é a do Node e vai na resposta: por isso LinkedHashSet, e não EnumSet. */
	Papel(String codigo, List<Permissao> permissoes) {
		this.codigo = codigo;
		this.permissoes = Collections.unmodifiableSet(new LinkedHashSet<>(permissoes));
	}

	/** É o código que vai no JSON e no banco, nunca o nome da constante. */
	@JsonValue
	public String obterCodigo() {
		return codigo;
	}

	/** O papel gravado no banco, cujo tipo só aceita estes códigos. */
	public static Papel buscarPorCodigo(String codigo) {
		return Arrays.stream(values()).filter(papel -> papel.codigo.equals(codigo)).findFirst().orElseThrow();
	}

	/** Só leitura: a lista do papel não muda em tempo de execução. */
	public Set<Permissao> obterPermissoes() {
		return permissoes;
	}

	private static List<Permissao> somar(Papel base, Permissao... extras) {
		var soma = new ArrayList<>(base.permissoes);
		Collections.addAll(soma, extras);
		return soma;
	}

}
