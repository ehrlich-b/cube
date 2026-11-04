import json,urllib.request,gzip,struct,hashlib,itertools,pathlib
import argparse
parser=argparse.ArgumentParser();parser.add_argument('--inputs',type=pathlib.Path,required=True);args=parser.parse_args()
root=pathlib.Path(__file__).resolve().parents[1];inputs=args.inputs.resolve();sha='6e0a75c2789e4bcde961c00e4096e178e479f035'
result={'repository':'https://github.com/cranmer/cube4d','commit':sha,'convention':'permutation[destination] = source; axes retained XYZ W; max coordinate is the sticker normal, other coordinates map to doubled piece centers','puzzles':[]}
for n in [2,3]:
 blobs={};hashes={}
 for name in [f'assets/4-3-3_{n}.mc4dpz.gz',f'perm/4-3-3_{n}.bin.gz']:
  path=inputs/name.split('/')[-1]
  if not path.exists():path.write_bytes(urllib.request.urlopen(f'https://raw.githubusercontent.com/cranmer/cube4d/{sha}/fixtures/{name}').read())
  data=path.read_bytes();hashes[name]=hashlib.sha256(data).hexdigest();blobs[name.split('/')[0]]=gzip.decompress(data)
 b=blobs['assets'];h=json.loads(b[12:12+struct.unpack_from('<I',b,8)[0]])
 def block(name):
  s=h['blocks'][name];fmt={'f64':'d','u16':'H','u32':'I','f32':'f','u8':'B'}[s['dtype']];return struct.unpack_from('<'+str(s['length']//struct.calcsize(fmt))+fmt,b,s['offset'])
 centers=block('stickerCenters');points=[]
 for i in range(h['nStickers']):
  v=centers[i*4:i*4+4];axis=max(range(4),key=lambda a:abs(v[a]));normal=[0]*4;normal[axis]=1 if v[axis]>0 else -1
  point=[round(x*n) if a!=axis else normal[a]*(n-1) for a,x in enumerate(v)]
  points.append(point+normal)
 assert len({tuple(p) for p in points})==h['nStickers']
 index={tuple(p):i for i,p in enumerate(points)}
 expected={}
 for axis in range(4):
  for sign in [-1,1]:
   for a,c in itertools.combinations([j for j in range(4) if j!=axis],2):
    for turns in [1,3]:
     token='XYZW'[axis]+('+' if sign>0 else '-')+':'+'XYZW'[a]+'XYZW'[c]+("'" if turns==3 else '')
     perm=list(range(len(points)))
     for src,pt in enumerate(points):
      q=pt[:]
      if q[axis]==sign*(n-1):
       for _ in range(turns):q[a],q[c]=-q[c],q[a];q[4+a],q[4+c]=-q[4+c],q[4+a]
      perm[index[tuple(q)]]=src
     expected[token]=perm
 p=blobs['perm'];assert p[:8]==b'MC4DPERM';_,ns,ne=struct.unpack_from('<III',p,8);assert ns==len(points)
 offset=24+ne*12;matches=[]
 for entry in range(ne):
  grip,direction,mask=struct.unpack_from('<iii',p,24+entry*12)
  if mask!=1:continue
  perm=list(struct.unpack_from('<'+str(ns)+'i',p,offset+entry*ns*4))
  for token,want in expected.items():
   if perm==want:matches.append({'token':token,'grip':grip,'direction':direction,'mask':mask,'permutation':perm});break
 assert {m['token'] for m in matches}==set(expected),(n,len(matches))
 result['puzzles'].append({'size':n,'pieces':h['nCubies'],'stickers':ns,'hashes':hashes,'coordinates':points,'moves':matches})
 print(n,'matched all',len(matches),'quarter-turn prior-art fixtures')
path=root/'test/fixtures/hypercube-prior-art.json';path.write_text(json.dumps(result,indent=2)+'\n')
