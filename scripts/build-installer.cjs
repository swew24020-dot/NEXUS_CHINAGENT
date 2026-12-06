const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

const root=path.resolve(__dirname,'..');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if(!/^\d+\.\d+\.\d+$/.test(pkg.version))throw new Error(`Invalid semantic version: ${pkg.version}`);
const canonical=path.join(root,'installers',`v${pkg.version}`);
const stale=['win-unpacked','win-unpacked.tmp'].some(name=>fs.existsSync(path.join(canonical,name)));
const output=stale ? path.join(root,'installers',`v${pkg.version}-staging-${process.pid}`) : canonical;
fs.mkdirSync(output,{recursive:true});
const cli=require.resolve('electron-builder/out/cli/cli.js');
const args=[cli,'--win','nsis','--x64','--config.directories.output='+output];
const electronDist=path.join(root,'node_modules','electron','dist');
if(fs.existsSync(electronDist))args.push('--config.electronDist='+electronDist);
const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env:process.env});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status ?? 1);
if(output!==canonical){
  fs.mkdirSync(canonical,{recursive:true});
  for(const name of [`NEXUS CODE Setup ${pkg.version}.exe`,`NEXUS CODE Setup ${pkg.version}.exe.blockmap`,'builder-debug.yml']){
    const source=path.join(output,name);
    if(fs.existsSync(source))fs.copyFileSync(source,path.join(canonical,name));
  }
}
console.log(`Installer output: ${path.relative(root,canonical)}`);
