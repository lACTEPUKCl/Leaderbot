"""Forced command for the RNS Defilade relay, without a public HTTP listener."""
import json, os, sys, urllib.request, urllib.error, signal
from pathlib import Path

signal.alarm(100)
if os.environ.get('SSH_ORIGINAL_COMMAND') != 'translate':
    sys.exit(1)
payload = json.loads(sys.stdin.buffer.read(400001))
article = json.loads(payload['input'])
if set(article) != {'title','body'} or len(article['body']) > 120000:
    sys.exit(2)
schema = {'type':'object','properties':{'title':{'type':'string'},'body':{'type':'string'}},
          'required':['title','body'],'additionalProperties':False}
body = dict(model='gpt-6.2-sol', instructions=Path('/etc/defilade/instruction').read_text(),
            input=payload['input'],store=False,max_output_tokens=8000,
            text={'format':dict(type='json_schema',name='news_translation',strict=True,schema=schema)})
req = urllib.request.Request('https://api.openai.com/v1/responses',data=json.dumps(body).encode(),
        headers={'Authorization':'Bearer '+Path('/etc/defilade/key').read_text().strip(),'Content-Type':'application/json'})
try:
    with urllib.request.urlopen(req,timeout=90) as resp:
        result=json.load(resp)
    print(json.dumps(dict(status=result['status'],output=[dict(content=[dict(type='output_text',text=p['text']) for p in m.get('content',[]) if p.get('type')=='output_text']) for m in result['output']])))
except urllib.error.HTTPError as e:
    code='HTTP_'+str(e.code)
    if e.code==429:
        detail=e.read().decode(errors='replace').lower()
        if any(x in detail for x in ['quota','billing','credit','payment','spend limit']): code='QUOTA'
    print(json.dumps({'failure':code}))
except Exception:
    print(json.dumps({'failure':'ETIMEDOUT'}))
