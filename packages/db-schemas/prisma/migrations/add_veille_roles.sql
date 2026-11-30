-- Information watch roles: VEILLE_MANAGER (configures sources and watchlists, triages)
-- and VEILLE_ANALYST (triages). Idempotent. ALTER TYPE ... ADD VALUE cannot run inside a
-- transaction block: run this file with psql without --single-transaction.
--   docker exec -i <pg> psql -U aris -d aris < add_veille_roles.sql

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'VEILLE_MANAGER';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'VEILLE_ANALYST';

INSERT INTO governance.roles (id, code, name, description, level, color, icon, is_system, is_active, sort_order, created_at, updated_at)
SELECT v.id::uuid, v.code, v.name::jsonb, v.description::jsonb, 'continental', v.color, v.icon, true, true, v.sort_order, now(), now()
FROM (VALUES
  ('20000000-0000-4000-a000-000000000024', 'VEILLE_MANAGER',
   '{"en": "Watch Manager", "fr": "Gestionnaire de veille", "pt": "Gestor de vigilância", "es": "Gestor de vigilancia", "ar": "مدير الرصد"}',
   '{"en": "Runs the information watch: configures sources and watchlists, triages and integrates signals", "fr": "Pilote la veille : configure les sources et les listes de veille, trie et intègre les signaux", "pt": "Gere a vigilância: configura fontes e listas de vigilância, faz a triagem e integra os sinais", "es": "Dirige la vigilancia: configura fuentes y listas de vigilancia, revisa e integra las señales", "ar": "يدير الرصد الإعلامي: يضبط المصادر وقوائم الرصد ويفرز الإشارات ويدمجها"}',
   '#65a30d', 'Radar', 23),
  ('20000000-0000-4000-a000-000000000025', 'VEILLE_ANALYST',
   '{"en": "Watch Analyst", "fr": "Analyste de veille", "pt": "Analista de vigilância", "es": "Analista de vigilancia", "ar": "محلل الرصد"}',
   '{"en": "Triages information watch signals (validate, reject, verify) within the scope of their tenant", "fr": "Trie les signaux de veille (valider, rejeter, faire vérifier) dans le périmètre de son entité", "pt": "Faz a triagem dos sinais de vigilância (validar, rejeitar, verificar) no âmbito da sua entidade", "es": "Revisa las señales de vigilancia (validar, rechazar, verificar) en el ámbito de su entidad", "ar": "يفرز إشارات الرصد (اعتماد، رفض، تحقق) ضمن نطاق جهته"}',
   '#84cc16', 'ScanSearch', 24)
) AS v(id, code, name, description, color, icon, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM governance.roles r WHERE r.code = v.code);

-- Same permissions as VEILLE_*_PERMS in seed-roles.ts; the veille service checks the role itself
INSERT INTO governance.role_permissions (id, role_id, permission_id, created_at)
SELECT gen_random_uuid(), r.id, p.id, now()
FROM governance.roles r
JOIN (VALUES
  ('VEILLE_ANALYST', 'dashboard', 'home', 'view'),
  ('VEILLE_ANALYST', 'settings', 'profile', 'view'),
  ('VEILLE_ANALYST', 'settings', 'profile', 'edit'),
  ('VEILLE_MANAGER', 'dashboard', 'home', 'view'),
  ('VEILLE_MANAGER', 'settings', 'profile', 'view'),
  ('VEILLE_MANAGER', 'settings', 'profile', 'edit'),
  ('VEILLE_MANAGER', 'analytics', 'trends', 'view'),
  ('VEILLE_MANAGER', 'reports', 'generate', 'view'),
  ('VEILLE_MANAGER', 'reports', 'history', 'view')
) AS g(code, module, feature, action) ON g.code = r.code
JOIN governance.permissions p ON p.module = g.module AND p.feature = g.feature AND p.action = g.action
WHERE NOT EXISTS (SELECT 1 FROM governance.role_permissions x WHERE x.role_id = r.id AND x.permission_id = p.id);

SELECT r.code, count(rp.id) AS permissions FROM governance.roles r
LEFT JOIN governance.role_permissions rp ON rp.role_id = r.id
WHERE r.code LIKE 'VEILLE_%' GROUP BY r.code;
