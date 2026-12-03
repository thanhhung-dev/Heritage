/** One HDRI per scene: reject late responses and release replaced GPU resources. */
export function createHdriResource<T>(load: (url:string,signal:AbortSignal)=>Promise<T>,
  install:(resource:T)=>void,release:(resource:T)=>void) {
  let controller:AbortController|null=null;
  let current:{url:string;value:T}|null=null;
  let disposed=false;
  return {
    async select(url:string|null) {
      controller?.abort();
      const request=new AbortController();controller=request;
      if(disposed)return false;
      if(!url){if(current)release(current.value);current=null;return false;}
      if(current?.url===url){install(current.value);return true;}
      try {
        const value=await load(url,request.signal);
        if(disposed || request.signal.aborted){release(value);return false;}
        const previous=current;
        try { install(value); } catch(error) { release(value);throw error; }
        current={url,value};
        if(previous)release(previous.value);
        return true;
      } catch(error) {
        if(request.signal.aborted || disposed)return false;
        throw error;
      }
    },
    dispose(){disposed=true;controller?.abort();if(current)release(current.value);current=null;},
  };
}
