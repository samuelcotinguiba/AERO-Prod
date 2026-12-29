package app.aero.cofre;

/**
 * A que cada envelope fica amarrado: copiado para outra linha ou usado para outro fim, ele não abre. Os textos são
 * idênticos aos do {@code secretContext} do Node; uma letra diferente impede a abertura.
 */
public final class ContextoDoSegredo {

	private ContextoDoSegredo() {
	}

	/** A credencial de leitura de uma integração. */
	public static String gerarDeIntegracao(String organizacaoId, String provedor) {
		return "integration:" + organizacaoId + ":" + provedor;
	}

	/** A credencial de escrita, das ações aprovadas: nunca abre como a de leitura, nem o contrário. */
	public static String gerarDeAcao(String organizacaoId, String provedor) {
		return "integration-action:" + organizacaoId + ":" + provedor;
	}

	public static String gerarDeCabecalhosDoUptime(String organizacaoId) {
		return "uptime-headers:" + organizacaoId;
	}

	/** A chave de API do Claude de uma pessoa. */
	public static String gerarDeChaveDeIa(String pessoaId) {
		return "ai-key:" + pessoaId;
	}

	/** O token do Google Agenda de uma pessoa. */
	public static String gerarDeAgenda(String pessoaId) {
		return "calendar:" + pessoaId;
	}

}
