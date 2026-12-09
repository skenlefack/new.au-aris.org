#!/usr/bin/env python3
"""
Move the Sudan submissions collected on 2026-12-03 (Khartoum time) from staging to prod (2026-12-09).

- Same id, campaign, template, submitter, client_key and data; quality_report_id / workflow_instance_id
  are dropped (they point to staging-only records). ON CONFLICT DO NOTHING, so a rerun is harmless.
- data.admin_location holds staging geo UUIDs, remapped to prod:
    Gedaref villages (official file, see _import_sd_divisions.py) -> prod state > locality > unit > village
    Sennar (typed as free text "__new:Sennar" on staging) -> state Sennar SD-SI created on prod with the
    localities and villages these submissions use; villages sit under a unit named like the locality
    until an official Sennar file is supplied, and get the submission GPS as centroid.
- Aborts the transaction if a location cannot be mapped or the submission count is short.

Usage: python -u deploy/scripts/_move_sd_submissions_stg_to_prod.py [--dry-run]
"""
import argparse
import csv
import io
import json
import os
import sys
import uuid

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _import_sd_divisions import FLUSH_SH, client, esc, run  # noqa: E402

STG = ("10.202.101.148", "aris-stg-postgres")
PROD = ("10.202.101.185", "aris-postgres", "10.202.101.186")
DAY = "2026-12-03"
TZ = "Africa/Khartoum"
SENNAR = ("SD-SI", "Sennar", "سنار")
# Spellings typed on staging -> locality name kept on prod
SENNAR_LOCALITIES = {
    "adaley & almzmom": "Aldaley & Almzmom", "aldaley & almsmom": "Aldaley & Almzmom",
    "aldaley & almzmom": "Aldaley & Almzmom", "aldaley &almzmom": "Aldaley & Almzmom",
    "aldender": "Aldender", "algrabeen": "Algrabeen",
}
GEO_COLS = ("id, code, name, name_en, name_fr, name_pt, name_ar, name_es, name_sw, level, parent_id, "
            "country_code, centroid_lat, centroid_lng, is_active, version, created_at, updated_at")


def psql(c, pg, sql, path):
    sftp = c.open_sftp()
    with sftp.file(path, "wb") as f:
        f.write(sql.encode("utf-8"))
    sftp.close()
    code, out = run(c, f"docker cp {path} {pg}:{path} && docker exec {pg} psql -U aris -d aris -q -f {path}")
    run(c, f"docker exec {pg} rm -f {path}; rm -f {path}")
    return code, out


def fetch_staging(c):
    sql = (
        "COPY (SELECT row_to_json(s)::text, coalesce(g2.name,''), coalesce(g3.name,''), coalesce(g3.level::text,''), "
        "coalesce(s.data->'admin_location'->>'level_1','') "
        "FROM public.submissions s JOIN public.tenants t ON t.id=s.tenant_id "
        "LEFT JOIN public.geo_entities g2 ON g2.id::text=s.data->'admin_location'->>'level_2' "
        "LEFT JOIN public.geo_entities g3 ON g3.id::text=s.data->'admin_location'->>'level_3' "
        f"WHERE t.code='SD' AND (s.submitted_at AT TIME ZONE '{TZ}')::date='{DAY}' ORDER BY s.submitted_at) "
        "TO STDOUT WITH CSV;\n")
    code, out = psql(c, STG[1], sql, "/tmp/_sd_sub_fetch.sql")
    if code != 0:
        raise SystemExit(out)
    return [r for r in csv.reader(io.StringIO(out)) if len(r) == 5]


def fetch_prod_geo(c):
    sql = ("COPY (SELECT id, code, name, level, coalesce(parent_id::text,'') FROM public.geo_entities "
           "WHERE country_code='SD' AND is_active) TO STDOUT WITH CSV;\n")
    code, out = psql(c, PROD[1], sql, "/tmp/_sd_geo_fetch.sql")
    if code != 0:
        raise SystemExit(out)
    return [dict(zip(("id", "code", "name", "level", "parent_id"), r)) for r in csv.reader(io.StringIO(out))]


class Geo:
    """Prod SD geo tree plus the Sennar rows this run has to create."""

    def __init__(self, rows):
        self.rows = rows
        self.by_code = {r["code"]: r for r in rows}
        self.new = []

    def children(self, parent_id, level):
        return [r for r in self.rows if r["parent_id"] == parent_id and r["level"] == level]

    def ensure(self, code, name, level, parent, lat=None, lng=None, name_ar=None):
        if code in self.by_code:
            return self.by_code[code]
        r = {"id": str(uuid.uuid4()), "code": code, "name": name, "level": level,
             "parent_id": parent["id"] if parent else "", "lat": lat, "lng": lng, "name_ar": name_ar or name}
        self.rows.append(r)
        self.by_code[code] = r
        self.new.append(r)
        return r

    def gedaref_village(self, locality, village):
        state = self.by_code["SD-GD"]
        for loc in self.children(state["id"], "ADMIN2"):
            if loc["name"].lower() != locality.lower():
                continue
            for unit in self.children(loc["id"], "ADMIN3"):
                for vil in self.children(unit["id"], "ADMIN4"):
                    if vil["name"].lower() == village.lower():
                        return [state, loc, unit, vil]
        return None

    def sennar(self, locality, village, lat, lng):
        state = self.ensure(SENNAR[0], SENNAR[1], "ADMIN1", self.by_code["SD"], name_ar=SENNAR[2])
        name = SENNAR_LOCALITIES[" ".join(locality.lower().split())]
        loc = next((r for r in self.children(state["id"], "ADMIN2") if r["name"] == name), None)
        if not loc:
            loc = self.ensure(f"{SENNAR[0]}-{len(self.children(state['id'], 'ADMIN2')) + 1:02d}", name, "ADMIN2", state)
        if not village:
            return [state, loc]
        unit = self.ensure(f"{loc['code']}-01", name, "ADMIN3", loc)
        village = " ".join(w.capitalize() if w.isupper() else w for w in village.split())
        vil = next((r for r in self.children(unit["id"], "ADMIN4") if r["name"].lower() == village.lower()), None)
        if not vil:
            vil = self.ensure(f"{unit['code']}-{len(self.children(unit['id'], 'ADMIN4')) + 1:03d}",
                              village, "ADMIN4", unit, lat, lng)
        return [state, loc, unit, vil]


