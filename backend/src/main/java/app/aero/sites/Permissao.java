package app.aero.sites;

import java.util.Arrays;
import java.util.Optional;

import com.fasterxml.jackson.annotation.JsonValue;

/** O que se pode fazer num site. A ordem é a mesma do Node ({@code packages/permissions}). */
public enum Permissao {

	VER_SITE("site.view"),
	VER_METRICAS("metrics.view"),
	VER_INCIDENTES("incidents.view"),
	RECEBER_AVISOS("notifications.receive"),
	COMENTAR_INCIDENTES("incidents.comment"),
	GERENCIAR_INCIDENTES("incidents.manage"),
	PERGUNTAR_AO_CLAUDE("claude.ask"),
	APROVAR_ACOES("claude.approve"),
	VER_CUSTOS("costs.view"),
	VER_QUADRO("board.view"),
	EDITAR_CARTOES("board.edit"),
	MOVER_CARTOES("board.move"),
	GERENCIAR_QUADRO("board.manage"),
	VER_CODIGO("code.view"),
	DISPARAR_DEPLOY("deploy.trigger"),
	VER_LOGS("logs.view"),
	VER_VARIAVEIS("env.view"),
	VER_ATIVIDADE("activity.view"),
	GERENCIAR_INTEGRACOES("integrations.manage"),
	CONVIDAR_PESSOAS("members.invite"),
	GERENCIAR_SITE("site.manage");

	private final String codigo;

	Permissao(String codigo) {
		this.codigo = codigo;
	}

	/** É o código que vai no JSON e no banco, nunca o nome da constante. */
	@JsonValue
	public String obterCodigo() {
		return codigo;
	}

	/** Vazio se o código não existir. */
	public static Optional<Permissao> buscarPorCodigo(String codigo) {
		return Arrays.stream(values()).filter(permissao -> permissao.codigo.equals(codigo)).findFirst();
	}

}
