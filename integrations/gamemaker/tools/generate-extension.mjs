// Writes the GameMaker extension descriptor from extension/functions.json.
// Usage: node generate-extension.mjs <extension-folder> [--native name,...]
// A native file is listed only when it exists in the folder, so the descriptor never
// names a library that was not built. File kinds and target bits come from the
// GameMaker IDE: dll 1, js 5, cdecl function 12, js function 5; mac 2 (+ YYC 67108864),
// windows 64 (+ YYC 1048576), linux 128 (+ YYC 134217728), HTML5 32.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const table = JSON.parse(readFileSync(path.join(here, '../extension/functions.json'), 'utf8')).functions;
export const NATIVE = [
  { file: 'libcontroller_plus_gm.dylib', targets: 2 + 67108864 },
  { file: 'controller_plus_gm.dll', targets: 64 + 1048576 },
  { file: 'libcontroller_plus_gm.so', targets: 128 + 134217728 },
];
const code = type => (type === 's' ? 1 : 2);
function entry(fn, kind) {
  const names = fn.args.split('').map((t, i) => (t === 's' ? 'text' : 'number') + (i + 1));
  return `{"$GMExtensionFunction":"","%Name":"${fn.name}","argCount":${fn.args.length},"args":[${[...fn.args].map(code).map(c => c + ",").join("")}],"documentation":${JSON.stringify(fn.doc)},"externalName":"${fn.name}","help":"${fn.name}(${names.join(', ')})","hidden":false,"kind":${kind},"name":"${fn.name}","resourceType":"GMExtensionFunction","resourceVersion":"2.0","returnType":${code(fn.returns)},}`;
}
function file(name, kind, functionKind, targets, init) {
  return `    {"$GMExtensionFile":"v1","%Name":"${name}","constants":[],"copyToTargets":${targets},"filename":"${name}","final":"","functions":[\n      ${table.map(fn => entry(fn, functionKind)).join(',\n      ')},\n    ],"init":"${init}","kind":${kind},"name":"${name}","origname":"","ProxyFiles":[],"resourceType":"GMExtensionFile","resourceVersion":"2.0","uncompress":false,"usesRunnerInterface":false,},`;
}
export function descriptor(folder, version) {
  const files = NATIVE.filter(n => existsSync(path.join(folder, n.file))).map(n => file(n.file, 1, 12, n.targets, ''));
  files.push(file('controller_plus_gm.js', 5, 5, 32, ''));
  return `{
  "$GMExtension":"",
  "%Name":"ControllerPlus",
  "androidactivityinject":"",
  "androidclassname":"",
  "androidcodeinjection":"",
  "androidinject":"",
  "androidmanifestinject":"",
  "androidPermissions":[],
  "androidProps":false,
  "androidsourcedir":"",
  "author":"",
  "classname":"",
  "copyToTargets":-1,
  "description":"Controller+ phone and physical input, QR joining and feedback for GameMaker.",
  "exportToGame":true,
  "extensionVersion":"${version}",
  "files":[
${files.join('\n')}
  ],
  "gradleinject":"",
  "hasConvertedCodeInjection":true,
  "helpfile":"",
  "HTML5CodeInjection":"",
  "html5Props":false,
  "IncludedResources":[],
  "installdir":"",
  "iosCocoaPodDependencies":"",
  "iosCocoaPods":"",
  "ioscodeinjection":"",
  "iosdelegatename":"",
  "iosplistinject":"",
  "iosProps":false,
  "iosSystemFrameworkEntries":[],
  "iosThirdPartyFrameworkEntries":[],
  "license":"",
  "maccompilerflags":"",
  "maclinkerflags":"",
  "macsourcedir":"",
  "name":"ControllerPlus",
  "options":[],
  "optionsFile":"options.json",
  "packageId":"",
  "parent":{
    "name":"Controller+",
    "path":"folders/Controller+.yy",
  },
  "productId":"",
  "resourceType":"GMExtension",
  "resourceVersion":"2.0",
  "sourcedir":"",
  "supportedTargets":-1,
  "tvosclassname":"",
  "tvosCocoaPodDependencies":"",
  "tvosCocoaPods":"",
  "tvoscodeinjection":"",
  "tvosdelegatename":"",
  "tvosmaccompilerflags":"",
  "tvosmaclinkerflags":"",
  "tvosplistinject":"",
  "tvosProps":false,
  "tvosSystemFrameworkEntries":[],
  "tvosThirdPartyFrameworkEntries":[],
}
`;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = path.resolve(process.argv[2] || '.');
  writeFileSync(path.join(folder, 'ControllerPlus.yy'), descriptor(folder, process.argv[3] || '0.1.0'));
}
