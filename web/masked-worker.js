import { libraryRoutes } from './masked-routes.js';
import { search } from './masked-search.js';
self.onmessage=({data})=>{
  try {
    if(data.type==='library') self.postMessage({id:data.id,type:'library',routes:libraryRoutes(data.mask)});
    else search(data.mask,data.options,result=>self.postMessage({id:data.id,...result}));
  }catch(error){self.postMessage({id:data.id,type:'error',message:error.message});}
};
