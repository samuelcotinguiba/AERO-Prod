-- Azure and MongoDB Atlas facts, checked on the official pages on 2026-12-28 (Parte 5).
INSERT INTO "provider_facts" ("provider", "plan", "topic", "fact", "source_url", "checked_at") VALUES
('azure', 'all', 'vm_stopped_billing', 'VM no estado Stopped (parada, mas ainda alocada) continua sendo cobrada; no estado Deallocated não há cobrança de computação, mas discos e rede continuam custando.', 'https://learn.microsoft.com/en-us/azure/virtual-machines/states-billing', '2026-12-28T00:00:00Z'),
('mongodb-atlas', 'free', 'connections', 'Cluster Free do Atlas aceita no máximo 500 conexões, 100 operações por segundo e 10 GB de entrada e 10 GB de saída em 7 dias corridos.', 'https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/', '2026-12-28T00:00:00Z'),
('mongodb-atlas', 'all', 'service_account_secret', 'O segredo de uma conta de serviço do Atlas vence no prazo escolhido na criação, de 8 horas a 365 dias.', 'https://www.mongodb.com/docs/atlas/tutorial/rotate-service-account-secrets/', '2026-12-28T00:00:00Z')
ON CONFLICT DO NOTHING;
