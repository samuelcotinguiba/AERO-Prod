package app.aero.relatorios.interno;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import app.aero.relatorios.interno.TextoDeBusca.CodigoDeCartao;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * As consultas da busca, iguais às do Node. Cada uma recebe só os sites em que a pessoa pode ver aquele tipo, e sem
 * nenhum não vai ao banco: um in () vazio é erro de SQL.
 */
@Repository
class BuscaConsultas {

	private final JdbcClient jdbc;

	BuscaConsultas(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	/** Pelo título ou pelo código digitado, também com um prefixo que o quadro já teve. */
	List<Cartao> listarCartoes(List<UUID> sites, String padrao, Optional<CodigoDeCartao> codigo) {
		if (sites.isEmpty()) {
			return List.of();
		}
		// O operador ? do jsonb seria lido pelo JDBC como parâmetro: por isso jsonb_exists.
		var peloCodigo = codigo.isPresent()
				? "or (c.number = :numero and (b.prefix = :prefixo or jsonb_exists(b.prefix_history, :prefixo)))"
				: "";
		var consulta = jdbc.sql("""
				select c.id, c.number, c.title, b.prefix, b.site_id
				from cards c
				join boards b on b.id = c.board_id
				where b.site_id in (:sites) and c.archived_at is null and (c.title ilike :padrao %s)
				order by c.updated_at desc
				limit 6
				""".formatted(peloCodigo))
				.param("sites", sites)
				.param("padrao", padrao);
		if (codigo.isPresent()) {
			consulta = consulta.param("numero", codigo.get().numero()).param("prefixo", codigo.get().prefixo());
		}
		return consulta
				.query((linha, i) -> new Cartao(linha.getObject("id", UUID.class), linha.getInt("number"),
						linha.getString("title"), linha.getString("prefix"), linha.getObject("site_id", UUID.class)))
				.list();
	}

	/** Só os abertos nos últimos 90 dias. */
	List<Incidente> listarIncidentes(List<UUID> sites, String padrao) {
		if (sites.isEmpty()) {
			return List.of();
		}
		return jdbc.sql("""
				select id, title, status, site_id
				from incidents
				where site_id in (:sites) and opened_at >= now() - interval '90 days' and title ilike :padrao
				order by opened_at desc
				limit 5
				""")
				.param("sites", sites)
				.param("padrao", padrao)
				.query((linha, i) -> new Incidente(linha.getObject("id", UUID.class), linha.getString("title"),
						linha.getString("status"), linha.getObject("site_id", UUID.class)))
				.list();
	}

	/** Um recurso ligado a mais de um site aparece uma vez. Sem ordem definida, como no Node. */
	List<Recurso> listarRecursos(List<UUID> sites, String padrao) {
		if (sites.isEmpty()) {
			return List.of();
		}
		return jdbc.sql("""
				select distinct r.id, r.name, r.kind
				from site_resources sr
				join resources r on r.id = sr.resource_id
				where sr.site_id in (:sites) and r.name ilike :padrao
				limit 5
				""")
				.param("sites", sites)
				.param("padrao", padrao)
				.query((linha, i) -> new Recurso(linha.getObject("id", UUID.class), linha.getString("name"),
						linha.getString("kind")))
				.list();
	}

	record Cartao(UUID id, int numero, String titulo, String prefixo, UUID siteId) {
	}

	record Incidente(UUID id, String titulo, String situacao, UUID siteId) {
	}

	record Recurso(UUID id, String nome, String tipo) {
	}

}
