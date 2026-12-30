package app.aero.relatorios.interno;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Set;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** O que o resumo do menu lê do banco, além dos sites. */
@Repository
class ResumoConsultas {

	private static final String ORGANIZACAO_DA_PESSOA = """
			select o.name from member m
			join organization o on o.id = m.organization_id
			where m.user_id = :pessoa and m.role = 'owner'
			order by m.created_at, o.id
			limit 1""";

	/** As integrações só contam nas organizações em que a pessoa é dona; a coleta, em todas as que ela vê. */
	private static final String NUMEROS_DAS_ORGANIZACOES = """
			(select count(*) from integrations
				where organization_id in (:organizacoes)
					and organization_id in (select organization_id from member where user_id = :pessoa and role = 'owner')
			) as integracoes,
			greatest(
				(select max(last_sync_at) from integrations where organization_id in (:organizacoes)),
				(select max(last_check_at) from resources where organization_id in (:organizacoes))
			) as ultima_coleta""";

	private final JdbcClient jdbc;

	ResumoConsultas(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	/** Numa ida só ao banco. As organizações são as dos sites que a pessoa vê. */
	Dados buscarDados(String pessoaId, Set<String> organizacoes) {
		// Sem sites, os números ficam de fora: um in () vazio é erro de SQL.
		var numeros = organizacoes.isEmpty()
				? "0 as integracoes, null::timestamptz as ultima_coleta"
				: NUMEROS_DAS_ORGANIZACOES;
		var consulta = jdbc.sql("select (" + ORGANIZACAO_DA_PESSOA + ") as organizacao, " + numeros)
				.param("pessoa", pessoaId);
		if (!organizacoes.isEmpty()) {
			consulta = consulta.param("organizacoes", organizacoes);
		}
		return consulta.query((linha, numero) -> lerDados(linha)).single();
	}

	private static Dados lerDados(ResultSet linha) throws SQLException {
		var coleta = linha.getObject("ultima_coleta", OffsetDateTime.class);
		return new Dados(linha.getString("organizacao"), linha.getInt("integracoes"),
				coleta == null ? null : coleta.toInstant());
	}

	/** {@code organizacao} e {@code ultimaColeta} são null quando não há. */
	record Dados(String organizacao, int integracoes, Instant ultimaColeta) {
	}

}
