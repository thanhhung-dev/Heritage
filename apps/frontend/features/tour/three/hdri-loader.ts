import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export function hdrDimensions(buffer:ArrayBuffer) {
  const header=new TextDecoder().decode(buffer.slice(0,16384));
  const match=header.match(/(?:^|\n)-Y (\d+) \+X (\d+)(?:\r?\n)/);
  if(!/^#\?(?:RADIANCE|RGBE)/.test(header) || !match)throw new Error('Choose a Radiance .hdr environment map.');
  const height=Number(match[1]),width=Number(match[2]);
  if(width<1 || height<1 || width>4096 || height>2048 || width*height>8388608)throw new Error('HDRI resolution must be at most 4096 × 2048.');
  return {width,height};
}

export async function loadHdriTexture(url:string,signal:AbortSignal) {
  const response=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok)throw new Error(`Unable to load HDRI (${response.status}). Check the asset URL and R2 CORS.`);
  const maximum=32*1024**2;
  if(Number(response.headers.get('content-length'))>maximum)throw new Error('HDRI file exceeds 32 MiB.');
  const reader=response.body?.getReader();
  if(!reader)throw new Error('HDRI response has no readable content.');
  const chunks:Uint8Array[]=[];let size=0;
  try {
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>maximum)throw new Error('HDRI file exceeds 32 MiB.');chunks.push(value);}
  } catch(error){await reader.cancel().catch(()=>{});throw error;}
  finally {reader.releaseLock();}
  signal.throwIfAborted();
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  hdrDimensions(bytes.buffer);
  const texture=new HDRLoader().createDataTexture(bytes.buffer);
  texture.mapping=THREE.EquirectangularReflectionMapping;
  return texture;
}
