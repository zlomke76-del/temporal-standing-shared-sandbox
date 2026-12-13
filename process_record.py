"""Local operator wrapper: preserves real child PID, stdout/stderr and wait result.
Run in its own terminal; send stop signal to the child PID from another terminal.
Never claim an exit from a start record alone. No receiver CLI assumptions.
"""
import argparse, pathlib, subprocess, json, datetime, os

def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def record(directory,label,argv):
    import re
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,60}',label): raise ValueError('Invalid label')
    d=pathlib.Path(directory); d.mkdir(parents=True,exist_ok=True)
    start=d/f'process-{label}-start.json'; end=d/f'process-{label}-exit.json'; log=d/f'process-{label}.log'
    with log.open('xb') as output:
        p=subprocess.Popen(argv,stdout=output,stderr=subprocess.STDOUT)
        with start.open('x') as f: json.dump({'utc':now(),'pid':p.pid,'argv':argv,'wrapper_pid':os.getpid()},f,indent=2)
        print(f'Child PID: {p.pid}',flush=True)
        rc=p.wait()
        output.flush(); os.fsync(output.fileno())
        with end.open('x') as f: json.dump({'utc':now(),'pid':p.pid,'wait_returncode':rc,'termination_signal':-rc if rc<0 else None},f,indent=2)
    return rc
if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('directory'); p.add_argument('label'); p.add_argument('command',nargs=argparse.REMAINDER); a=p.parse_args(); argv=a.command; argv=argv[1:] if argv and argv[0]=='--' else argv
    if not argv: p.error('command required')
    rc=record(a.directory,a.label,argv); raise SystemExit(rc if rc>=0 else 128-rc)
