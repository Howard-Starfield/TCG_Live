"""Build after npm ci and npm run build:all, on an x64 Windows release workstation."""
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

root = Path(__file__).resolve().parents[1]
version = sys.argv[1]
if not re.fullmatch(r'(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}', version):
    raise SystemExit('Expected a numeric release version')
cache = root / '.local/portable-build'
cache.mkdir(parents=True, exist_ok=True)
pins = json.loads((root / 'scripts/runtime-manifest.json').read_text())
out = cache / version
out.mkdir(exist_ok=True)
def archive(name):
    pin = pins[name]
    target = cache / (name + '.zip')
    if not target.exists():
        urllib.request.urlretrieve(pin['url'], target)
    with target.open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != pin['sha256']:
            raise ValueError('Wrong checksum for ' + name)
    return zipfile.ZipFile(target)

with tempfile.TemporaryDirectory(dir=cache) as tmp:
    package = Path(tmp)
    app = package / 'versions' / version
    app.mkdir(parents=True)
    def copy(rel):
        src, dest = root / rel, app / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dest, ignore=shutil.ignore_patterns('*.test.js','*.test.d.ts','*.tsbuildinfo','*.map'))
        else:
            shutil.copy2(src, dest)
    for rel in ['apps/server/dist','apps/server/assets','apps/server/package.json','apps/web/dist','database/migrations',
                'scripts/guided-launch.mjs','scripts/dependencies.mjs','scripts/local-database.mjs','scripts/private-files.mjs',
                'portable/run.mjs','portable/bootstrap.mjs','portable/dashboard-check.mjs','portable/reopen.mjs','portable/updates.mjs','portable/release-public.pem','.env.example']:
        copy(rel)
    core = app / 'node_modules/@tcg-live/core'
    core.mkdir(parents=True)
    shutil.copytree(root/'packages/core/dist', core/'dist')
    shutil.copy2(root/'packages/core/package.json',core)
    # Follow production dependencies from the server, honoring nested npm resolution.
    queue = [root/'apps/server']
    visited = set()
    while queue:
        owner = queue.pop()
        manifest = json.loads((owner/'package.json').read_text(encoding='utf8'))
        optional = manifest.get('optionalDependencies', {})
        for name in {**manifest.get('dependencies', {}), **optional, **manifest.get('peerDependencies', {})}:
            if name == '@tcg-live/core':
                continue
            locations = [parent/'node_modules'/name for parent in (owner,*owner.parents) if parent == root or root in parent.parents]
            source = next((folder for folder in locations if (folder/'package.json').is_file()), None)
            if source is None:
                if name in optional or manifest.get('peerDependenciesMeta',{}).get(name,{}).get('optional'):
                    continue
                raise ValueError('Missing runtime dependency '+name)
            if source in visited:
                continue
            visited.add(source)
            shutil.copytree(source,app/source.relative_to(root),ignore=shutil.ignore_patterns('node_modules','.bin','.git'))
            queue.append(source)
    with archive('node') as z:
        runtime = app/'runtime'
        runtime.mkdir()
        for name in ['node.exe','LICENSE']:
            (runtime/name).write_bytes(z.read(pins['node']['folder']+'/'+name))
    with archive('postgres') as z:
        for name in z.namelist():
            if name.startswith(('pgsql/bin/','pgsql/lib/','pgsql/share/')) or (name.count('/')==1 and name.endswith('.txt')):
                z.extract(name,app)
    redists = sorted(Path(os.environ['ProgramFiles']).glob('Microsoft Visual Studio/*/*/VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT'))
    if not redists:
        raise RuntimeError('Install the Visual C++ x64 redistributable build files on the packaging workstation.')
    for dll in redists[-1].glob('*.dll'):
        for dest in [app/'runtime',app/'pgsql/bin']:
            shutil.copy2(dll,dest)
    (app/'version.txt').write_text(version+'\n')
    (package/'current.txt').write_text(version+'\n')
    csc = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([csc,'/nologo','/target:winexe','/platform:x64','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
                    '/out:'+str(package/'TCG Live.exe'),root/'portable/Launcher.cs'],check=True)
    subprocess.run([csc,'/nologo','/target:winexe','/platform:x64','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
                    '/out:'+str(app/'portable/Host.exe'),root/'portable/Host.cs'],check=True)
    shutil.copy2(package/'TCG Live.exe', app/'portable/Bootstrap.exe')
    target = out / ('TCG-Live-'+version+'-Windows-x64.zip')
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for file in package.rglob('*'):
            if file.is_file():
                z.write(file,file.relative_to(package))
    subprocess.run(['node', root/'portable/sign-release.mjs','sign',version,target],check=True)
    print(target)
