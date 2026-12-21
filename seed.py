import json, sys, urllib.request, zipfile, pathlib, io
url='https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip'
source=sys.argv[1] if len(sys.argv)>1 else io.BytesIO(urllib.request.urlopen(url,timeout=30).read())
out=pathlib.Path('data')
out.mkdir(exist_ok=True)
with zipfile.ZipFile(source) as z:
    for key,count in [('restaurants',120),('dishes',3000),('intents',40)]:
        name=next(n for n in z.namelist() if key in n.lower() and n.endswith('.json') and '__MACOSX' not in n)
        rows=json.loads(z.read(name).decode('utf-8-sig'))
        if isinstance(rows,dict): rows=rows.get(key,rows.get('data'))
        if not isinstance(rows,list) or len(rows)!=count: raise ValueError(name)
        (out/(key+'.json')).write_text(json.dumps(rows))
        print(name,count,list(rows[0]))