def remap(rows, geo):
    out, log = [], []
    for raw, l2, l3, l3_level, l1 in rows:
        s = json.loads(raw)
        gps = s["data"].get("geo_location") or {}
        if l1 == geo.by_code["SD-GD"]["id"]:
            chain = geo.gedaref_village(l2, l3)
        elif l1.lower().startswith("__new:sen"):
            chain = geo.sennar(l2, l3, gps.get("lat"), gps.get("lng"))
        else:
            chain = None
        if not chain:
            raise SystemExit(f"Cannot map {s['id']}: level_1={l1} level_2={l2} level_3={l3}")
        loc = {k: v for k, v in s["data"]["admin_location"].items() if not k.startswith("level_") or k == "level_0"}
        loc.update({f"level_{i}": g["id"] for i, g in enumerate(chain, 1)})
        s["data"]["admin_location"] = loc
        s["quality_report_id"] = None
        s["workflow_instance_id"] = None
        out.append(s)
        log.append(f"  {s['submitted_at'][:16]}  {l2} / {l3 or '-'}  ->  " + " > ".join(g["name"] for g in chain))
    return out, log


def generate_sql(subs, geo):
    L = ["SET client_encoding = 'UTF8';", "\\set ON_ERROR_STOP on", "BEGIN;"]
    for r in geo.new:
        n, ar = esc(r["name"]), esc(r["name_ar"])
        lat = r["lat"] if r["lat"] is not None else "NULL"
        lng = r["lng"] if r["lng"] is not None else "NULL"
        L.append(f"INSERT INTO public.geo_entities ({GEO_COLS}) VALUES ('{r['id']}', '{r['code']}', '{n}', '{n}', '{n}', "
                 f"'{n}', '{ar}', '{n}', '{n}', '{r['level']}', '{r['parent_id']}', 'SD', {lat}, {lng}, TRUE, 1, NOW(), NOW());")
    for s in subs:
        L.append("INSERT INTO public.submissions SELECT * FROM jsonb_populate_record(NULL::public.submissions, "
                 f"'{esc(json.dumps(s, ensure_ascii=False))}'::jsonb) ON CONFLICT DO NOTHING;")
    ids = ",".join(f"'{s['id']}'" for s in subs)
    L += ["DO $$ DECLARE n INT; BEGIN",
          f"  SELECT count(*) INTO n FROM public.submissions WHERE id IN ({ids});",
          f"  IF n <> {len(subs)} THEN RAISE EXCEPTION 'submissions: got %, expected {len(subs)}', n; END IF;",
          "END $$;", "COMMIT;",
          "SELECT u.email, count(*), min(s.submitted_at), max(s.submitted_at) FROM public.submissions s "
          f"JOIN public.users u ON u.id=s.submitted_by WHERE s.id IN ({ids}) GROUP BY 1;",
          "SELECT code, name, level FROM public.geo_entities WHERE code LIKE 'SD-SI%' ORDER BY code;"]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    c = client(STG[0])
    rows = fetch_staging(c)
    c.close()
    c = client(PROD[0])
    geo = Geo(fetch_prod_geo(c))
    subs, log = remap(rows, geo)
    print(f"Staging submissions on {DAY}: {len(subs)}")
    print("\n".join(log))
    print("New prod geo entities:", ", ".join(f"{r['code']} {r['name']}" for r in geo.new) or "none")
    sql = generate_sql(subs, geo)
    local = os.path.join(os.environ.get("TEMP", "."), "_sd_submissions_prod.sql")
    with open(local, "w", encoding="utf-8") as f:
        f.write(sql)
    print("SQL written:", local)
    if a.dry_run:
        c.close()
        return
    code, out = psql(c, PROD[1], sql, "/tmp/_sd_submissions.sql")
    c.close()
    print(out[-3000:])
    if code != 0 or "ERROR" in out:
        raise SystemExit("FAILED - transaction rolled back")
    if geo.new:
        c = client(PROD[2])
        sftp = c.open_sftp()
        with sftp.file("/tmp/_flush_geo.sh", "wb") as f:
            f.write(FLUSH_SH.encode())
        sftp.close()
        _, out = run(c, "sh /tmp/_flush_geo.sh; rm -f /tmp/_flush_geo.sh")
        print("Redis:", out.strip())
        c.close()


if __name__ == "__main__":
    main()
