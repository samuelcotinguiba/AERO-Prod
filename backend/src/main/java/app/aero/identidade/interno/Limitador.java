package app.aero.identidade.interno;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.OptionalLong;

/** Conta pedidos por chave em janelas de um minuto, em memória: vale para um processo só, como no Node. */
class Limitador {

	private static final long JANELA_MS = 60_000;

	private final int limite;

	private final Map<String, Janela> janelas;

	Limitador(int limite, int maximoDeChaves) {
		this.limite = limite;
		// Acima do máximo, sai a chave mais antiga: o mapa não cresce sem fim.
		this.janelas = new LinkedHashMap<>() {
			@Override
			protected boolean removeEldestEntry(Map.Entry<String, Janela> maisAntiga) {
				return size() > maximoDeChaves;
			}
		};
	}

	/** Conta um pedido. Vazio se ele passa; senão, quantos segundos faltam para a janela virar. */
	synchronized OptionalLong contarPedido(String chave, long agoraMs) {
		var janela = janelas.get(chave);
		if (janela == null || agoraMs - janela.inicioMs >= JANELA_MS) {
			janela = new Janela(agoraMs);
			janelas.put(chave, janela);
		}
		if (++janela.pedidos <= limite) {
			return OptionalLong.empty();
		}
		return OptionalLong.of(Math.max(1, Math.ceilDiv(janela.inicioMs + JANELA_MS - agoraMs, 1000)));
	}

	private static final class Janela {

		private final long inicioMs;

		private int pedidos;

		private Janela(long inicioMs) {
			this.inicioMs = inicioMs;
		}

	}

}
