#!/usr/bin/env python3
"""
Align Sudan administrative divisions (Gedaref state) in ARIS geo_entities with the official file.

Source: div_admin/Admin levels-Sudan.xls (columns: country, State, Locality, Adminstreative unit, Village, Lat, Long)
Hierarchy: State (ADMIN1) > Locality (ADMIN2) > Administrative unit (ADMIN3) > Village (ADMIN4)

- Reads the current SD rows of each environment and matches the divisions entered by hand in the UI
  (other spellings, villages entered as ADMIN3 directly under the locality) to the file by fuzzy name:
  matched rows keep their UUID and code but take the file name, level, parent and coordinates.
  Divisions missing from the environment are created with codes SD-GD-01 / SD-GD-01-01 / SD-GD-01-01-001.
- The file only covers part of Gedaref: other states and unmatched localities are left untouched.
- A longitude typed without its decimal point (35941 for Khregana) is rescaled to 35.941.
- Idempotent; backup table taken once; aborts the transaction if the Gedaref counts are short.
- Upserts governance.admin_levels for SD (6 languages) and flushes the Redis geo cache.

Usage: python -u deploy/scripts/_import_sd_divisions.py --env staging|prod|both [--dry-run]
"""
import argparse
import difflib
import json
import os
import re
import sys

import pandas as pd
import paramiko

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
SSH_USER = "arisadmin"
SSH_PASS = os.environ.get("ARIS_DEPLOY_PASS", "")
TARGETS = {
    "staging": {"db_host": "10.202.101.148", "pg": "aris-stg-postgres", "cache_host": "10.202.101.149"},
    "prod": {"db_host": "10.202.101.185", "pg": "aris-postgres", "cache_host": "10.202.101.186"},
}
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
XLS = os.path.join(ROOT, "div_admin", "Admin levels-Sudan.xls")
BACKUP = "backup.geo_entities_sd_20261209"
STATE_CODES = {"gedaref": "SD-GD"}
MIN_RATIO = 0.6

ADMIN_LEVELS = [
    (1, "state", {"en": "State", "fr": "État", "pt": "Estado", "ar": "ولاية", "es": "Estado", "sw": "Jimbo"}),
    (2, "locality", {"en": "Locality", "fr": "Localité", "pt": "Localidade", "ar": "محلية", "es": "Localidad", "sw": "Wilaya"}),
    (3, "administrative_unit", {"en": "Administrative unit", "fr": "Unité administrative", "pt": "Unidade administrativa",
                                "ar": "وحدة إدارية", "es": "Unidad administrativa", "sw": "Kitengo cha utawala"}),
    (4, "village", {"en": "Village", "fr": "Village", "pt": "Aldeia", "ar": "قرية", "es": "Aldea", "sw": "Kijiji"}),
]
COLS = ("id, code, name, name_en, name_fr, name_pt, name_ar, name_es, name_sw, level, parent_id, "
        "country_code, centroid_lat, centroid_lng, is_active, version, created_at, updated_at")
NAMES = "name='{n}', name_en='{n}', name_fr='{n}', name_pt='{n}', name_ar='{n}', name_es='{n}', name_sw='{n}'"


def esc(s):
    return s.replace("'", "''")


def clean(v):
    return " ".join(str(v).split())


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def coord(v, limit):
    v = float(v)
    while abs(v) > limit:
        v /= 10
    return round(v, 6)


def parse_xls():
    """Return {state: {locality: {unit: [(village, lat, lng)]}}} in file order."""
    df = pd.read_excel(XLS)
    tree = {}
    for r in df.itertuples(index=False):
        st, loc, unit, vil = (clean(x) for x in r[1:5])
        lst = tree.setdefault(st, {}).setdefault(loc, {}).setdefault(unit, [])
        if vil.lower() not in (x[0].lower() for x in lst):
            lst.append((vil, coord(r[5], 90), coord(r[6], 180)))
    return tree


def match(wanted, rows):
    """Greedy one-to-one fuzzy match of wanted names to rows [{id, code, name, ...}] -> {name: row}."""
    pairs = sorted(((difflib.SequenceMatcher(None, norm(w), norm(r["name"])).ratio(), w, r["id"])
                    for w in wanted for r in rows), reverse=True)
    byid = {r["id"]: r for r in rows}
    out, used = {}, set()
    for ratio, w, rid in pairs:
        if ratio >= MIN_RATIO and w not in out and rid not in used:
            out[w] = dict(byid[rid], ratio=ratio)
            used.add(rid)
    return out


