"""Optional browser smoke test with mock API; no live Supabase or formal receiver execution."""
import json, threading, subprocess, os, pathlib, functools
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
OWNER='a0daa598-fb37-4a67-9bad-01a7e3c015c4'
EXAM='11111111-1111-4111-8111-111111111111'
def main():
 subprocess.run(['node','build.mjs'],cwd=ROOT,env=os.environ|{'SUPABASE_URL':'https://example.supabase.co','SUPABASE_PUBLISHABLE_KEY':'sb_publishable_fixture'},check=True)
 server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(SimpleHTTPRequestHandler,directory=str(ROOT/'dist')))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
   page=browser.new_page(viewport={'width':1440,'height':900}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   rows=[];members=[]
   def mock(route):
    req=route.request;url=req.url;method=req.method;result=[];status=200
    if method=='OPTIONS': pass
    elif '/auth/v1/token' in url: result={'access_token':'mock','user':{'id':OWNER,'email':'owner@example.test','app_metadata':{'ts_admin':True}}}
    elif '/rest/v1/ts_examinations' in url:
     if method=='POST': rows.append(dict(req.post_data_json,id=EXAM,owner_id=OWNER));status=201
     else: result=rows
    elif '/rest/v1/rpc/ts_lifecycle' in url:
     operation=req.post_data_json['operation']
     if operation=='authorize': members.append({'email':req.post_data_json['payload']['email']})
     result={'phase':'draft','findings':[],'history':[]}
    elif '/rest/v1/ts_members' in url:
     if method=='POST':members.append({'email':req.post_data_json['email']});status=201
     elif method=='DELETE':members.clear();status=204
     else:result=members
    elif '/storage/v1/object/list' in url:result=[]
    route.fulfill(status=status,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,DELETE,OPTIONS','content-type':'application/json'},body='' if status==204 else json.dumps(result))
   page.route('https://example.supabase.co/**',mock)
   page.route('**/api/invite',lambda route:route.fulfill(json={'message':'Invitation accepted in mock.'}))
   page.goto(f'http://127.0.0.1:{server.server_port}');page.locator('#email').fill('owner@example.test');page.locator('#password').fill('fixture');page.get_by_role('button',name='Sign in',exact=True).click();page.get_by_text('No examinations yet').wait_for();page.locator('#new-exam').click();page.locator('#title').fill('Mock examination');page.locator('#scope').fill('Synthetic only');page.get_by_role('button',name='Create examination',exact=True).click();page.get_by_role('button',name='Mock examination').click();page.get_by_role('button',name='Participants',exact=False).click();page.get_by_text('No reviewers authorized').wait_for();page.locator('#invite-email').fill('reviewer@example.test');page.get_by_role('button',name='Authorize and invite').click();page.get_by_text('reviewer@example.test',exact=True).wait_for();page.get_by_role('button',name='Evidence',exact=False).click();page.get_by_text('No published checkpoints.').first.wait_for();assert page.locator('.run').count()==4;page.get_by_role('button',name='Findings',exact=False).click();page.get_by_text('Findings worksheet',exact=True).wait_for();page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth');assert not errors,errors;browser.close();print('Mock browser flow passed: sign-in, create, navigation, authorize, evidence empty states, findings, mobile width.')
 finally:server.shutdown()
if __name__=='__main__':main()
