package app.aero.sites;

import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonProperty;

/** Um site que a pessoa pode ver e o que ela pode fazer nele. No JSON, os nomes são os do Node. */
public record Acesso(UUID siteId, @JsonProperty("name") String nome, String slug, String url,
		@JsonProperty("organizationId") String organizacaoId, @JsonProperty("isOrgOwner") boolean donoDaOrganizacao,
		@JsonProperty("permissions") Set<Permissao> permissoes) {
}
