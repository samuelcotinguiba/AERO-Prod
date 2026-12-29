package app.aero.cofre.interno;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;

import app.aero.cofre.Cofre;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Monta o cofre com as chaves do ambiente. Uma chave ruim impede o backend de subir, como no Node. */
@Configuration(proxyBeanMethods = false)
class CofreConfig {

	private static final int BYTES_DA_CHAVE = 32;

	private static final int MINIMO_DE_BYTES_DISTINTOS = 16;

	@Bean
	Cofre cofre(@Value("${aero.master-key}") String atual, @Value("${aero.master-key-anterior}") String anterior) {
		var chaves = new ArrayList<byte[]>(List.of(decodificarChave("MASTER_KEY", atual)));
		if (!anterior.isBlank()) {
			var chaveAnterior = decodificarChave("MASTER_KEY_PREVIOUS", anterior);
			if (MessageDigest.isEqual(chaveAnterior, chaves.getFirst())) {
				throw new IllegalStateException("MASTER_KEY_PREVIOUS é igual à MASTER_KEY");
			}
			chaves.add(chaveAnterior);
		}
		return new Cofre(chaves);
	}

	/** Os erros dizem o nome da variável e nunca o valor. */
	private static byte[] decodificarChave(String nome, String valor) {
		if (valor.isBlank()) {
			throw new IllegalStateException(nome + " está vazia");
		}
		byte[] chave;
		try {
			// O Node também aceita o Base64 de URL, com "-" e "_".
			chave = Base64.getDecoder().decode(valor.strip().replace('-', '+').replace('_', '/'));
		}
		catch (IllegalArgumentException invalido) {
			throw new IllegalStateException(nome + " não está em Base64");
		}
		if (chave.length != BYTES_DA_CHAVE) {
			throw new IllegalStateException(nome + " precisa ter 32 bytes em Base64, e tem " + chave.length);
		}
		var distintos = new HashSet<Byte>();
		for (byte um : chave) {
			distintos.add(um);
		}
		// Chave digitada à mão ("aaaa…") ou zerada não foi sorteada.
		if (distintos.size() < MINIMO_DE_BYTES_DISTINTOS) {
			throw new IllegalStateException(nome + " não parece aleatória; gere com: openssl rand -base64 32");
		}
		return chave;
	}

}
