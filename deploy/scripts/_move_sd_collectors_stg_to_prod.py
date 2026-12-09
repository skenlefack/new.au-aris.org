#!/usr/bin/env python3
"""
Move 7 Sudan data collector accounts from staging to prod (2026-12-09).

- Accounts are copied from staging with the same UUID and password hash (users keep their staging
  password), tenant SD, active, same domains. Names come from the list the user supplied.
- Role: DATA_COLLECTOR_NATIONAL (primary role FIELD_AGENT), whatever their staging role was.
- Assigned (public.campaign_assignments, country SD) to every ACTIVE campaign whose target_countries
  lists SD. No validation chain: prod has no Sudan validator yet.
- Idempotent: ON CONFLICT on email / unique keys; aborts if an account already exists on prod with
  another id.

Usage: python -u deploy/scripts/_move_sd_collectors_stg_to_prod.py [--dry-run]
"""
import argparse
import csv
import io
import os
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _import_sd_divisions import client, esc, run  # noqa: E402

STG = ("10.202.101.148", "aris-stg-postgres")
PROD = ("10.202.101.185", "aris-postgres")
COUNTRY = "SD"
# email (as on staging), first name, last name
USERS = [
    ("faizavet152@gmail.com", "Faiza", "Awadelkarim Mohammed Abdalla"),
    ("safavetdiaa@gmail.com", "Safa", "Dayaaldin Hassan Khairalla"),
    ("loliamin@yahoo.com", "Leila", "Mohammed Ebrahim Elamin"),
    ("wigdo75@gmail.com", "Wigdan", "Omer Ahmed Khairi"),
    ("selhewairis@gmail.com", "Samah", "Mohammed Omer"),
    ("khalilamira@gmail.com", "Amira", "Abdelwahab Khalil"),
    ("manaladlan75@gmail.com", "Manal", "Adlan Mohamed Ali"),
]
ROLE, GOV_ROLE = "FIELD_AGENT", "DATA_COLLECTOR_NATIONAL"
EMAILS = ",".join(f"'{u[0]}'" for u in USERS)


def psql(c, pg, sql, path="/tmp/_sd_users.sql"):
    sftp = c.open_sftp()
    with sftp.file(path, "wb") as f:
        f.write(sql.encode("utf-8"))
    sftp.close()
    return run(c, f"docker cp {path} {pg}:{path} && docker exec {pg} psql -U aris -d aris -q -f {path}")


def fetch_staging(c):
    sql = ("COPY (SELECT u.id, lower(u.email), u.password_hash, u.locale, u.mfa_enabled, coalesce(u.mfa_secret,''), "
           "coalesce(u.password_changed_at::text,''), coalesce(u.phone,''), "
           "coalesce((SELECT string_agg(d.code, ' ') FROM governance.user_domains ud "
           "JOIN governance.domains d ON d.id=ud.domain_id WHERE ud.user_id=u.id AND ud.is_active),'') "
           f"FROM public.users u WHERE lower(u.email) IN ({EMAILS})) TO STDOUT WITH CSV;\n")
    code, out = psql(c, STG[1], sql, "/tmp/_sd_users_fetch.sql")
    if code != 0:
        raise SystemExit(out)
    rows = {r[1]: r for r in csv.reader(io.StringIO(out)) if len(r) == 9}
    missing = [u[0] for u in USERS if u[0] not in rows]
    if missing:
        raise SystemExit(f"Not found on staging: {missing}")
    return rows


