import json
from pathlib import Path
p = Path.home() / '.claude/cc-haha/settings.json'
d = json.loads(p.read_text())
h5 = d['h5Access']
h5['enabled'] = True
origins = set(h5.get('allowedOrigins') or [])
origins.add('http://100.103.99.20:3456')
h5['allowedOrigins'] = sorted(origins)
p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + '\n')
print(json.dumps(h5, indent=2))
