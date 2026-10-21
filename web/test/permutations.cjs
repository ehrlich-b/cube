const fs=require('node:fs'), vm=require('node:vm');
globalThis.crypto??=require('node:crypto').webcrypto;
vm.runInThisContext(fs.readFileSync('web/wasm_exec.js','utf8'));
(async()=>{
 const go=new Go();const {instance}=await WebAssembly.instantiate(fs.readFileSync('web/cube.wasm'),go.importObject);go.run(instance);
 const algorithms=JSON.parse(fs.readFileSync(0,'utf8'));
 fs.writeFileSync(1,JSON.stringify(algorithms.map(moves=>{
  const result=JSON.parse(cubeAPI(JSON.stringify({op:'permutation',moves})));if(!result.ok)throw new Error(result.error);return result.data;
 })));
 process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
