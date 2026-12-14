"""Checks every cancel and source URL in data/services.json and writes data/link-check.json."""
import json, sys, concurrent.futures as cf, urllib.request, datetime

services = json.load(open('data/services.json'))
urls = sorted({u for s in services for u in (s['cancel_url'], s['source_url']) if u})

def check(u):
    req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0 (pocket-link-check)'}, method='GET')
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return u, r.status, r.geturl()
    except urllib.error.HTTPError as e:
        return u, e.code, None
    except Exception as e:
        return u, 0, type(e).__name__

with cf.ThreadPoolExecutor(12) as ex:
    res = list(ex.map(check, urls))
out = {'checked_on': datetime.date.today().isoformat(), 'results': [{'url': u, 'status': s, 'final': f} for u, s, f in res]}
json.dump(out, open('data/link-check.json', 'w'), indent=1)
ok = sum(1 for _, s, _ in res if 200 <= s < 400)
print(f'{ok} of {len(res)} reachable')
for u, s, f in res:
    if not (200 <= s < 400): print(s, u, f or '')
