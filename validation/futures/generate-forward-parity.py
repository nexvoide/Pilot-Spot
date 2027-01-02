from fixed import *
import pandas as pd, json
data=data_all();L=signals(data,*LONG[:4]);S=signals(data,*SHORT[:4])
out=[]
for sym,(b,fr,m),l,s in zip(SYMS,data,L,S):
 l,s=guarded(b,fr,l,s,'vol');sig=merge([l],[s],LONG,SHORT)[0]
 a,z=np.searchsorted(b[:,0],WINDOW['year']);starts=np.arange(a,z,12)
 t=pd.read_csv(ROOT/'history/normalized'/f'{sym}-klines-5m.csv')
 f=pd.read_csv(ROOT/'history/normalized'/f'{sym}-fundingRate.csv')
 frames={}
 for n,ms in [('1h',3600000),('4h',14400000)]:
  g=t[t.open_time>=dt('2025-09-01')].groupby(t.open_time[t.open_time>=dt('2025-09-01')]//ms*ms).agg(open=('open','first'),high=('high','max'),low=('low','min'),close=('close','last'),volume=('volume','sum'),quoteVolume=('quote_volume','sum'),takerBuyQuoteVolume=('taker_buy_quote_volume','sum'))
  g['openTime']=g.index;g['closeTime']=g.index+ms-1;frames[n]=g.to_dict('records')
 tests=[]
 for i in starts:
  x=sig[i];d=x[0];entry=b[i,1];mark=m[i,0];r=x[1]*(1.65 if d==1 else 1.2);rp=r/entry
  expect=int(d) if d and abs(entry-x[3])<=.4*x[2] and abs(mark/entry-1)<=.005 and (x[6]<=0 or d*(entry-x[6])>=-.1*x[2]) and .004-1e-12<=rp<=.04+1e-12 and entry-d*r>0 else 0
  fund=f.last_funding_rate.iloc[np.searchsorted(f.calc_time,b[i,0],side='right')-1]
  tests.append([int(b[i,0]),entry,mark,fund,expect,entry-d*r if expect else 0])
 out.append({'symbol':sym,'bars':frames,'tests':tests})
Path(sys.argv[1] if len(sys.argv)>1 else 'forward-parity-data.json').write_text(json.dumps(out,separators=(',',':')));print('parity test inputs',sum(len(x['tests']) for x in out),flush=True)
