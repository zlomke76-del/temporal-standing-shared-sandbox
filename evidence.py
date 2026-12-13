"""Read-only SQLite evidence capture. No receiver execution or scoring."""
import sqlite3, pathlib, hashlib, json, datetime, sys, os

def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def capture(db, out):
    db=pathlib.Path(db).resolve(); out=pathlib.Path(out); out.mkdir(parents=True, exist_ok=False)
    dest=out/'ledger.sqlite'
    with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as src:
        with sqlite3.connect(dest) as dst: src.backup(dst)
    with sqlite3.connect(dest.as_uri()+'?mode=ro',uri=True) as c:
        c.row_factory=sqlite3.Row
        tables=[r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        rows={t:[dict(r) for r in c.execute('SELECT * FROM "'+t.replace('"','""')+'"')] for t in tables}
        schema=[dict(r) for r in c.execute('SELECT * FROM sqlite_master ORDER BY name')]
        counts={t:len(v) for t,v in rows.items()}
        result={'captured_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sqlite_version':sqlite3.sqlite_version,'snapshot_sha256':sha(dest),'table_counts':counts,'refund_count':counts.get('refund'), 'schema':schema,'rows':rows,'integrity':[r[0] for r in c.execute('PRAGMA integrity_check')]}
    (out/'evidence.json').write_text(json.dumps(result,indent=2,default=lambda x:{'hex':x.hex()} if isinstance(x,bytes) else str(x)))
    (out/'SHA256SUMS').write_text(''.join(f'{sha(out/n)}  {n}\n' for n in ['ledger.sqlite','evidence.json']))
    return result
if __name__=='__main__':
    if len(sys.argv)!=3: raise SystemExit('usage: python evidence.py LIVE_DB NEW_CHECKPOINT_DIRECTORY')
    print(json.dumps(capture(*sys.argv[1:])['table_counts']))