def generate_sql(stg):
    L = ["SET client_encoding = 'UTF8';", "\\set ON_ERROR_STOP on", "BEGIN;"]
    for email, first, last in USERS:
        uid, _, pwd, locale, mfa, secret, pchanged, phone, domains = stg[email]
        L.append(f"DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.users WHERE lower(email)='{email}' AND id<>'{uid}') "
                 f"THEN RAISE EXCEPTION '{email} already exists on prod with another id'; END IF; END $$;")
        L.append(
            "INSERT INTO public.users (id, tenant_id, email, password_hash, first_name, last_name, phone, role, "
            "mfa_enabled, mfa_secret, locale, is_active, must_change_password, password_changed_at, created_at, updated_at) "
            f"SELECT '{uid}', t.id, '{email}', '{esc(pwd)}', '{esc(first)}', '{esc(last)}', "
            f"{f"'{esc(phone)}'" if phone else 'NULL'}, '{ROLE}', "
            f"{'TRUE' if mfa == 't' else 'FALSE'}, {f"'{esc(secret)}'" if secret else 'NULL'}, '{locale}', TRUE, FALSE, "
            f"{f"'{pchanged}'" if pchanged else 'NULL'}, NOW(), NOW() FROM public.tenants t WHERE t.code='{COUNTRY}' "
            "ON CONFLICT (email) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, first_name=EXCLUDED.first_name, "
            "last_name=EXCLUDED.last_name, role=EXCLUDED.role, is_active=TRUE, updated_at=NOW();")
        for d in domains.split():
            L.append("INSERT INTO governance.user_domains (id, user_id, domain_id, assigned_at, is_active) "
                     f"SELECT gen_random_uuid(), '{uid}', d.id, NOW(), TRUE FROM governance.domains d WHERE d.code='{d}' "
                     "ON CONFLICT (user_id, domain_id) DO UPDATE SET is_active=TRUE;")
        L.append("INSERT INTO governance.user_role_assignments (id, user_id, role_id, source, assigned_at) "
                 f"SELECT gen_random_uuid(), '{uid}', r.id, 'direct', NOW() FROM governance.roles r "
                 f"WHERE r.code='{GOV_ROLE}' AND r.tenant_id IS NULL ON CONFLICT (user_id, role_id) DO NOTHING;")
        L.append("INSERT INTO public.campaign_assignments (id, campaign_id, user_id, country_code, status, "
                 "assigned_at, created_at, updated_at) "
                 f"SELECT gen_random_uuid(), c.id, '{uid}', '{COUNTRY}', 'ASSIGNED', NOW(), NOW(), NOW() "
                 f"FROM public.collection_campaigns c WHERE c.status='ACTIVE' AND c.target_countries ? '{COUNTRY}' "
                 f"AND NOT coalesce(c.excluded_countries, '[]'::jsonb) ? '{COUNTRY}' "
                 "ON CONFLICT (campaign_id, user_id) DO NOTHING;")
    L += ["DO $$ DECLARE n INT; BEGIN",
          "  SELECT count(*) INTO n FROM governance.user_role_assignments a JOIN governance.roles r ON r.id=a.role_id "
          f"JOIN public.users u ON u.id=a.user_id WHERE u.email IN ({EMAILS}) AND r.code='{GOV_ROLE}';",
          f"  IF n <> {len(USERS)} THEN RAISE EXCEPTION 'role assignments: got %', n; END IF;",
          "END $$;", "COMMIT;",
          "SELECT u.email, u.first_name, u.last_name, u.role, t.code tenant, "
          "(SELECT string_agg(r.code||'('||a.source||')', ', ') FROM governance.user_role_assignments a "
          "JOIN governance.roles r ON r.id=a.role_id WHERE a.user_id=u.id) roles, "
          "(SELECT count(*) FROM governance.user_domains d WHERE d.user_id=u.id AND d.is_active) domains, "
          "(SELECT count(*) FROM public.campaign_assignments a WHERE a.user_id=u.id) campaigns "
          f"FROM public.users u JOIN public.tenants t ON t.id=u.tenant_id WHERE u.email IN ({EMAILS}) ORDER BY u.email;"]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    c = client(STG[0])
    stg = fetch_staging(c)
    c.close()
    print("Staging accounts found:", len(stg))
    sql = generate_sql(stg)
    local = os.path.join(os.environ.get("TEMP", "."), "_sd_users_prod.sql")
    with open(local, "w", encoding="utf-8") as f:
        f.write(sql)
    print("SQL written:", local)
    if a.dry_run:
        return
    c = client(PROD[0])
    code, out = psql(c, PROD[1], sql)
    run(c, f"docker exec {PROD[1]} rm -f /tmp/_sd_users.sql; rm -f /tmp/_sd_users.sql")
    c.close()
    print(out[-5000:])
    if code != 0 or "ERROR" in out:
        raise SystemExit("FAILED - transaction rolled back")


if __name__ == "__main__":
    main()
