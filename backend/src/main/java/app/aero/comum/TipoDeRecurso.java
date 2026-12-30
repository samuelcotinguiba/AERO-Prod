package app.aero.comum;

import static java.util.Map.entry;

import java.util.Map;

/** Como cada tipo de recurso aparece na tela, como no Node ({@code KIND_PT} em {@code apps/api/src/cloud-view.ts}). */
public class TipoDeRecurso {

	private static final Map<String, String> NOMES = Map.ofEntries(
			entry("ec2.instance", "EC2"),
			entry("rds.instance", "RDS"),
			entry("lambda.function", "Lambda"),
			entry("elb.alb", "ALB"),
			entry("elb.nlb", "NLB"),
			entry("http.endpoint", "endereço HTTP"),
			entry("cloudflare.zone", "zona"),
			entry("cloudflare.r2_bucket", "bucket R2"),
			entry("supabase.project", "projeto"),
			entry("render.web_service", "web service"),
			entry("render.static_site", "site estático"),
			entry("render.private_service", "serviço privado"),
			entry("render.background_worker", "worker"),
			entry("render.cron_job", "cron job"),
			entry("oci.instance", "instância"),
			entry("oci.boot_volume", "boot volume"),
			entry("oci.volume", "volume"),
			entry("oci.bucket", "bucket"),
			entry("oci.free_tier", "Always Free"),
			entry("azure.vm", "VM"),
			entry("azure.webapp", "app web"),
			entry("azure.function", "função"),
			entry("atlas.cluster", "cluster"));

	/** Um tipo desconhecido aparece como veio do banco. */
	public static String nomear(String tipo) {
		return NOMES.getOrDefault(tipo, tipo);
	}

}
