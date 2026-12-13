"""Upload a completed checkpoint using a dedicated operator session, no overwrite."""
import pathlib, os, urllib.request, json, sys, re, hashlib, getpass

def upload(folder,exam,run,checkpoint):
    import uuid
    if str(uuid.UUID(exam)) != exam: raise ValueError("Invalid examination ID")
    folder=pathlib.Path(folder); assert run in 'ABCD' and len(run)==1 and re.fullmatch(r'[\w-]{1,80}',checkpoint,flags=re.ASCII)
    base=os.environ['SUPABASE_URL'].rstrip('/'); key=os.environ['SUPABASE_PUBLISHABLE_KEY']; assert base.startswith('https://') and key.startswith('sb_publishable_')
    def request(path,body,headers):
        with urllib.request.urlopen(urllib.request.Request(base+path,data=body,headers={'apikey':key,**headers},method='POST'),timeout=60) as r:return r.read()
    manifest=(folder/'SHA256SUMS').read_bytes(); files=[]
    for line in manifest.decode().splitlines():
        m=re.fullmatch(r'([a-f0-9]{64})  ([A-Za-z0-9_.-]+)',line); assert m and m[2] not in ('.','..','SHA256SUMS'); b=(folder/m[2]).read_bytes(); assert hashlib.sha256(b).hexdigest()==m[1]; files.append((m[2],b))
    token=json.loads(request('/auth/v1/token?grant_type=password',json.dumps({'email':os.environ['TS_OPERATOR_EMAIL'],'password':getpass.getpass('Operator password: ')}).encode(),{'Content-Type':'application/json'}))['access_token']
    for name,body in files+[('SHA256SUMS',manifest)]:
        request(f'/storage/v1/object/ts-shared-evidence/{exam}/{run}/{checkpoint}/{name}',body,{'Authorization':'Bearer '+token,'Content-Type':'application/octet-stream','x-upsert':'false'})
    print('Checkpoint uploaded; verify independently in both reviewer accounts.')
if __name__=='__main__':upload(*sys.argv[1:])
