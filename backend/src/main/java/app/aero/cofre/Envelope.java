package app.aero.cofre;

/**
 * Um segredo cifrado, como fica na coluna jsonb. Os nomes são os que o Node grava ({@code packages/crypto}):
 * {@code wrappedKey} é a chave do segredo, cifrada pela chave mestra, e {@code data} é o segredo, cifrado por ela.
 */
public record Envelope(int v, String wrappedKey, String data) {
}
