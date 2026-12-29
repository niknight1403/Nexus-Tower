import sys,json,re,subprocess,pathlib
root=pathlib.Path(sys.argv[1])
files=subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split('\0')[:-1]
deps=set()
keys=set()
markers=[]
for name in files:
 p=root/name
 if not p.resolve().is_relative_to(root.resolve()) or p.is_symlink() or not p.is_file() or p.stat().st_size>250000: continue
 if p.name=='package.json':
  doc=json.loads(p.read_bytes())
  for k in ['dependencies','devDependencies']: deps.update(doc.get(k,{}))
 if p.name in ['.env.example','.env.template','.env.sample']:
  keys.update(re.findall(r'^([A-Za-z_]\w*)=',p.read_text(errors='ignore'),re.M))
 if p.suffix in ['.ts','.tsx','.js','.py','.jsx'] and re.search(r'\b(TODO|FIXME|NotImplementedError)\b',p.read_text(errors='ignore')):markers.append(name)
print(json.dumps(dict(files=files,dependencies=sorted(deps),envKeys=sorted(keys),markers=markers,tests=any(re.search(r'(^|[./_])(spec|tests?)[./_]',s) for s in files),ci=any(s.startswith('.github/workflows/') for s in files))))
