import { solved, applyStickers, decode, stickers, rotations, inverse, matches, counts } from './masked-cube.js';
import { library } from './masked-library.js';
const aufs=['','U','U2',"U'"];
let catalog;
export function libraryCatalog() {
  if(catalog)return catalog;
  const home=stickers(solved());
  catalog=[];
  for(const algorithm of library)for(const rotation of rotations)for(const pre of aufs)for(const post of aufs) {
    const notation=[rotation,pre,algorithm.notation,post,inverse(rotation)].filter(Boolean).join(' ');
    const out=applyStickers(home,notation);
    // A grip at the end is restored so routes always use the editor's centers.
    const restore=rotations.find(r=>{
      const rotated=applyStickers(out,r);return [4,13,22,31,40,49].every((f,i)=>rotated[f]===i);
    });
    const setup=[notation,restore].filter(Boolean).join(' '),solution=inverse(setup);
    catalog.push({...algorithm,rotation,pre,post,setup,solution,state:decode(applyStickers(out,restore)),...counts(solution)});
  }
  return catalog;
}
export function libraryRoutes(mask) {return libraryCatalog().filter(r=>matches(r.state,mask)).sort((a,b)=>a.htm-b.htm||a.stm-b.stm||a.name.localeCompare(b.name));}
