const D = require("better-sqlite3"); const db = new D("/tmp/tf-play.db", { readonly: true });
const sql = process.argv[2]; for (const r of db.prepare(sql).all()) console.log(JSON.stringify(r).slice(0, 1500));
