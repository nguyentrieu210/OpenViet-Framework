// Usage: node scripts/gis-legacy-inventory.mjs ../legacy-gis [commit]
// No checkout or execution of the historical application. git show reads only
// the registries below. A partial clone may lazily fetch those specific blobs.
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

const repo = resolve(process.argv[2] ?? '../legacy-gis');
const revision = process.argv[3] ?? '0c49d37605ae85cf94e8fbc891e78a1c77313043';
const git = (...args) => execFileSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:4*1024*1024}).trimEnd();
const sha = git('rev-parse','--verify','--end-of-options',revision+'^{commit}');
const scope = 'apps/frontend/src';
const root = sha + ':' + scope;
const tree = git('rev-parse',root);
const paths = git('ls-tree','-r','--name-only','-z',root).split('\0').filter(Boolean);
const folders = {};
for (const file of paths) {
  const folder = file.includes('/') ? file.split('/')[0] : '.';
  folders[folder] = (folders[folder] ?? 0) + 1;
}
const read = file => git('show',root+'/'+file);
const matches = (text,pattern) => Array.from(text.matchAll(pattern),m=>m[1]);
const aliases = {};
for (const file of ['LiveApp.tsx','CoreMapTools.tsx','editing/AdvancedEditor.tsx','ProfessionalTools.tsx',
  'workbenches/features/platform/processing-request.ts']) {
  const text = read(file);
  const names = matches(text,/\balias:\s*"([A-Z0-9_]+)"/g);
  if (file === 'ProfessionalTools.tsx') {
    for (const [,group,body] of text.matchAll(/const (cad|analysis)\s*=\s*\{([^}]+)\}/g)) {
      for (const key of matches(body,/(?:^|,)\s*([a-z_]+)\s*:/g)) {
        names.push(key === 'move_batch' ? 'MOVESET' : key === 'spatial_join' ? 'SPJOIN' :
          group === 'analysis' && ['intersection','union','difference'].includes(key)
            ? 'FEATURE_'+key.toUpperCase() : key.toUpperCase());
      }
    }
  }
  if (!names.length) throw Error('Review command extraction for '+file);
  aliases[file]=names;
}
const webAliases = [...new Set(Object.values(aliases).flat())].sort();
const catalog = JSON.parse(git('show',sha+':packages/spatial-workspace/commands.json')).commands;
const bridge = Object.fromEntries([...read('workbench-command-aliases.ts').matchAll(/^\s*([A-Z_0-9]+):\s*"([^"]+)"/gm)].map(m=>[m[1],m[2]]));
const desktop = matches(read('desktop/DesktopEntry.tsx'), /\bcommand\("([^"]+)"/g);
const modules = git('ls-tree','-r','--name-only',sha+':modules').split('\n').filter(p=>p.endsWith('/frontend/studio.tsx'));
console.log(JSON.stringify({
  sha, tree, counts:{files:paths.length, tests:paths.filter(p=>/\.(test|spec)\./.test(p)).length,
    catalog:catalog.length, webAliases:webAliases.length, mapped:Object.keys(bridge).length,
    desktop:desktop.length, modules:modules.length},
  folders, modules, aliases, webAliases, bridge, desktop, catalog, paths,
},null,2));
