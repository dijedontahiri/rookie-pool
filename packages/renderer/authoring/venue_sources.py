"""Fetch the published CC0 glTF and its checksum-verified dependencies on the production workstation."""
import concurrent.futures, hashlib, json, pathlib, subprocess, sys
from datetime import date
root=pathlib.Path(sys.argv[1]);root.mkdir(exist_ok=True,parents=True)
assets={'mid_century_lounge_chair':'club-lounge-chair','sofa_02':'club-settee'}
def read_url(url):return subprocess.check_output(['curl','--fail','--location','--silent','--show-error','--retry','2',url])
def obtain(pair):
    source,short=pair
    directory=root/source;directory.mkdir(parents=True,exist_ok=True)
    entry=json.loads(read_url('https://api.polyhaven.com/files/'+source))['gltf']['1k']['gltf']
    details=json.loads(read_url('https://api.polyhaven.com/info/'+source))
    files={source+'.gltf':entry,**entry['include']};checks={}
    for name,f in files.items():
        dest=directory/name;dest.parent.mkdir(parents=True,exist_ok=True)
        b=dest.read_bytes() if dest.exists() else read_url(f['url'])
        assert len(b)==f['size'] and hashlib.md5(b).hexdigest()==f['md5'],name
        if not dest.exists():dest.write_bytes(b)
        checks[name]={'url':f['url'],'md5':f['md5'],'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
    meta={'asset':short,'sourceId':source,'sourceUrl':'https://polyhaven.com/a/'+source,'authors':list(details['authors']),'license':'CC0-1.0','licenseUrl':'https://polyhaven.com/license','date':date.today().isoformat(),'files':checks}
    (directory/'source.json').write_text(json.dumps(meta,indent=2)+'\n')
    g=json.loads((directory/(source+'.gltf')).read_text());print(short,g['nodes'],[(m['name'],len(m['primitives'])) for m in g['meshes']])
with concurrent.futures.ThreadPoolExecutor(2) as pool:list(pool.map(obtain,assets.items()))
