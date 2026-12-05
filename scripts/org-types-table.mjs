// Prints the tables of docs/ORG-TYPES.md from the one list in server/src/core/orgtypes.ts (run after npm run build):
//   node scripts/org-types-table.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const ot = require('../server/dist/core/orgtypes.js');
const T = ot.ORG_TYPES, head = (first) => `| ${first} | ${T.map((t) => ({ clinic: 'Clinic', clinic_chain: 'Clinic chain', dental_lab: 'Dental lab', faculty: 'Faculty', radiology_centre: 'Radiology centre' })[t]).join(' | ')} |\n|---|${T.map(() => '---').join('|')}|`;
const row = (name, types) => `| ${name} | ${T.map((t) => (types.includes(t) ? 'Yes' : 'No')).join(' | ')} |`;
console.log('### Menu pages\n'); console.log(head('Page')); for (const [p, types] of Object.entries(ot.MENU_RULES)) console.log(row(`\`${p}\``, types));
console.log('\n### Tabs that differ by type\n'); console.log(head('Page: tab')); for (const [page, tabs] of Object.entries(ot.TAB_RULES)) for (const [tab, types] of Object.entries(tabs)) console.log(row(`${page}: ${tab}`, types));
console.log('\n### Server route groups (first match wins)\n'); console.log(head('Area: route pattern')); for (const r of ot.ROUTE_RULES) console.log(row(`${r.area}: \`${r.m ? r.m + ' ' : ''}${String(r.p).replace(/\|/g, '\\|')}\``, r.types));
console.log('\n### Generic lists (/api/r/:res)\n'); console.log(head('List')); for (const [k, r] of Object.entries(ot.RESOURCE_RULES)) console.log(row(`\`${k}\` (${r.area})`, r.types)); console.log(row('every other `fac-...` list (the faculty module adds them)', ['faculty']));