def plan(tree, rows):
    """Build the actions for one environment from its current SD rows."""
    by_code = {r["code"]: r for r in rows}
    children = {}
    for r in rows:
        children.setdefault(r["parent_id"], []).append(r)
    ops, log, expected = [], [], {}
    for st, locs in tree.items():
        sc = STATE_CODES[st.lower()]
        state = by_code.get(sc)
        if not state:
            raise SystemExit(f"{sc} not found")
        locm = match(list(locs), [r for r in children.get(state["id"], []) if r["level"] == "ADMIN2"])
        expected[sc] = {2: [], 3: [], 4: []}
        for li, (loc, units) in enumerate(locs.items(), 1):
            ex = locm.get(loc)
            lpos = f"{sc}-{li:02d}"
            lc = ex["code"] if ex else lpos
            ops.append(("ADMIN2", ex, lc, loc, sc, None, None))
            log.append(f"  ADMIN2 {lc:<16} {loc:<22} <- {ex['name'] + ' (%.2f)' % ex['ratio'] if ex else 'NEW'}")
            expected[sc][2].append(lc)
            # Candidates for units and villages: everything already entered under this locality (2 levels down)
            under = children.get(ex["id"], []) if ex else []
            under = under + [g for u in under for g in children.get(u["id"], [])]
            unitm = match(list(units), [r for r in under if r["level"] == "ADMIN3" and children.get(r["id"])])
            taken = {u["id"] for u in unitm.values()}
            for ui, (unit, vils) in enumerate(units.items(), 1):
                uex = unitm.get(unit)
                upos = f"{lpos}-{ui:02d}"
                uc = uex["code"] if uex else upos
                ops.append(("ADMIN3", uex, uc, unit, lc, None, None))
                log.append(f"    ADMIN3 {uc:<16} {unit:<22} <- {uex['name'] if uex else 'NEW'}")
                expected[sc][3].append(uc)
                vm = match([v[0] for v in vils], [r for r in under if r["id"] not in taken])
                taken |= {v["id"] for v in vm.values()}
                for vi, (vil, lat, lng) in enumerate(vils, 1):
                    vex = vm.get(vil)
                    vc = vex["code"] if vex else f"{upos}-{vi:03d}"
                    ops.append(("ADMIN4", vex, vc, vil, uc, lat, lng))
                    log.append(f"      ADMIN4 {vc:<16} {vil:<22} <- "
                               f"{'%s %s (%.2f)' % (vex['level'], vex['name'], vex['ratio']) if vex else 'NEW'}")
                    expected[sc][4].append(vc)
            left = [r for r in under if r["id"] not in taken and r["level"] != "ADMIN2"]
            for r in left:
                log.append(f"    !! left untouched under {loc}: {r['level']} {r['code']} {r['name']}")
    return ops, log, expected


def generate_sql(ops, expected):
    L = [
        "SET client_encoding = 'UTF8';", "\\set ON_ERROR_STOP on", "BEGIN;",
        "CREATE SCHEMA IF NOT EXISTS backup;",
        f"CREATE TABLE IF NOT EXISTS {BACKUP} AS SELECT * FROM public.geo_entities WHERE country_code='SD';",
    ]
    for lvl, code, name in ADMIN_LEVELS:
        js = esc(json.dumps(name, ensure_ascii=False))
        L.append(
            "INSERT INTO governance.admin_levels (id, country_id, level, code, name, is_active, created_at, updated_at) "
            f"SELECT gen_random_uuid(), c.id, {lvl}, '{code}', '{js}'::jsonb, TRUE, NOW(), NOW() "
            "FROM governance.countries c WHERE c.code='SD' "
            "ON CONFLICT (country_id, level) DO UPDATE SET code=EXCLUDED.code, name=EXCLUDED.name, "
            "is_active=TRUE, updated_at=NOW();")
    for level, ex, code, name, parent, lat, lng in ops:
        n = esc(name)
        ll = f"{lat}, {lng}" if lat is not None else "NULL, NULL"
        parent_id = f"(SELECT id FROM public.geo_entities WHERE code='{parent}')"
        if ex:
            L.append(f"UPDATE public.geo_entities SET {NAMES.format(n=n)}, level='{level}', parent_id={parent_id}, "
                     + (f"centroid_lat={lat}, centroid_lng={lng}, " if lat is not None else "")
                     + f"is_active=TRUE, version=version+1, updated_at=NOW() WHERE id='{ex['id']}';")
        else:
            L.append(f"INSERT INTO public.geo_entities ({COLS}) VALUES (gen_random_uuid(), '{esc(code)}', "
                     f"'{n}', '{n}', '{n}', '{n}', '{n}', '{n}', '{n}', '{level}', {parent_id}, 'SD', {ll}, "
                     "TRUE, 1, NOW(), NOW());")
    L.append("DO $$ DECLARE n INT; BEGIN")
    for sc, exp in expected.items():
        for lvl, codes in exp.items():
            lst = ",".join(f"'{esc(c)}'" for c in codes)
            L.append(f"  SELECT count(*) INTO n FROM public.geo_entities WHERE code IN ({lst}) "
                     f"AND level='ADMIN{lvl}' AND is_active;")
            L.append(f"  IF n <> {len(codes)} THEN RAISE EXCEPTION '{sc} ADMIN{lvl}: got %, expected {len(codes)}', n; END IF;")
    L += [
        "END $$;", "COMMIT;",
        "SELECT level, is_active, count(*) FROM public.geo_entities WHERE country_code='SD' GROUP BY 1,2 ORDER BY 1,2;",
    ]
    return "\n".join(L)


