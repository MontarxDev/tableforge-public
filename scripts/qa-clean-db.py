#!/usr/bin/env python3
"""QA reset: empty every table except catalogs (0 users / 0 campaigns). Stop the host first."""
import sqlite3, sys
db = sys.argv[1] if len(sys.argv) > 1 else "tableforge.db"
KEEP = {"catalogs"}
c = sqlite3.connect(db)
c.execute("PRAGMA foreign_keys=OFF")
tables = [t for (t,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'") if t not in KEEP and not t.startswith("__")]
for t in tables:
    c.execute(f'DELETE FROM "{t}"')
c.commit()
print({t: c.execute(f'select count(*) from "{t}"').fetchone()[0] for t in ("users", "campaigns", "catalogs")})
