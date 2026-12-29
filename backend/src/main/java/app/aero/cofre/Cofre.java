package app.aero.cofre;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * Cifra credenciais no formato do Node ({@code packages/crypto}): cada segredo tem a própria chave, que vai no envelope
 * cifrada pela chave mestra. AES-256-GCM nas duas camadas, então mudar um byte impede a abertura.
 */
public class Cofre {

	private static final String ALGORITMO = "AES/GCM/NoPadding";

	private static final int BYTES_DA_CHAVE = 32;

	private static final int BYTES_DO_IV = 12;

	private static final int BYTES_DA_ETIQUETA = 16;

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private final SecureRandom sorteio = new SecureRandom();

	private final List<SecretKey> chavesMestras;

	/** Chaves mestras de 32 bytes: a primeira lacra, e todas são tentadas para abrir, o que permite trocar de chave. */
	public Cofre(List<byte[]> chaves) {
		if (chaves.isEmpty() || chaves.stream().anyMatch(chave -> chave.length != BYTES_DA_CHAVE)) {
			throw new IllegalArgumentException("O cofre precisa de ao menos uma chave mestra de 32 bytes");
		}
		this.chavesMestras = chaves.stream().<SecretKey>map(chave -> new SecretKeySpec(chave, "AES")).toList();
	}

	/** O segredo vira JSON e é cifrado. O contexto é obrigatório: veja {@link ContextoDoSegredo}. */
	public Envelope lacrar(Object segredo, String contexto) {
		Objects.requireNonNull(contexto, "Informe o contexto do segredo");
		var conteudo = escreverJson(segredo);
		var bytes = new byte[BYTES_DA_CHAVE];
		sorteio.nextBytes(bytes);
		var chaveDoSegredo = new SecretKeySpec(bytes, "AES");
		return new Envelope(2, cifrar(chavesMestras.getFirst(), bytes, contexto),
				cifrar(chaveDoSegredo, conteudo, contexto));
	}

	/** O segredo do envelope. Falha se o contexto ou a chave não forem os de quando ele foi lacrado. */
	public <T> T abrir(Envelope envelope, String contexto, Class<T> tipo) {
		if (envelope == null || envelope.wrappedKey() == null || envelope.data() == null
				|| (envelope.v() != 1 && envelope.v() != 2)) {
			throw new IllegalArgumentException("Isto não é um envelope cifrado");
		}
		if (envelope.v() == 2 && contexto == null) {
			throw new IllegalArgumentException("Este envelope é amarrado a um contexto; informe qual");
		}
		// Os envelopes antigos (v1) foram lacrados sem contexto.
		var amarra = envelope.v() == 2 ? contexto : null;
		for (var chaveMestra : chavesMestras) {
			var chaveDoSegredo = decifrar(chaveMestra, envelope.wrappedKey(), amarra);
			if (chaveDoSegredo.isPresent()) {
				var conteudo = decifrar(new SecretKeySpec(chaveDoSegredo.get(), "AES"), envelope.data(), amarra)
					.orElseThrow(Cofre::recusar);
				return lerJson(conteudo, tipo);
			}
		}
		throw recusar();
	}

	/** Devolve iv.etiqueta.cifrado, em Base64. */
	private String cifrar(SecretKey chave, byte[] conteudo, String contexto) {
		var iv = new byte[BYTES_DO_IV];
		sorteio.nextBytes(iv);
		try {
			// O Java junta a etiqueta no fim do cifrado; o Node as guarda separadas.
			var saida = preparar(Cipher.ENCRYPT_MODE, chave, iv, contexto).doFinal(conteudo);
			var corte = saida.length - BYTES_DA_ETIQUETA;
			var base64 = Base64.getEncoder();
			return base64.encodeToString(iv) + "." + base64.encodeToString(Arrays.copyOfRange(saida, corte, saida.length))
					+ "." + base64.encodeToString(Arrays.copyOf(saida, corte));
		}
		catch (GeneralSecurityException impossivel) {
			throw new IllegalStateException(impossivel);
		}
	}

	/** Vazio se o texto estiver mal formado, ou se a chave, o contexto ou algum byte não conferirem. */
	private static Optional<byte[]> decifrar(SecretKey chave, String lacrado, String contexto) {
		var partes = lacrado.split("\\.", -1);
		if (partes.length != 3) {
			return Optional.empty();
		}
		try {
			var base64 = Base64.getDecoder();
			var iv = base64.decode(partes[0]);
			var etiqueta = base64.decode(partes[1]);
			var cifrado = base64.decode(partes[2]);
			// O GCM aceitaria uma etiqueta mais curta, bem mais fácil de forjar.
			if (iv.length != BYTES_DO_IV || etiqueta.length != BYTES_DA_ETIQUETA) {
				return Optional.empty();
			}
			var entrada = Arrays.copyOf(cifrado, cifrado.length + etiqueta.length);
			System.arraycopy(etiqueta, 0, entrada, cifrado.length, etiqueta.length);
			return Optional.of(preparar(Cipher.DECRYPT_MODE, chave, iv, contexto).doFinal(entrada));
		}
		catch (IllegalArgumentException | AEADBadTagException naoConfere) {
			return Optional.empty();
		}
		catch (GeneralSecurityException impossivel) {
			throw new IllegalStateException(impossivel);
		}
	}

	private static Cipher preparar(int modo, SecretKey chave, byte[] iv, String contexto)
			throws GeneralSecurityException {
		var cifra = Cipher.getInstance(ALGORITMO);
		cifra.init(modo, chave, new GCMParameterSpec(BYTES_DA_ETIQUETA * 8, iv));
		if (contexto != null) {
			cifra.updateAAD(contexto.getBytes(StandardCharsets.UTF_8));
		}
		return cifra;
	}

	private static byte[] escreverJson(Object segredo) {
		try {
			return JSON.writeValueAsBytes(segredo);
		}
		catch (JacksonException erro) {
			// Sem a causa, como em lerJson: a mensagem do Jackson pode citar o valor.
			throw new IllegalStateException("O segredo não pôde virar JSON");
		}
	}

	private static <T> T lerJson(byte[] conteudo, Class<T> tipo) {
		try {
			return JSON.readValue(conteudo, tipo);
		}
		catch (JacksonException erro) {
			// Sem a causa: a mensagem do Jackson cita o valor lido, e o segredo iria parar no log.
			throw new IllegalStateException("O segredo aberto não tem o formato " + tipo.getSimpleName());
		}
	}

	private static IllegalStateException recusar() {
		return new IllegalStateException("O envelope não abre com as chaves mestras configuradas e este contexto");
	}

}
