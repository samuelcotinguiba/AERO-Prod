package app.aero.identidade;

/** Quem está logado. É o que os outros módulos enxergam da sessão. */
public record Pessoa(String id, String nome, String email, boolean emailConfirmado) {
}
