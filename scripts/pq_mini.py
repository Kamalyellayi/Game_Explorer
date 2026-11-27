"""Minimal pure-python Parquet reader (snappy/uncompressed, PLAIN + RLE_DICTIONARY, data page v1/v2).
Only what the LILA telemetry files need. Used because pyarrow is not installable offline."""
import struct, sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
from tcompact import R

def snappy_decompress(b):
    r=R(b); n=r.varint(); out=bytearray(); p=r.p
    while p<len(b):
        t=b[p]; p+=1; k=t&3
        if k==0:
            l=t>>2
            if l>=60:
                nb=l-59; l=int.from_bytes(b[p:p+nb],'little'); p+=nb
            l+=1; out+=b[p:p+l]; p+=l
        else:
            if k==1: l=((t>>2)&7)+4; off=((t>>5)<<8)|b[p]; p+=1
            elif k==2: l=(t>>2)+1; off=int.from_bytes(b[p:p+2],'little'); p+=2
            else: l=(t>>2)+1; off=int.from_bytes(b[p:p+4],'little'); p+=4
            s=len(out)-off
            for i in range(l): out.append(out[s+i])
    assert len(out)==n,(len(out),n)
    return bytes(out)

def rle_hybrid(b,p,bw,count):
    out=[]
    while len(out)<count:
        h=0;sh=0
        while True:
            c=b[p];p+=1;h|=(c&0x7f)<<sh
            if not c&0x80:break
            sh+=7
        if h&1:
            groups=h>>1; nb=groups*bw
            chunk=int.from_bytes(b[p:p+nb],'little'); p+=nb
            m=(1<<bw)-1
            for i in range(groups*8): out.append((chunk>>(i*bw))&m)
        else:
            run=h>>1; bn=(bw+7)//8
            v=int.from_bytes(b[p:p+bn],'little'); p+=bn
            out+= [v]*run
    return out[:count],p

def plain(b,p,typ,n):
    if typ==6:
        o=[]
        for _ in range(n):
            l=struct.unpack_from('<I',b,p)[0]; p+=4; o.append(b[p:p+l]); p+=l
        return o
    fmt={4:'f',2:'q',1:'i',5:'d'}[typ]
    sz=struct.calcsize(fmt)
    return list(struct.unpack_from('<%d%s'%(n,fmt),b,p))

def read_file(path):
    b=open(path,'rb').read()
    assert b[:4]==b'PAR1'
    fl=struct.unpack('<I',b[-8:-4])[0]
    meta=R(b[-8-fl:-8]).struct()
    schema=meta[2][1:]
    cols={}
    for rgi,rg in enumerate(meta[4]):
        for ci,c in enumerate(rg[1]):
            md=c[3]; name=md[3][0].decode(); typ=md[1]; codec=md[4]; nv=md[5]
            rep=schema[ci].get(3,0)
            start=md.get(11) or md[9]
            r=R(b,start); dictv=None; vals=[]
            while len(vals)<nv:
                ph=r.struct(); body=b[r.p:r.p+ph[3]]; r.p+=ph[3]
                if codec==1: body=snappy_decompress(body)
                elif codec!=0: raise Exception('codec %d'%codec)
                if ph[1]==2:
                    dictv=plain(body,0,typ,ph[7][1])
                    continue
                if ph[1]==0: dh=ph[5]; n=dh[1]; enc=dh[2]; p=0
                else: dh=ph[8]; n=dh[1]; enc=dh[4]; p=0
                present=n
                if ph[1]==0 and rep==1:
                    l=struct.unpack_from('<I',body,p)[0]; p+=4
                    dl,_=rle_hybrid(body,p,1,n); p+=l; present=sum(dl)
                if enc in (2,8):
                    bw=body[p]; p+=1
                    idx,_=rle_hybrid(body,p,bw,present)
                    v=[dictv[i] for i in idx]
                elif enc==0: v=plain(body,p,typ,present)
                else: raise Exception('enc %d'%enc)
                if ph[1]==0 and rep==1:
                    it=iter(v); v=[next(it) if d else None for d in dl]
                vals+=v
            cols.setdefault(name,[]).extend(vals)
    return cols
