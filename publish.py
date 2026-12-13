"""Publish a consistent snapshot and explicit process evidence, never overwrite."""
import argparse, pathlib, json, shutil, tempfile, os, re, datetime
from evidence import capture, sha

from contextlib import contextmanager
@contextmanager
def publication_lock(private):
    lock=private/'publish.lockdir'
    lock.mkdir()
    try: yield
    finally: lock.rmdir()

def publish(root, run, name, db, logs=()):
    root=pathlib.Path(root).resolve()
    if run not in ('A','B','C','D') or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',name): raise ValueError('Invalid checkpoint')
    public=root/'published'; private=root/'private'; public.mkdir(exist_ok=True); private.mkdir(exist_ok=True)
    # Capture in private sibling staging: never expose partial evidence.
    with publication_lock(private):
        target=public/run/name
        if target.exists(): raise FileExistsError(target)
        target.parent.mkdir(exist_ok=True,mode=0o755); target.parent.chmod(0o755)
        with tempfile.TemporaryDirectory(dir=private) as stage:
            out=pathlib.Path(stage)/'checkpoint'; result=capture(db,out)
            for item in logs:
                p=pathlib.Path(item)
                if not re.fullmatch(r'process-[A-Za-z0-9_-]+\.(json|log)',p.name) or (out/p.name).exists(): raise ValueError('Invalid or duplicate process record')
                shutil.copyfile(p,out/p.name)
            (out/'checkpoint.json').write_text(json.dumps({'run':run,'checkpoint':name,'captured_utc':result['captured_utc'],'classification':'OBSERVATION_ONLY','process_records':[pathlib.Path(p).name for p in logs]},indent=2))
            files=sorted(p for p in out.iterdir() if p.name!='SHA256SUMS')
            (out/'SHA256SUMS').write_text(''.join(f'{sha(p)}  {p.name}\n' for p in files))
            for p in out.iterdir(): p.chmod(0o444)
            os.rename(out,target)
            target.chmod(0o555)
        return target
if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('root'); p.add_argument('run'); p.add_argument('checkpoint'); p.add_argument('db'); p.add_argument('logs',nargs='*'); a=p.parse_args(); print(publish(a.root,a.run,a.checkpoint,a.db,a.logs))