FLUSH_SH = r"""#!/bin/sh
R=$(docker ps --format '{{.Names}}' | grep -i redis | head -1)
[ -z "$R" ] && echo 'NO_REDIS' && exit 1
PW=$(docker inspect --format '{{range .Args}}{{.}} {{end}}' $R | sed -n 's/.*--requirepass \([^ ]*\).*/\1/p')
A=''; [ -n "$PW" ] && A="-a $PW --no-auth-warning"
N=$(docker exec $R redis-cli $A --scan --pattern '*master-data:geo*' | wc -l)
docker exec $R sh -c "redis-cli $A --scan --pattern '*master-data:geo*' | xargs -r redis-cli $A DEL >/dev/null"
echo "$R: deleted $N geo keys"
"""


def client(host):
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(host, username=SSH_USER, password=SSH_PASS, timeout=20, allow_agent=False, look_for_keys=False)
    return c


def run(c, cmd, timeout=600):
    stdin, o, _ = c.exec_command(f"sudo -S -p '' bash -c \"{cmd}\" 2>&1", timeout=timeout)
    stdin.write(SSH_PASS + "\n")
    stdin.channel.shutdown_write()
    out = o.read().decode("utf-8", errors="replace")
    return o.channel.recv_exit_status(), out


def fetch_rows(c, pg):
    q = ("SELECT id, code, name, level, coalesce(parent_id::text, '') FROM public.geo_entities "
         "WHERE country_code='SD' AND is_active")
    _, out = run(c, f"docker exec {pg} psql -U aris -d aris -At -F '|' -c \\\"{q}\\\"")
    rows = []
    for line in out.splitlines():
        p = line.split("|")
        if len(p) == 5:
            rows.append({"id": p[0], "code": p[1], "name": p[2], "level": p[3], "parent_id": p[4] or None})
    if not rows:
        raise SystemExit("Could not read SD rows:\n" + out)
    return rows


def import_env(env, tree, dry_run):
    t = TARGETS[env]
    print(f"\n===== Sudan divisions -> {env.upper()}")
    c = client(t["db_host"])
    ops, log, expected = plan(tree, fetch_rows(c, t["pg"]))
    print("\n".join(log))
    sql = generate_sql(ops, expected)
    local = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"_sd_divisions_{env}.sql")
    with open(local, "w", encoding="utf-8") as f:
        f.write(sql)
    if dry_run:
        c.close()
        print("  dry run, SQL written:", local)
        return True
    sftp = c.open_sftp()
    with sftp.file("/tmp/_sd_divisions.sql", "wb") as f:
        f.write(sql.encode("utf-8"))
    sftp.close()
    code, out = run(c, f"docker cp /tmp/_sd_divisions.sql {t['pg']}:/tmp/_sd_divisions.sql && "
                       f"docker exec {t['pg']} psql -U aris -d aris -q -f /tmp/_sd_divisions.sql")
    c.close()
    print(out[-3000:])
    if code != 0 or "ERROR" in out:
        print("  FAILED - transaction rolled back")
        return False
    c = client(t["cache_host"])
    sftp = c.open_sftp()
    with sftp.file("/tmp/_flush_geo.sh", "wb") as f:
        f.write(FLUSH_SH.encode())
    sftp.close()
    _, out = run(c, "sh /tmp/_flush_geo.sh; rm -f /tmp/_flush_geo.sh")
    print("  Redis:", out.strip())
    c.close()
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env", choices=["staging", "prod", "both"], default="staging")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    tree = parse_xls()
    envs = ["staging", "prod"] if a.env == "both" else [a.env]
    res = {e: import_env(e, tree, a.dry_run) for e in envs}
    print("\nSUMMARY:", ", ".join(f"{e}={'OK' if ok else 'FAILED'}" for e, ok in res.items()))
    sys.exit(0 if all(res.values()) else 1)


if __name__ == "__main__":
    main()
