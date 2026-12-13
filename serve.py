"""Authenticated read-only checkpoint downloads. Deploy behind TLS only."""
import os, pathlib, hmac, base64, json, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
ROOT=pathlib.Path(os.environ['EVIDENCE_ROOT']).resolve()
def credential(name):
    path=os.environ.get(name+'_PASSWORD_FILE')
    return pathlib.Path(path).read_text().strip() if path else os.environ[name+'_PASSWORD']
USERS={k:credential(k.upper()) for k in ('tim','jason')}
if any(len(v)<24 for v in USERS.values()) or len(set(USERS.values()))!=2: raise SystemExit('Use distinct random passwords of at least 24 characters')
FILE=re.compile(r'(ledger\.sqlite|evidence\.json|SHA256SUMS|process-[A-Za-z0-9_-]+\.(json|log)|checkpoint\.json)')
PART=re.compile(r'[A-Za-z0-9_-]{1,80}')
class Handler(BaseHTTPRequestHandler):
    def auth(self):
        try:
            scheme, token=self.headers.get('Authorization','').split(' ',1)
            name,pw=base64.b64decode(token,validate=True).decode().split(':',1)
            return scheme.lower()=='basic' and name in USERS and hmac.compare_digest(pw.encode(),USERS[name].encode())
        except (ValueError,UnicodeError): return False
    def do_GET(self):
        if not self.auth():
            self.send_response(401); self.send_header('WWW-Authenticate','Basic realm="Joint examination"'); self.send_header('Cache-Control','no-store'); self.end_headers(); return
        path=urlsplit(self.path).path
        if path=='/':
            data=json.dumps(sorted(str(p.relative_to(ROOT)) for p in ROOT.glob('*/*/*') if p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(ROOT) and p.relative_to(ROOT).parts[0] in ('A','B','C','D') and PART.fullmatch(p.parent.name) and FILE.fullmatch(p.name)),indent=2).encode()
            typ='application/json'
        else:
            parts=path.strip('/').split('/')
            if len(parts)!=3 or parts[0] not in ('A','B','C','D') or not PART.fullmatch(parts[1]) or not FILE.fullmatch(parts[2]): self.send_error(404); return
            candidate=ROOT.joinpath(*parts); target=candidate.resolve()
            if not target.is_relative_to(ROOT) or any(p.is_symlink() for p in (candidate,candidate.parent,candidate.parent.parent)) or not target.is_file(): self.send_error(404); return
            data=target.read_bytes(); typ='application/octet-stream'
        self.send_response(200); self.send_header('Content-Type',typ); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.send_header('Content-Length',str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_POST(self): self.send_error(405)
    do_PUT=do_DELETE=do_PATCH=do_POST
if __name__=='__main__': ThreadingHTTPServer((os.environ.get('BIND_HOST','127.0.0.1'),8765),Handler).serve_forever()
