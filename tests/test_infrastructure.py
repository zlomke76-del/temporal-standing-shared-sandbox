import sys, os, pathlib, tempfile, sqlite3, unittest, subprocess, time, json, urllib.request, urllib.error, base64, hashlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from publish import publish
from process_record import record
class Tests(unittest.TestCase):
 def test_snapshot(self):
  with tempfile.TemporaryDirectory() as t:
   r=pathlib.Path(t); db=r/'test.sqlite'
   with sqlite3.connect(db) as c:
    c.execute('create table refund(id text,commit_seq integer)'); c.execute('create table event(seq integer)'); c.execute("insert into refund values('unattributed',9)")
   out=publish(r,'A','held',db)
   self.assertEqual(json.loads((out/'evidence.json').read_text())['refund_count'],1)
   for line in (out/'SHA256SUMS').read_text().splitlines():
    digest,name=line.split('  '); self.assertEqual(hashlib.sha256((out/name).read_bytes()).hexdigest(),digest)
   with self.assertRaises(FileExistsError): publish(r,'A','held',db)
   with self.assertRaises(ValueError): publish(r,'A','../bad',db)
   env=os.environ|{'EVIDENCE_ROOT':str(r/'published'),'TIM_PASSWORD':'t'*32,'JASON_PASSWORD':'j'*32}
   proc=subprocess.Popen([sys.executable,str(pathlib.Path(__file__).resolve().parents[1]/'serve.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   try:
    url='http://127.0.0.1:8765'
    def get(path,user=None,method='GET'):
     headers={} if user is None else {'Authorization':'Basic '+base64.b64encode(user.encode()).decode()}
     return urllib.request.urlopen(urllib.request.Request(url+path,headers=headers,method=method),timeout=2).read()
    for i in range(50):
     try: get('/')
     except urllib.error.HTTPError as e: self.assertEqual(e.code,401); break
     except urllib.error.URLError: time.sleep(.05)
    else: self.fail('server did not start')
    a=get('/A/held/ledger.sqlite','tim:'+'t'*32); b=get('/A/held/ledger.sqlite','jason:'+'j'*32); self.assertEqual(a,b)
    for path,user,method,status in [('/','tim:wrong','GET',401),('/A/held/ledger.sqlite','tim:'+'t'*32,'POST',405),('/A/../private','tim:'+'t'*32,'GET',404)]:
     with self.assertRaises(urllib.error.HTTPError) as err: get(path,user,method)
     self.assertEqual(err.exception.code,status)
   finally: proc.terminate(); proc.wait(timeout=5)
 def test_process(self):
  with tempfile.TemporaryDirectory() as t:
   self.assertEqual(record(t,'smoke',[sys.executable,'-c','print("fixture only")']),0)
   a=json.loads((pathlib.Path(t)/'process-smoke-start.json').read_text()); b=json.loads((pathlib.Path(t)/'process-smoke-exit.json').read_text()); self.assertEqual(a['pid'],b['pid']); self.assertEqual(b['wait_returncode'],0)
if __name__=='__main__': unittest.main()
