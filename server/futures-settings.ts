import { z } from "zod";
import { FUTURES_SYMBOLS,isFuturesSymbol } from "../shared/futures-alerts.js";
import { redis } from "./wallet-storage.js";
import { ApiError } from "./errors.js";
import { futuresDestinationKey } from "./wallet-alerts.js";
export const futuresPrefix=(destination:string)=>"spot-ladder:futures:v1:"+destination;
const schema=z.object({BTCUSDT:z.boolean().optional(),SOLUSDT:z.boolean().optional(),ZECUSDT:z.boolean().optional()});
export async function futuresSymbols(destination:string):Promise<string[]>{
  const raw=await redis(["HGETALL",futuresPrefix(destination)+":settings"]);
  if(!Array.isArray(raw)||raw.length%2!==0)throw Error("Invalid futures settings");
  const map:Record<string,boolean>={};
  for(let i=0;i<raw.length;i+=2){
    if(typeof raw[i]!=="string"||!["0","1",0,1].includes(raw[i+1]))throw Error("Invalid futures setting");
    map[String(raw[i])]=String(raw[i+1])==="1";
  }
  const settings=schema.parse(map);
  return FUTURES_SYMBOLS.filter(s=>settings[s]);
}
export async function getFuturesAlertSettings(){
  const destination=futuresDestinationKey();
  return {configured:!!destination,symbols:destination?await futuresSymbols(destination):[],supported:[...FUTURES_SYMBOLS]};
}
export async function setFuturesAlertSymbol(symbol:string,enabled:boolean){
  if(!isFuturesSymbol(symbol)||typeof enabled!=="boolean")throw new ApiError("Futures pilot supports BTC, SOL and ZEC only.",400,"INVALID_FUTURES_SYMBOL");
  const destination=futuresDestinationKey();
  if(!destination)throw new ApiError("Set a distinct FUTURES_WHATSAPP_GROUP_ID and redeploy.",503,"FUTURES_NOT_CONFIGURED");
  await redis(["HSET",futuresPrefix(destination)+":settings",symbol,enabled?"1":"0"]);
  return getFuturesAlertSettings();
}
