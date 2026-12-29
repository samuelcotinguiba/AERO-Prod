package app.aero.sites;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Quem vê quais sites. Lê o banco a cada chamada, sem cache: quem altera os acessos é o Node, que não teria como limpar
 * um cache daqui, e uma pessoa removida continuaria entrando.
 */
@Repository
public class Acessos {

	private final JdbcClient jdbc;

	public Acessos(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	/** Os sites que a pessoa pode ver, em ordem de nome. */
	public List<Acesso> listarPorPessoa(String pessoaId) {
		// A collation ICU ordena como o localeCompare("pt-BR") do Node.
		return jdbc.sql("""
				with minhas_organizacoes as (
					select organization_id from member where user_id = :pessoa and role = 'owner'
				)
				select s.id, s.name, s.slug, s.url, s.organization_id,
					s.organization_id in (select organization_id from minhas_organizacoes) as dono,
					m.role,
					array(select jsonb_array_elements_text(m.grants)) as concessoes,
					array(select jsonb_array_elements_text(m.revokes)) as revogacoes
				from sites s
				left join site_members m on m.site_id = s.id and m.user_id = :pessoa
				where s.organization_id in (select organization_id from minhas_organizacoes) or m.id is not null
				order by s.name collate "pt-BR-x-icu"
				""")
				.param("pessoa", pessoaId)
				.query((linha, numero) -> lerAcesso(linha))
				.list()
				.stream()
				.filter(acesso -> acesso.permissoes().contains(Permissao.VER_SITE))
				.toList();
	}

	private static Acesso lerAcesso(ResultSet linha) throws SQLException {
		var dono = linha.getBoolean("dono");
		// Quem é dono da organização pode tudo, mesmo com revogação no site.
		var permissoes = dono ? Papel.OWNER.obterPermissoes()
				: PermissoesEfetivas.calcular(Papel.buscarPorCodigo(linha.getString("role")),
						lerPermissoes(linha.getArray("concessoes")), lerPermissoes(linha.getArray("revogacoes")));
		return new Acesso(linha.getObject("id", UUID.class), linha.getString("name"), linha.getString("slug"),
				linha.getString("url"), linha.getString("organization_id"), dono, permissoes);
	}

	/** Código que o enum não conhece é ignorado: não há o que liberar nem o que retirar. */
	private static List<Permissao> lerPermissoes(Array codigos) throws SQLException {
		return Arrays.stream((String[]) codigos.getArray())
				.map(Permissao::buscarPorCodigo)
				.flatMap(Optional::stream)
				.toList();
	}

}
