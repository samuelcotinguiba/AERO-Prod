ALTER TYPE "public"."provider" ADD VALUE 'oracle';--> statement-breakpoint
-- Oracle Cloud facts, checked on the official page on 2026-12-06 (Always Free resources).
INSERT INTO "provider_facts" ("provider", "plan", "topic", "fact", "source_url", "checked_at") VALUES
('oracle', 'free', 'always_free_compute', 'Always Free: Ampere A1 com 1.500 OCPU-horas e 9.000 GB-horas por mês (equivale a 2 OCPUs e 12 GB de memória no total) e até 2 VMs VM.Standard.E2.1.Micro com 1 GB cada.', 'https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm', '2026-12-06T00:00:00Z'),
('oracle', 'free', 'home_region', 'Os recursos Always Free só são gratuitos na região de origem (home region) da tenancy, e as instâncias Always Free precisam ser criadas nela.', 'https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm', '2026-12-06T00:00:00Z'),
('oracle', 'free', 'idle_reclamation', 'Instâncias Always Free ociosas podem ser recuperadas pela Oracle: em 7 dias, CPU no percentil 95 abaixo de 20%, rede abaixo de 20% e, nas A1, memória abaixo de 20%.', 'https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm', '2026-12-06T00:00:00Z'),
('oracle', 'free', 'monitoring', 'Monitoring incluído no Always Free: 500 milhões de pontos de ingestão e 1 bilhão de pontos de consulta.', 'https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm', '2026-12-06T00:00:00Z')
ON CONFLICT DO NOTHING;
