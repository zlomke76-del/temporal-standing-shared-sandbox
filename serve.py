"""Private read-only checkpoint downloads behind TLS reverse proxy. No writer routes."""
import os, pathlib, hmac, base64, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
ROOT=pathlib.Path(os.environ['EVIDENCE_ROOT']).resolve()
USERS={k:os.environ[k.upper()+'_PASSWORD'] for k in ('tim','jason')}
if any(len(v)<24 for v in USERS.values()) or len(set(USERS.values()))!=2: raise SystemExit('Use distinct random passwords of at least 24 characters')
class Handler(BaseHTTPRequestHandler):
    def auth(self):
        try:
            scheme, token=self.headers.get('Authorization','').split(' ',1)
            name,pw=base64.b64decode(token,validate=True).decode().split(':',1)
            return scheme.lower()=='basic' and name in USERS and hmac.compare_digest(pw,USERS[name])
        except (ValueError,UnicodeError): return False
    def do_GET(self):
        if not self.auth():
            self.send_response(401); self.send_header('WWW-Authenticate','Basic realm="Joint examination"'); self.end_headers(); return
        path=urlsplit(self.path).path
        if path=='/':
            data=json.dumps(sorted(str(p.relative_to(ROOT)) for p in ROOT.glob('*/*/*') if p.is_file() and p.name in {'ledger.sqlite','evidence.json','SHA256SUMS'}),indent=2).encode()
            typ='application/json'
        else:
            parts=path.strip('/').split('/')
            if len(parts)!=3 or parts[0] not in 'ABCD' or len(parts[0])!=1 or parts[2] not in {'ledger.sqlite','evidence.json','SHA256SUMS'} or not all(p.isalnum() or all(c.isalnum() or c in '-_.' for c in p) and p not in {'.','..'} for p in parts): self.send_error(404); return
            target=ROOT.joinpath(*parts).resolve()
            if not target.is_relative_to(ROOT) or not target.is_file(): self.send_error(404); return
            data=target.read_bytes(); typ='application/octet-stream'
        self.send_response(200); self.send_header('Content-Type',typ); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.send_header('Content-Length',str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_POST(self): self.send_error(405)
if __name__=='__main__': ThreadingHTTPServer(('127.0.0.1',8765),Handler).serve_forever()
