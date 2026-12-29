CREATE TABLE "doc_snippets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"url" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"snippet" text NOT NULL,
	"snippet_hash" text NOT NULL,
	"query" text DEFAULT '' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"plan" text NOT NULL,
	"topic" text NOT NULL,
	"fact" text NOT NULL,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "doc_snippets_url_snippet_hash_index" ON "doc_snippets" USING btree ("url","snippet_hash");--> statement-breakpoint
CREATE INDEX "doc_snippets_provider_expires_at_index" ON "doc_snippets" USING btree ("provider","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_facts_provider_plan_topic_index" ON "provider_facts" USING btree ("provider","plan","topic");--> statement-breakpoint
-- Provider facts, each checked on the official page in source_url on 2026-12-06 (docs/claude-integration.md §1).
INSERT INTO "provider_facts" ("provider", "plan", "topic", "fact", "source_url", "checked_at") VALUES
('render', 'free', 'spin_down', 'Serviço web grátis dorme depois de 15 minutos sem receber tráfego de entrada; acordar leva cerca de 1 minuto (a primeira requisição espera).', 'https://render.com/docs/free', '2026-12-06T00:00:00Z'),
('render', 'free', 'instance_hours', '750 horas de instância grátis por workspace a cada mês do calendário, sem acumular para o mês seguinte.', 'https://render.com/docs/free', '2026-12-06T00:00:00Z'),
('render', 'free', 'postgres_expiry', 'Render Postgres grátis expira 30 dias depois de criado; depois há 14 dias de carência e então é apagado. Armazenamento fixo de 1 GB.', 'https://render.com/docs/free', '2026-12-06T00:00:00Z'),
('supabase', 'free', 'pause', 'Projeto do plano grátis é pausado depois de 1 semana sem atividade.', 'https://supabase.com/pricing', '2026-12-06T00:00:00Z'),
('supabase', 'free', 'projects', 'Limite de 2 projetos ativos no plano grátis.', 'https://supabase.com/pricing', '2026-12-06T00:00:00Z'),
('supabase', 'free', 'database_size', 'Cota de 500 MB de tamanho de banco por projeto (passar dela leva à restrição de uso justo, com respostas HTTP 402). O banco só fica somente leitura quando o disco fixo de 2 GB chega a 95% de uso; a cota de 500 MB não dispara isso.', 'https://supabase.com/docs/guides/platform/database-size', '2026-12-06T00:00:00Z'),
('cloudflare', 'free', 'r2_free_tier', 'R2 (classe Standard), grátis por mês: 10 GB-mês de armazenamento, 1 milhão de operações Classe A e 10 milhões de Classe B. Sem cobrança de saída (egress) em nenhuma classe.', 'https://developers.cloudflare.com/r2/pricing/', '2026-12-06T00:00:00Z'),
('aws', 'any', 'cost_explorer_price', 'Cada requisição à API do Cost Explorer (visão de faturamento principal) custa US$ 0,01.', 'https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/', '2026-12-06T00:00:00Z'),
('mongodb-atlas', 'free', 'storage', 'Cluster grátis do Atlas (antigo M0): 0,5 GB de dados. O Atlas pode pausar clusters grátis depois de 30 dias sem nenhuma conexão.', 'https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/', '2026-12-06T00:00:00Z')
ON CONFLICT DO NOTHING;
